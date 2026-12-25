"""Transit API for one city: live vehicles, departures and trip planning."""

import asyncio
import logging
import time
from contextlib import asynccontextmanager
from datetime import datetime
from typing import Annotated, Literal, Optional

import uvicorn
from config import settings
from fastapi import Depends, FastAPI, HTTPException, Query
from fastapi.middleware.cors import CORSMiddleware
from fastapi.middleware.gzip import GZipMiddleware
from pydantic import BaseModel, Field
from services import client_errors, commute, language, network, push, reliability
from services.arrivals_service import (
    get_nearby_stops_with_arrivals,
    get_station_arrivals,
    get_stop_arrivals,
    nearby_stops,
)
from services.ctrain_interpolation import get_interpolated_ctrain_positions
from services.city import CITY, LOCAL_TZ
from services.gtfs_static import GtfsStore, get_store, keep_current
from services.live_trip import get_trip_status, timetable, timetable_stops
from services.mapbox import geocode, get_directions
from services.park_ride import Access
from services.realtime import feed_ages, get_alerts, get_trip_updates, get_vehicle_positions
from services.trip_service import plan_trip

logging.basicConfig(level=logging.INFO, format="%(levelname)s %(name)s: %(message)s")
# httpx logs full request URLs, which carry the Mapbox token.
logging.getLogger("httpx").setLevel(logging.WARNING)


@asynccontextmanager
async def lifespan(_: FastAPI):
    # In the background, so the server answers /health while it loads.
    tasks = [
        asyncio.create_task(keep_current()),
        asyncio.create_task(reliability.keep_recording()),
        asyncio.create_task(push.keep_sending()),
    ]
    yield
    for task in tasks:
        task.cancel()


app = FastAPI(
    title=f"{CITY.name} Transit API",
    version="5.0.0",
    description=f"Live vehicles, departures and trip planning for {CITY.agency}",
    lifespan=lifespan,
    dependencies=[Depends(language.from_request)],
)
app.add_middleware(GZipMiddleware, minimum_size=1024)
app.add_middleware(
    CORSMiddleware, allow_origins=["*"], allow_methods=["GET", "POST"], allow_headers=["*"]
)

Lat = Annotated[float, Query(ge=-90, le=90)]
Lng = Annotated[float, Query(ge=-180, le=180)]
VehicleType = Optional[Literal["CTrain", "Bus"]]


def _now() -> str:
    return datetime.now(LOCAL_TZ).isoformat()


def _store() -> GtfsStore:
    store = get_store()
    if store is None:
        raise HTTPException(503, "The transit schedule is still loading")
    return store


def _line(line: Optional[str]) -> Optional[str]:
    if line is None:
        return None
    if line.upper() not in network.LINES:
        raise HTTPException(400, f"line must be one of {', '.join(network.LINES)}")
    return line.upper()


@app.get("/")
async def root():
    return {
        "name": app.title,
        "version": app.version,
        "status": "ready" if get_store() else "loading",
        "docs": "/docs",
    }


@app.get("/health")
async def health():
    store = get_store()
    today = datetime.now(LOCAL_TZ).date()
    return {
        "status": "healthy" if store else "loading",
        "city": CITY.id,
        "gtfs_loaded": store is not None,
        "schedule_current": bool(store and store.covers(today)),
        "mapbox_configured": bool(settings.mapbox_access_token),
        "transit_api_configured": bool(settings.transit_api_key),
        "live": {
            "buses": CITY.feed("vehicles") is not None,
            "alerts": CITY.feed("alerts") is not None,
        },
        # Read by the uptime check in .github/workflows/uptime.yml.
        "feed_age_seconds": feed_ages(),
        "client_errors_last_hour": client_errors.last_hour(),
        "timestamp": _now(),
    }


@app.post("/client-errors", status_code=204)
async def report_client_error(error: client_errors.ClientError):
    """Crash reports from the web app."""
    client_errors.record(error)


# ---- Departures -------------------------------------------------------
# Fixed paths must come before /arrivals/{stop_id}.


@app.get("/arrivals/nearby")
async def arrivals_nearby(
    lat: Lat,
    lng: Lng,
    radius: float = Query(500, gt=0, le=5000),
    limit_stops: int = Query(5, ge=1, le=50),
    limit_arrivals: int = Query(3, ge=1, le=20),
    vehicle_type: VehicleType = None,
):
    """Stops around a point with their next departures."""
    _store()
    return await get_nearby_stops_with_arrivals(
        lat, lng, radius, limit_stops, limit_arrivals, vehicle_type
    )


@app.get("/arrivals/station/{station_name:path}")
async def arrivals_for_station(
    station_name: str,
    line: Optional[str] = Query(None, description="A line's name"),
    limit: int = Query(10, ge=1, le=50),
):
    """Departures from every platform of a station."""
    _store()
    result = await get_station_arrivals(station_name, line, limit)
    if result is None:
        raise HTTPException(404, f"No station matches '{station_name}'")
    return result


@app.get("/arrivals/{stop_id}")
async def arrivals_for_stop(
    stop_id: str,
    limit: int = Query(10, ge=1, le=50),
    route: Optional[str] = None,
    vehicle_type: VehicleType = None,
):
    """Departures from one stop."""
    _store()
    result = await get_stop_arrivals(stop_id, limit, route, vehicle_type)
    if result is None:
        raise HTTPException(404, f"Stop {stop_id} not found")
    return result


@app.get("/timetable")
def get_timetable(
    stop_id: Optional[str] = None,
    station: Optional[str] = None,
    days: int = Query(2, ge=1, le=3),
):
    """Every scheduled departure from a stop or station, to keep for offline use."""
    store = _store()
    stops = timetable_stops(store, stop_id, station)
    if not stops:
        raise HTTPException(404, "No such stop or station")
    return timetable(store, stops, time.time(), days)


@app.get("/trips/{trip_id}/live")
async def live_trip(
    trip_id: str,
    near: Optional[int] = Query(None, description="Unix time the rider expects to be on it"),
):
    """One trip as it is running now: when it reaches each stop and where it is."""
    _store()
    status = await get_trip_status(trip_id, near)
    if status is None:
        raise HTTPException(404, f"Trip {trip_id} is not running")
    return status


# ---- Vehicles and alerts ----------------------------------------------


@app.get("/vehicles/ctrains")
async def get_ctrains(line: Optional[str] = Query(None, description="A line's name")):
    """Train positions, worked out from predicted stop times (no city publishes GPS for them)."""
    vehicles = await get_interpolated_ctrain_positions(line)
    return {
        "count": len(vehicles),
        "line_filter": line,
        "data_source": "interpolated",
        "vehicles": vehicles,
        "timestamp": _now(),
    }


@app.get("/vehicles/buses")
async def get_buses(route: Optional[str] = None):
    """Live bus GPS positions."""
    vehicles = await get_vehicle_positions("Bus", route)
    return {
        "count": len(vehicles),
        "route_filter": route,
        "vehicles": vehicles,
        "timestamp": _now(),
    }


@app.get("/reliability")
def get_reliability(route: Optional[str] = None):
    """How punctual routes have been lately, from delays recorded by this server."""
    return {
        "window_days": reliability.WINDOW_DAYS,
        "on_time_means": "up to 1 minute early or 5 minutes late",
        "routes": reliability.summary(route),
    }


@app.get("/alerts")
async def alerts():
    """Service alerts in effect now."""
    found = await get_alerts()
    if found is None:
        raise HTTPException(503, "Service alerts are unavailable right now")
    return {"count": len(found), "alerts": found, "timestamp": _now()}


# ---- Trip planning ----------------------------------------------------


@app.get("/trip/plan")
async def trip_plan(
    origin_lng: Lng,
    origin_lat: Lat,
    dest_lng: Lng,
    dest_lat: Lat,
    leave_time: Optional[int] = Query(None, description="Unix time to leave at"),
    arrive_by: Optional[int] = Query(None, description="Unix time to arrive by"),
    accessibility: Literal["none", "strict", "prioritize_step_free"] = "none",
    access: Access = Query("walk", description="How to get to the first stop"),
    avoid: list[Annotated[str, Field(max_length=64)]] = Query(
        [], max_length=10, description="Routes to go without"
    ),
):
    """Transit options between two points, best first."""
    return await plan_trip(
        (origin_lng, origin_lat), (dest_lng, dest_lat), leave_time, arrive_by, accessibility,
        access, tuple(avoid),
    )


@app.get("/directions/simple")
async def directions_simple(
    origin_lng: Lng,
    origin_lat: Lat,
    dest_lng: Lng,
    dest_lat: Lat,
    mode: Literal["driving", "walking", "cycling"] = "driving",
):
    """Turn-by-turn directions for driving, walking or cycling the whole way."""
    route = await get_directions((origin_lng, origin_lat), (dest_lng, dest_lat), mode)
    if route is None:
        return {"success": False, "error": language.tr("No route found")}
    return {"success": True, "mode": mode, **route}


@app.get("/geocode")
async def geocode_endpoint(q: str = Query(..., min_length=1, max_length=200)):
    """Find stations, stops, addresses and places."""
    try:
        return {"query": q, "results": await geocode(get_store(), q)}
    except (ValueError, RuntimeError) as e:
        raise HTTPException(503, str(e)) from None


# ---- Commute and notifications ----------------------------------------
# POST, so that what they carry stays out of access logs.


class CommuteQuestion(BaseModel):
    direction: commute.Direction
    origin: tuple[Lng, Lat]
    destination: tuple[Lng, Lat]
    days: list[Annotated[int, Field(ge=0, le=6)]] = Field(min_length=1, max_length=7)
    time: str = Field(pattern=r"^([01]\d|2[0-3]):[0-5]\d$")


@app.post("/commute/options")
def commute_options(q: CommuteQuestion):
    """Ways to get to work by a time, or home after one, to pick a usual from."""
    found = commute.options(
        _store(), q.direction, q.origin, q.destination, q.days, q.time, time.time()
    )
    return {"options": found}


@app.post("/commute/next")
async def commute_next(plan: commute.Commute):
    """When to leave for the next trip of a commute, and what to catch."""
    store = _store()
    updates, alerts = await asyncio.gather(get_trip_updates(), get_alerts())
    return commute.status(store, updates, alerts, plan, time.time())


@app.get("/push/key")
def push_key():
    """The key a browser needs to subscribe to notifications."""
    key = push.public_key()
    if key is None:
        raise HTTPException(503, "Notifications are unavailable")
    return {"key": key}


@app.post("/push/subscribe", status_code=204)
async def push_subscribe(wishes: push.Wishes):
    """Start or change notifications. Sending the same again just renews them."""
    push_key()
    try:
        await push.subscribe(wishes)
    except OverflowError:
        raise HTTPException(503, "Notifications are full up") from None


class Unsubscribe(BaseModel):
    endpoint: str = Field(max_length=1000)


@app.post("/push/unsubscribe", status_code=204)
async def push_unsubscribe(gone: Unsubscribe):
    """Stop notifications and delete everything kept for them."""
    push_key()
    await push.unsubscribe(gone.endpoint)


# ---- Network ----------------------------------------------------------


@app.get("/stops/nearby")
async def stops_nearby(
    lat: Lat,
    lng: Lng,
    radius: float = Query(1000, gt=0, le=5000),
    limit: int = Query(10, ge=1, le=100),
    vehicle_type: VehicleType = None,
):
    found = nearby_stops(_store(), lat, lng, radius, vehicle_type)[:limit]
    return {
        "location": {"lat": lat, "lng": lng},
        "radius_meters": radius,
        "stops": found,
        "count": len(found),
    }


@app.get("/stops")
def all_stops():
    """Every bus stop with the routes that serve it, as GeoJSON."""
    return network.bus_stops(_store())


@app.get("/routes/{route_id}/shape")
def route_shape(route_id: str, direction: Optional[int] = Query(None, ge=0, le=1)):
    """A route's path as GeoJSON, both directions unless one is given."""
    shape = network.route_shape(_store(), route_id, direction)
    if shape is None:
        raise HTTPException(404, f"Route {route_id} not found")
    return shape


@app.get("/shapes/{shape_id}")
def get_shape(shape_id: str):
    """The path of a trip, with the distance in metres at each point."""
    points, distances = _store().shape(shape_id)
    if not len(points):
        raise HTTPException(404, f"Shape {shape_id} not found")
    return {
        "shape_id": shape_id,
        "coordinates": points.round(6).tolist(),
        "distances": (distances * 1000).round(1).tolist(),
    }


@app.get("/lrt/stations")
def lrt_stations():
    """One feature per train station."""
    return network.stations(_store())


@app.get("/lrt/stations/sorted")
def lrt_stations_sorted(line: Optional[str] = Query(None, description="A line's name")):
    """Stations in order along each line."""
    return network.stations_by_line(_store(), _line(line))


@app.get("/lrt/tracks")
def lrt_tracks(line: Optional[str] = Query(None, description="A line's name")):
    """Train track geometry, one feature per line and direction."""
    return network.tracks(_store(), _line(line))


if __name__ == "__main__":
    uvicorn.run(app, host="0.0.0.0", port=settings.port)

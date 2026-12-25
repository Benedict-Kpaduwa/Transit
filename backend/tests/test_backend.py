import asyncio
import json
import re
from datetime import date, datetime
from zoneinfo import ZoneInfo

import httpx
import pytest
from google.transit import gtfs_realtime_pb2 as pb
import main
from conftest import FILES
from services import (
    city,
    client_errors,
    ctrain_interpolation,
    gtfs_static,
    live_trip,
    network,
    realtime,
    reliability,
    schedule_planner,
    trip_service,
)
from services.arrivals_service import departures, station_platforms
from services.ctrain_interpolation import place_train

ALPHA, GAMMA = (-114.0, 51.0), (-114.0, 51.04)


def update(trip_id, stops, now, route="201"):
    feed = pb.FeedMessage()
    feed.header.gtfs_realtime_version = "2.0"
    feed.header.timestamp = now
    tu = feed.entity.add(id="1").trip_update
    tu.trip.trip_id, tu.trip.route_id = trip_id, route
    for stop_id, when in stops:
        s = tu.stop_time_update.add(stop_id=stop_id)
        s.departure.time = when
    return realtime.parse_trip_updates(feed)[trip_id]


# ---- schedule ---------------------------------------------------------


def test_names_are_tidied(store):
    assert store.trips["T1"].headsign == "Gamma Station"
    assert store.stops["B"]["stop_name"] == "SB Beta CTrain Station"
    assert gtfs_static.tidy_headsign("MAX ORANGE SADDLETOWNE") == "Saddletowne"
    assert network.station_name("SB Victoria Park / Stampede CTrain Stn") == (
        "Victoria Park / Stampede Station"
    )


@pytest.mark.parametrize("raw, route, tidy", [
    ("008 Abbottsfield", "008", "Abbottsfield"),
    ("Granville/To Marpole Loop", "10", "Marpole Loop"),
    ("Airport ~ Aéroport", "4", "Airport"),
    ("Station Montmorency -Zone B", "2", "Station Montmorency"),
    ("South - 345 Kipling Towards Long Branch", "345", "Long Branch"),
    ("PLACE D'ORLÉANS VIA 14TH AVE", "", "Place D'Orléans via 14th Ave"),
])
def test_other_cities_headsigns(raw, route, tidy):
    assert gtfs_static.tidy_headsign(raw, route) == tidy


@pytest.mark.parametrize("platform, station", [
    ("Waterfront Station @ Platform 2", "Waterfront Station"),
    ("Waterfront Station Unload Only", "Waterfront Station"),
    ("Union Station - Northbound Platform Towards Finch", "Union Station"),
    ("Tunney's Pasture O-Train East / Est", "Tunney's Pasture Station"),
    ("Station Longueuil -Zone B", "Station Longueuil"),
])
def test_other_cities_stations(platform, station):
    assert network.station_name(platform) == station


def test_every_city_is_described():
    cities = json.loads(city.CITIES_FILE.read_text("utf-8"))
    assert [c["id"] for c in cities][0] == "calgary"  # port 8000, and plain /api/
    for entry in cities:
        c = city.load(entry["id"])
        assert c.contains(c.center[1], c.center[0]) and ZoneInfo(c.timezone)
        assert len({x.name for x in c.lines}) == len(c.lines)


def test_line_with_a_branch_and_a_garage(tmp_path):
    """Both arms of a fork are on the map; the track where trains park isn't."""
    extra = {
        "stops.txt": "D,D,Delta Station,51.03,-114.03\nG,G,Garage,50.99,-114.00\n",
        "trips.txt": "201-1,WK,F1,DELTA STN,0,S3\n",
        "shapes.txt": "S3,51.00,-114.00,1,0\nS3,51.02,-114.00,2,0\nS3,51.03,-114.03,3,0\n",
        "stop_times.txt": "F1,12:00:00,12:00:00,A,1,0,0,0\nF1,12:10:00,12:10:00,B,2,0,0,0\n"
        "F1,12:20:00,12:20:00,D,3,0,0,0\nF1,12:25:00,12:25:00,G,4,0,1,1\n",
    }
    for name, text in FILES.items():
        if name == "stop_times.txt":
            head, *rows = text.strip().split("\n")
            text = "\n".join([head + ",pickup_type,drop_off_type", *(r + ",0,0" for r in rows)]) + "\n"
        (tmp_path / name).write_text(text + extra.get(name, ""))
    forked = gtfs_static.load_store(tmp_path)
    names = [f["properties"]["name"] for f in network.stations_by_line(forked, "RED")["features"]]
    assert names == ["Alpha Station", "Beta Station", "Gamma Station", "Delta Station"]
    assert len(network.tracks(forked, "RED")["features"]) == 2


def test_trains_without_predictions_follow_the_timetable(store, noon, monkeypatch):
    """Calgary's feed sometimes drops every train; an empty map would be worse."""
    found = {}

    async def feed():
        return found

    monkeypatch.setattr(ctrain_interpolation, "get_trip_updates", feed)
    monkeypatch.setattr(ctrain_interpolation, "get_store", lambda: store)
    monkeypatch.setattr(ctrain_interpolation.time, "time", lambda: noon + 300)
    trains = lambda: asyncio.run(ctrain_interpolation.get_interpolated_ctrain_positions())  # noqa: E731
    assert [(t["trip_id"], t["realtime"]) for t in trains()] == [("T1", False)]
    found["T1"] = update("T1", [("B", noon + 660), ("C", noon + 1260)], noon + 300)
    assert [(t["trip_id"], t["realtime"], t["delay_seconds"]) for t in trains()] == [("T1", True, 60)]


def test_numeric_ids_stay_text(tmp_path):
    """The city's ids are all digits. pandas 3 read them as numbers, and no trip matched."""
    ids = {"T1": "0075", "T2": "76", "B1": "77", "N1": "78"}
    for name, text in FILES.items():
        if name in ("trips.txt", "stop_times.txt"):
            for old, new in ids.items():
                text = re.sub(rf"\b{old}\b", new, text)
        (tmp_path / name).write_text(text)
    assert set(gtfs_static.load_store(tmp_path).trips) == set(ids.values())


def test_schedule_without_trips_is_refused(tmp_path):
    for name, text in FILES.items():
        (tmp_path / name).write_text(text)
    (tmp_path / "stop_times.txt").write_text(
        "trip_id,arrival_time,departure_time,stop_id,stop_sequence\nX,12:00:00,12:00:00,A,1\n"
    )
    with pytest.raises(ValueError, match="No trip"):
        gtfs_static.load_store(tmp_path)


def test_service_calendar(store):
    assert store.covers(date(2026, 12, 28))
    assert not store.covers(date(2026, 12, 25))  # removed by an exception
    assert not store.covers(date(2026, 12, 26))  # Saturday
    assert not store.covers(date(2027, 1, 4))  # expired


def test_route_lookup_by_any_name(store):
    for name in ("201", "red", "201-1"):
        assert store.route(name)["line"] == "Red"
    for name in ("MO", "303", "MAX Orange"):
        assert store.route(name)["color"] == gtfs_static.MAX_COLORS["orange"]
    assert store.route("nope") is None


def test_shape_slice_and_bearing(store):
    line = store.shape_slice("S1", 1.112, 3.336)
    assert line[0][1] == pytest.approx(51.01, abs=1e-4)
    assert line[-1][1] == pytest.approx(51.03, abs=1e-4)
    assert store.point_at("S1", 1.0)[1] == pytest.approx(0)  # due north
    assert store.point_at("S2", 1.0)[1] == pytest.approx(270, abs=1)


# ---- realtime ---------------------------------------------------------


def test_loop_trip_matches_the_second_visit(store, noon):
    # The first visit to L1 has been dropped from the feed.
    u = update("B1", [("L2", noon + 41 * 60), ("L1", noon + 56 * 60)], noon + 35 * 60, "9")
    live = realtime.resolve(store, store.trips["B1"], u, noon + 35 * 60)
    assert live.delay == 60
    assert live.first_row == store.trips["B1"].start + 1


def test_nonsense_predictions_are_ignored(store, noon):
    u = update("T1", [("B", -60), ("C", noon + 22 * 60)], noon + 300)
    live = realtime.resolve(store, store.trips["T1"], u, noon + 300)
    assert live.delay == 120
    assert live.times[store.trips["T1"].start + 1] == noon + 12 * 60


def test_train_sits_between_its_stops(store, noon):
    u = update("T1", [("B", noon + 600), ("C", noon + 1200)], noon + 300)
    train = place_train(store, u, noon + 312)
    assert 51.009 < train["position"]["latitude"] < 51.011
    assert train["position"]["bearing"] == pytest.approx(0)
    assert train["next_stop"] == "Beta Station"
    assert place_train(store, u, noon - 600) is None  # not started
    assert place_train(store, u, noon + 1300) is None  # finished


def test_after_midnight_belongs_to_yesterday(store, noon):
    now = noon + 12 * 3600 + 40 * 60
    u = update("N1", [("C", now + 600)], now)
    assert realtime.resolve(store, store.trips["N1"], u, now).day == date(2026, 12, 28)


# ---- departures -------------------------------------------------------


def test_board_merges_schedule_and_predictions(store, noon):
    now = noon + 300
    updates = {"T1": update("T1", [("B", noon + 720), ("C", noon + 1320)], now)}
    board = departures(store, updates, "B", now)
    assert [(a["trip_id"], a["realtime"], a["delay_seconds"]) for a in board] == [
        ("T1", True, 120),
        ("T2", False, 0),
    ]
    assert board[0]["minutes_away"] == 7


def test_board_skips_trips_that_end_or_have_passed(store, noon):
    assert departures(store, {}, "C", noon) == []
    updates = {"T1": update("T1", [("C", noon + 1200)], noon + 60)}
    assert "T1" not in [a["trip_id"] for a in departures(store, updates, "B", noon + 60)]


def test_station_lookup(store):
    assert [s["stop_id"] for s in station_platforms(store, "Beta Station")] == ["B"]
    assert station_platforms(store, "Nowhere Station") == []


# ---- trip planning ----------------------------------------------------


def test_schedule_plan_leaves_just_in_time(store, noon):
    journeys = schedule_planner.plan(store, ALPHA, GAMMA, noon + 60)
    segments = trip_service.journey_segments(store, journeys[0], ALPHA, GAMMA)
    ride = next(s for s in segments if s["type"] == "transit")
    assert ride["instruction"] == "Take the Red Line towards Gamma Station"
    assert ride["departure_time"] == noon + 30 * 60
    assert ride["num_stops"] == 2
    assert len(ride["geometry"]["coordinates"]) == 3


def test_schedule_plan_with_a_transfer(store, noon):
    journeys = schedule_planner.plan(store, ALPHA, (-114.03, 51.04), noon)
    rides = [leg.trip.trip_id for leg in journeys[0] if isinstance(leg, schedule_planner.Ride)]
    assert rides == ["T1", "B1"]


def test_schedule_plan_arrive_by(store, noon):
    journeys = schedule_planner.plan(store, ALPHA, GAMMA, None, arrive_by=noon + 55 * 60)
    ride = next(leg for leg in journeys[0] if isinstance(leg, schedule_planner.Ride))
    assert ride.trip.trip_id == "T2"
    assert journeys[0][-1].end <= noon + 55 * 60


def test_transit_api_uses_real_stops_and_shape(store, noon):
    def stop(name, lat):
        return {"stop_name": name, "stop_lat": lat, "stop_lon": -114.0, "raw_stop_id": name[0]}

    def itinerary(key, stops):
        return {
            "headsign": "Gamma",
            "stops": stops,
            "plan_details": {
                "internal_itinerary_id": key,
                "start_stop_offset": 1,
                "end_stop_offset": 2,
                "plan_shape": "",
            },
        }

    stops = [stop("Before", 50.9), stop("Alpha", 51.0), stop("Gamma", 51.04), stop("Past", 51.1)]
    result = {
        "legs": [
            {"leg_mode": "walk", "start_time": noon, "end_time": noon + 60, "distance": 80},
            {
                "leg_mode": "transit",
                "start_time": noon + 60,
                "end_time": noon + 660,
                "routes": [
                    {"route_short_name": "9", "route_type": 3, "itineraries": [itinerary("x", stops[::-1])]},
                    {"route_short_name": "9", "route_type": 3, "itineraries": [itinerary("y", stops)]},
                ],
                "departures": [
                    {
                        "departure_time": noon + 60,
                        "scheduled_departure_time": noon,
                        "is_real_time": True,
                        "plan_details": {"internal_itinerary_id": "y"},
                    }
                ],
            },
        ]
    }
    walk, ride = trip_service.transform_transit_result(result, ALPHA, GAMMA, store)
    assert walk["to"]["name"] == "Alpha"
    assert (ride["from"]["name"], ride["to"]["name"]) == ("Alpha", "Gamma")
    assert ride["realtime"] and ride["delay_seconds"] == 60
    assert ride["geometry"]["coordinates"] == [[-114.0, 51.0], [-114.0, 51.04]]


def test_plan_trip_falls_back_to_the_schedule(store, noon, monkeypatch):
    async def nothing(*_):
        return None

    monkeypatch.setattr(trip_service, "_fetch_transit_api", nothing)
    monkeypatch.setattr(trip_service, "get_directions", nothing)
    monkeypatch.setattr(trip_service, "get_alerts", nothing)
    monkeypatch.setattr(trip_service, "get_store", lambda: store)
    plan = asyncio.run(trip_service.plan_trip(ALPHA, GAMMA, leave_time=noon))
    assert plan["success"] and plan["source"] == "schedule"
    assert plan["summary"]["num_transfers"] == 0
    assert plan["segments"] == plan["routes"][0]["segments"]


# ---- map layers and alerts --------------------------------------------


def test_stations_and_tracks(store):
    names = [f["properties"]["name"] for f in network.stations(store)["features"]]
    assert sorted(names) == ["Alpha Station", "Beta Station", "Gamma Station"]
    assert network.tracks(store, "RED")["features"][0]["geometry"]["coordinates"]


def test_alert_html_becomes_text(store):
    feed = pb.FeedMessage()
    feed.header.gtfs_realtime_version = "2.0"
    alert = feed.entity.add(id="a").alert
    alert.description_text.translation.add(text="<p>Stop&nbsp;closed</p><ul><li>One</li></ul>")
    alert.informed_entity.add(route_id="303-1")
    parsed = realtime.parse_alerts(feed, datetime.now().timestamp(), store)[0]
    assert parsed["description"] == "Stop closed\n• One"
    assert parsed["routes"] == ["MO"]


# ---- HTTP -------------------------------------------------------------


def test_documented_query_parameters():
    from main import app

    paths = app.openapi()["paths"]
    for path in ("/trip/plan", "/directions/simple"):
        names = {p["name"] for p in paths[path]["get"]["parameters"]}
        assert {"origin_lng", "origin_lat", "dest_lng", "dest_lat"} <= names


def test_place_search_lists_stations_first(store, monkeypatch):
    from services import mapbox

    seen = {}

    def reply(request):
        seen.update(request.url.params)
        place = {"name": "Alpha Mall", "full_address": "1 Main St, Calgary, Canada"}
        feature = {
            "geometry": {"coordinates": [-114.1, 51.1]},
            "properties": {**place, "feature_type": "poi"},
        }
        return httpx.Response(200, json={"features": [feature]})

    client = httpx.AsyncClient
    monkeypatch.setattr(mapbox.settings, "mapbox_access_token", "test")
    monkeypatch.setattr(
        mapbox.httpx,
        "AsyncClient",
        lambda **_: client(transport=httpx.MockTransport(reply)),
    )
    results = asyncio.run(mapbox.geocode(store, "alpha"))
    assert [r["name"] for r in results] == ["Alpha Station", "Alpha Mall"]
    assert results[1]["place_name"] == "1 Main St, Calgary"
    assert "proximity" not in seen


# ---- following a trip, timetables ---------------------------------------


def test_trip_status_follows_the_feed(store, noon):
    now = noon + 11 * 60
    # Ten minutes gone, and still waiting for B, two minutes late.
    u = update("T1", [("B", noon + 12 * 60), ("C", noon + 22 * 60)], now)
    status = live_trip.trip_status(store, store.trips["T1"], u, now)
    assert [s["passed"] for s in status["stops"]] == [True, False, False]
    assert status["realtime"] and status["delay_seconds"] == 120
    assert status["stops"][2]["time"] == noon + 22 * 60


def test_trip_status_without_the_feed_is_the_schedule(store, noon):
    status = live_trip.trip_status(store, store.trips["T2"], None, noon)
    assert not status["realtime"] and not status["cancelled"]
    assert status["stops"][0]["time"] == noon + 30 * 60
    # Tomorrow's run, when that is the one being planned for.
    status = live_trip.trip_status(store, store.trips["T2"], None, noon, noon + 24 * 3600)
    assert status["stops"][0]["time"] == noon + 24 * 3600 + 30 * 60


def test_cancelled_trip_says_so(store, noon):
    u = update("T1", [("B", noon + 600)], noon)._replace(cancelled=True)
    assert live_trip.trip_status(store, store.trips["T1"], u, noon)["cancelled"]


def test_timetable_covers_tonight_and_tomorrow(store, noon):
    found = live_trip.timetable(store, ["A"], noon + 120)
    times = [t for t, _ in found["departures"]]
    # T2 at 12:30, N1 after midnight, then Tuesday's T1, T2 and N1.
    assert times[:3] == [noon + 1800, noon + 12 * 3600 + 1800, noon + 24 * 3600]
    assert len(times) == 5
    assert found["services"][0]["headsign"] == "Gamma Station"
    assert live_trip.timetable(store, ["C"], noon)["departures"] == []  # trips end there


# ---- punctuality ---------------------------------------------------------


def test_delay_is_recorded_once_a_stop_is_passed(store, noon, tmp_path, monkeypatch):
    recorder = reliability.Recorder(tmp_path / "new" / "h.sqlite3")
    # Six minutes late to B, then the feed drops B.
    before = update("T1", [("B", noon + 16 * 60), ("C", noon + 26 * 60)], noon + 900)
    after = update("T1", [("C", noon + 26 * 60)], noon + 1000)
    assert recorder.observe(store, {"T1": before}, noon + 900) == []
    seen = recorder.observe(store, {"T1": after}, noon + 1000)
    assert [(o.route, o.due.hour, o.delay) for o in seen] == [("201", 12, 360)]
    assert recorder.observe(store, {"T1": after}, noon + 1030) == []

    recorder.save(seen)
    recorder.save(seen)
    assert recorder.summary(noon) == []  # too few to mean anything
    monkeypatch.setattr(reliability, "MIN_OBSERVATIONS", 2)
    (row,) = recorder.summary(noon, "201")
    assert row["observations"] == 2 and row["late_percent"] == 100
    assert row["average_delay_seconds"] == 360
    midday, evening = (datetime.fromtimestamp(noon + h * 3600, gtfs_static.LOCAL_TZ) for h in (0, 8))
    assert recorder.spread("201", midday, noon) == {6: 2}
    assert recorder.spread("201", evening, noon) == {6: 2}  # all there is to go on
    assert recorder.spread("9", midday, noon) is None
    recorder.prune(noon + 200 * 24 * 3600)
    assert recorder.summary(noon) == [] and recorder.spread("201", midday, noon) is None


# ---- everything else -----------------------------------------------------


def test_step_free_needs_every_part_to_be_accessible():
    yes, no, unknown = {"wheelchair_boarding": 1}, {"wheelchair_boarding": 2}, {}
    bus = {"wheelchair_accessible": 1}
    assert trip_service._step_free(bus, yes, yes) is True
    assert trip_service._step_free(bus, yes, no) is False
    assert trip_service._step_free(bus, yes, unknown) is None


def test_client_errors_are_counted_and_cannot_forge_log_lines(caplog):
    async def post(body):
        transport = httpx.ASGITransport(app=main.app)
        async with httpx.AsyncClient(transport=transport, base_url="http://test") as c:
            return await c.post("/client-errors", json=body)

    before = client_errors.last_hour()
    r = asyncio.run(post({"message": "boom\nERROR fake: line", "page": "/"}))
    assert r.status_code == 204 and client_errors.last_hour() == before + 1
    assert "boom | ERROR fake: line" in caplog.text
    assert asyncio.run(post({"message": "x" * 501})).status_code == 422


def test_train_alerts_reach_trips_on_that_line(store, noon, monkeypatch):
    monkeypatch.setattr(trip_service, "get_store", lambda: store)
    journeys = schedule_planner.plan(store, ALPHA, GAMMA, depart=noon - 300)
    segments = trip_service.journey_segments(store, journeys[0], ALPHA, GAMMA)
    alert = {"id": "1", "title": "Delays", "description": "", "routes": ["201"], "stops": []}
    route = asyncio.run(trip_service._finish_route("r", trip_service.Option(segments, ""), [alert, {**alert, "routes": ["9"]}]))
    (ride,) = [s for s in route["segments"] if s["type"] == "transit"]
    assert ride["route_short_name"] == "Red" and len(ride["alerts"]) == 1

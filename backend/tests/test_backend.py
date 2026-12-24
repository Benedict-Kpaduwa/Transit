import asyncio
from datetime import date, datetime

import httpx
import pytest
from google.transit import gtfs_realtime_pb2 as pb
from services import gtfs_static, network, realtime, schedule_planner, trip_service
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
    assert train["next_stop"] == "SB Beta CTrain Station"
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

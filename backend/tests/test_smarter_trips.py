"""Connections, disruptions, park and ride, and French. Uses conftest's tiny schedule."""

import asyncio
import sqlite3
from datetime import datetime

import httpx
import main
import pytest
from google.transit import gtfs_realtime_pb2 as pb
from services import (
    commute,
    connections,
    disruptions,
    language,
    park_ride,
    push,
    realtime,
    schedule_planner,
    trip_service,
)
from test_backend import ALPHA, GAMMA, update
from test_commute import PLAN, cancel, wishes

FAR_END = (-114.03, 51.04)  # beyond Gamma, on the looping bus
MIN = 60


@pytest.fixture
def plan(store, monkeypatch):
    """plan_trip with the network taken away; pass alerts and updates to it."""

    def run(*ends, alerts=(), updates=None, lang="en", **options):
        async def nothing(*_):
            return None

        async def give_alerts():
            return list(alerts)

        async def give_updates():
            return updates or {}

        async def go():
            language.use(lang)
            return await trip_service.plan_trip(*ends, **options)

        monkeypatch.setattr(trip_service, "_fetch_transit_api", nothing)
        monkeypatch.setattr(trip_service, "get_directions", nothing)
        monkeypatch.setattr(park_ride, "get_directions", nothing)
        monkeypatch.setattr(trip_service, "get_alerts", give_alerts)
        monkeypatch.setattr(trip_service, "get_trip_updates", give_updates)
        monkeypatch.setattr(trip_service, "get_store", lambda: store)
        trip_service._plan_cache.clear()
        return asyncio.run(go())

    return run


def alert(title, *routes, stops=(), description="", **more):
    return {"id": title, "title": title, "description": description, "routes": list(routes),
            "stops": list(stops), "effect": None, "starts_at": None, "ends_at": None, **more}


def rides(route):
    return [s for s in route["segments"] if s["type"] == "transit"]


# ---- connections ---------------------------------------------------------


def test_chance_of_a_connection():
    steady, wild = {0: 100}, {0: 50, 10: 50}
    assert connections.chance(steady, steady, 0) == 1
    assert connections.chance(steady, steady, -1) == 0
    assert connections.chance(wild, steady, 5 * MIN) == 0.5
    assert connections.chance(steady, {-3: 25, 0: 75}, 2 * MIN) == 0.75  # it may leave early
    assert connections.chance(wild, wild, 5 * MIN) == 0.75  # the second can be late too


def test_a_transfer_says_how_likely_it_is(store, noon):
    def ride(leaves, arrives, live=False):
        return {"departure_time": noon + leaves * MIN, "arrival_time": noon + arrives * MIN,
                "realtime": live, "later_departures": [noon + 60 * MIN]}

    history = {"201": {5: 50, 8: 50}, "9": {0: 100}}

    def assess(first, second):
        return connections.assess(first, second, MIN, ("201", "9"), lambda r, _: history.get(r))

    # Always at least five minutes late, so seven to spare work half the time.
    found = assess(ride(0, 20), ride(28, 40))
    assert found["percent"] == 50 and found["level"] == "risky"
    assert found["spare_seconds"] == 7 * MIN and found["next_departure"] == noon + 60 * MIN
    # The prediction already includes that lateness.
    assert assess(ride(0, 20, live=True), ride(28, 40))["level"] == "likely"
    history.clear()
    assert assess(ride(0, 20), ride(28, 40))["level"] is None
    assert assess(ride(0, 20), ride(22, 40))["level"] == "tight"


def test_only_rides_changed_to_have_a_connection(plan, noon):
    route = plan(ALPHA, FAR_END, leave_time=noon)["routes"][0]
    train, bus = rides(route)
    assert train["connection"] is None
    assert bus["connection"]["spare_seconds"] > 0 and bus["connection"]["percent"] is None


# ---- disruptions ---------------------------------------------------------


@pytest.mark.parametrize(
    "text, stopped",
    [
        ("Line 2: No subway service between Jane and Ossington stations due to a fire.", True),
        ("37 Islington: No service between Islington Ave and Steeles Ave West Loop", True),
        ("Service is temporarily suspended on the Red Line.", True),
        ("Trains are not running this weekend.", True),
        ("79 Scarlett Rd: Detour northbound via Runnymede Rd due to construction.", False),
        ("Cedarvale: Elevator out of service between platform and concourse.", False),
        ("The elevator is not operating.", False),
        ("Stop 1234 is no longer in service.", False),
        ("There is no service change today.", False),
        ("No impact to service.", False),
    ],
)
def test_reading_whether_something_is_stopped(text, stopped):
    assert disruptions.is_stopped(alert(text)) is stopped
    assert disruptions.is_stopped(alert("Work", effect="NO_SERVICE"))


def test_effect_is_found_wherever_a_city_puts_it(store):
    feed = pb.FeedMessage()
    feed.header.gtfs_realtime_version = "2.0"
    calgary = feed.entity.add(id="a").alert
    calgary.description_text.translation.add(text='<div data-effect="NO_SERVICE"></div><p>Closed</p>')
    edmonton = feed.entity.add(id="b", ).alert
    edmonton.effect = pb.Alert.DETOUR
    edmonton.description_text.translation.add(text="Works")
    plain = feed.entity.add(id="c").alert
    plain.description_text.translation.add(text="Hello")
    found = realtime.parse_alerts(feed, datetime.now().timestamp(), store)
    assert [a["effect"] for a in found] == ["NO_SERVICE", "DETOUR", None]
    assert [a["title"] for a in found] == ["No service", "Detour", "Service notice"]


def test_part_of_a_line_can_be_closed(store, noon):
    text = "No train service between Beta and Gamma stations due to a power failure."
    (closed,) = disruptions.closures(store, [alert(text, "201")], noon, noon)
    assert closed.section == {"B", "C"}
    avoid = disruptions.avoiding(store, [closed])
    beta = (-114.0, 51.02)
    found = schedule_planner.plan(store, ALPHA, beta, noon, avoid=avoid)
    assert any(isinstance(leg, schedule_planner.Ride) for leg in found[0])
    found = schedule_planner.plan(store, beta, GAMMA, noon, avoid=avoid)
    assert not any(isinstance(leg, schedule_planner.Ride) for leg in found[0])


def test_nobody_stays_aboard_across_a_closed_section(store, noon):
    text = "No train service between Alpha and Beta stations"
    avoid = disruptions.avoiding(store, disruptions.closures(store, [alert(text, "201")], noon, noon))
    # Boarding at Alpha for Gamma would mean riding through; from Beta it is fine.
    found = schedule_planner.plan(store, ALPHA, GAMMA, noon, avoid=avoid)
    assert not any(
        isinstance(leg, schedule_planner.Ride) and leg.row_on == leg.trip.start
        for journey in found for leg in journey
    )
    found = schedule_planner.plan(store, (-114.0, 51.02), GAMMA, noon, avoid=avoid)
    assert isinstance(found[0][1], schedule_planner.Ride)


def test_the_subject_of_an_alert_is_not_every_route_it_meets(store, noon):
    text = "9 Loop: No service due to a collision"
    found = disruptions.closures(store, [alert(text, "9", "201")], noon, noon)
    assert [c.route for c in found] == ["9"]


def test_todays_trouble_does_not_count_next_week(store, noon):
    now, later = noon, noon + 7 * 86400

    def count(**when):
        return len(disruptions.closures(store, [alert("No service", "201", **when)], later, now))

    assert count() == 0
    assert count(starts_at=now - 5 * 86400) == 1  # it has lasted, so it probably will
    assert count(ends_at=later - 60) == 0
    assert count(ends_at=later + 60) == 1


def test_a_way_around_comes_first_and_nothing_is_hidden(plan, noon, monkeypatch):
    monkeypatch.setattr(trip_service.time, "time", lambda: noon)
    beta = (-114.0, 51.02)
    text = "No service between Beta and Gamma stations"
    usual = plan(beta, GAMMA, leave_time=noon)["routes"]
    assert rides(usual[0]) and usual[0]["disrupted"] == []
    around, *rest = plan(beta, GAMMA, leave_time=noon, alerts=[alert(text, "201")])["routes"]
    assert around["avoids"] == ["Red Line"] and not rides(around)
    assert rest[0]["disrupted"] == ["Red Line"] and rides(rest[0])


def test_cancelled_trips_are_not_planned(plan, noon, monkeypatch):
    monkeypatch.setattr(trip_service.time, "time", lambda: noon - 300)
    first = rides(plan(ALPHA, GAMMA, leave_time=noon - 300)["routes"][0])[0]
    assert first["trip_id"] == "T1" and first["later_departures"] == [noon + 30 * MIN]
    gone = {"T1": cancel("T1", noon)}
    assert rides(plan(ALPHA, GAMMA, leave_time=noon - 300, updates=gone)["routes"][0])[0]["trip_id"] == "T2"


def test_a_rider_can_go_without_a_route(plan, noon):
    beta = (-114.0, 51.02)
    found = plan(beta, GAMMA, leave_time=noon, avoid=("201",))
    assert not any(rides(r) for r in found["routes"])
    found = plan((-114.0, 50.99), FAR_END, leave_time=noon, avoid=("201",))
    assert not found["success"] and "201" in found["error"]


def test_a_closed_stop_is_passed_through(store, noon):
    closed = schedule_planner.Avoid(stops=frozenset({store.stop_index["B"]}))
    found = schedule_planner.plan(store, ALPHA, GAMMA, noon, avoid=closed)
    assert any(isinstance(leg, schedule_planner.Ride) for leg in found[0])


# ---- park and ride -------------------------------------------------------

HOME = (-114.0, 50.93)  # 8 km south of Alpha


@pytest.fixture
def lot(store, monkeypatch):
    monkeypatch.setitem(store.cache, "lots", None)
    del store.cache["lots"]
    text = '{"calgary": [{"name": "", "lat": 51.0, "lon": -114.001, "fee": "no"},' \
           ' {"name": "Nowhere", "lat": 50.5, "lon": -114.0, "fee": null}]}'
    monkeypatch.setattr(park_ride, "LOTS_FILE", type("F", (), {"read_text": lambda *_: text}))


def test_drive_then_train(plan, lot, noon):
    (route,) = plan(HOME, GAMMA, leave_time=noon, access="car")["routes"]
    drive, _, ride = route["segments"]
    assert drive["type"] == "drive" and drive["to"]["name"] == "Alpha Station park and ride"
    assert drive["parking_fee"] == "no"
    assert ride["trip_id"] == "T2"
    # Time to drive, park and walk to the platform, and no longer.
    walk = route["segments"][1]
    assert walk["departure_time"] == drive["arrival_time"] + drive["parking_seconds"]
    assert route["mode_chips"][0]["type"] == "drive"


def test_arriving_on_time_by_car(plan, lot, noon):
    (route,) = plan(HOME, GAMMA, arrive_by=noon + 55 * MIN, access="car")["routes"]
    assert route["summary"]["arrive_at"] <= noon + 55 * MIN
    assert rides(route)[0]["trip_id"] == "T2"


def test_cycle_then_train(plan, noon):
    (route, *_) = plan((-114.0, 50.98), GAMMA, leave_time=noon, access="bike")["routes"]
    assert route["segments"][0]["type"] == "bike"
    assert route["segments"][0]["to"]["name"] == "Alpha Station"
    assert "parking_fee" in route["segments"][0] and route["segments"][0]["parking_fee"] is None


def test_parking_must_be_on_the_way(plan, lot, noon):
    found = plan((-114.0, 51.001), GAMMA, leave_time=noon, access="bike")
    assert found["success"]  # Alpha is right there
    found = plan((-114.0, 51.03), GAMMA, leave_time=noon, access="car")
    assert not found["success"] and "park and ride" in found["error"]


# ---- French --------------------------------------------------------------


def test_trips_in_french(plan, noon):
    route = plan(ALPHA, FAR_END, leave_time=noon, lang="fr")["routes"][0]
    said = [s["instruction"] for s in route["segments"]]
    assert "Prenez la ligne rouge en direction de Gamma Station" in said
    assert "Prenez l'autobus 9 en direction de Loop" in said
    assert rides(route)[0]["line"] == "Ligne rouge"


def test_every_translation_keeps_its_blanks():
    import re

    for english, french in language.FRENCH.items():
        assert sorted(re.findall(r"{\w+}", english)) == sorted(re.findall(r"{\w+}", french)), english


def test_every_sentence_is_translated():
    """Whatever the code passes to tr() as a literal has French."""
    import ast
    from pathlib import Path

    said = set()
    for path in Path(language.__file__).parent.glob("*.py"):
        for node in ast.walk(ast.parse(path.read_text())):
            if isinstance(node, ast.Call) and getattr(node.func, "id", "") == "tr" and node.args:
                said |= {
                    n.value for n in ast.walk(node.args[0])
                    if isinstance(n, ast.Constant) and isinstance(n.value, str) and " " in n.value.strip(" ")
                }
    assert said and said - set(language.FRENCH) == set()


def test_the_language_is_the_requests_own(store, monkeypatch):
    async def ask():
        transport = httpx.ASGITransport(app=main.app)
        async with httpx.AsyncClient(transport=transport, base_url="http://test") as c:
            async def error(lang):
                ends = "origin_lng=-114&origin_lat=51&dest_lng=-114&dest_lat=51.04"
                return (await c.get(f"/trip/plan?{ends}&access=car&lang={lang}")).json()["error"]

            bad = await c.get("/alerts?lang=xx")
            return await asyncio.gather(error("fr"), error("en")), bad.status_code

    async def nothing(*_):
        return None

    monkeypatch.setattr(trip_service, "get_alerts", nothing)
    monkeypatch.setattr(trip_service, "get_trip_updates", nothing)
    monkeypatch.setattr(trip_service, "get_store", lambda: None)
    trip_service._plan_cache.clear()
    (french, english), bad = asyncio.run(ask())
    assert french.startswith("L'horaire") and english.startswith("The transit schedule")
    assert bad == 422


def test_notifications_in_french(tmp_path, store, noon, monkeypatch):
    sent = []
    monkeypatch.setattr(push, "_post", lambda _, message: sent.append(message) or True)
    subscribers = push.Subscribers(tmp_path / "p.sqlite3")
    subscribers.save(wishes(commute=PLAN, lang="fr"), [], noon)
    push._tick(subscribers, store, {}, [], noon + 15 * MIN)
    assert sent[0].title == "Partez avant 12 h 25 pour le travail"
    assert sent[0].body.startswith("Ligne rouge à 12 h 30, départ de Alpha Station")
    language.use("en")


def test_older_subscribers_are_kept(tmp_path, noon):
    path = tmp_path / "old.sqlite3"
    with sqlite3.connect(path) as db:
        db.execute(push._SCHEMA.replace(", lang TEXT NOT NULL DEFAULT 'en'", ""))
        db.execute("INSERT INTO subscribers VALUES ('x', '{}', '[]', NULL, 10, '{}', '{}', ?)", (noon,))
    (subscriber,) = push.Subscribers(path).all()
    assert subscriber.id == "x" and subscriber.lang == "en"


def test_a_commute_is_worded_in_the_readers_language():
    from services import commute, language

    ride = {"name": "Red Line"}
    language.use("fr")
    try:
        assert commute._worded({"rides": [ride, {"name": "Route 9"}]})["rides"] == [
            {"name": "Ligne rouge"}, {"name": language.tr("Route {route}", route="9")},
        ]
    finally:
        language.use("en")
    assert ride["name"] == "Red Line"  # what push.py remembers stays as it was


def test_prices_are_written_the_readers_way():
    from services import language

    assert language.price(4) == "$4.00"
    language.use("fr")
    try:
        assert language.price(4) == "4,00\u00a0$"
    finally:
        language.use("en")

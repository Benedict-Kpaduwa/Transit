"""My commute and notifications. Uses conftest's tiny schedule."""

import asyncio
import json
import sys
from concurrent.futures import ThreadPoolExecutor

import httpx
import main
import pytest
from google.transit import gtfs_realtime_pb2 as pb
from conftest import FILES
from services import commute, gtfs_static, push, realtime
from test_backend import ALPHA, GAMMA, update

MIN = 60
# Alpha 12:00 and 12:30 to Gamma, 20 minutes; five minutes' walk at each end.
TO_WORK = commute.Way(
    time="13:00", rides=[{"from_stop": "A", "to_stop": "C"}], walks=[300, 300]
)
WEEKDAYS = [0, 1, 2, 3, 4]
PLAN = commute.Commute(days=WEEKDAYS, work=TO_WORK)


def cancel(trip_id, now):
    feed = pb.FeedMessage()
    feed.header.gtfs_realtime_version = "2.0"
    feed.header.timestamp = now
    trip = feed.entity.add(id="1").trip_update.trip
    trip.trip_id = trip_id
    trip.schedule_relationship = pb.TripDescriptor.CANCELED
    return realtime.parse_trip_updates(feed)[trip_id]


def late(minutes, noon, now):
    return {"T2": update("T2", [("A", noon + (30 + minutes) * MIN), ("B", noon + (40 + minutes) * MIN),
                                ("C", noon + (50 + minutes) * MIN)], now)}


def alert(key, *routes, stops=()):
    return {"id": key, "title": f"Trouble {key}", "description": "Details", "routes": list(routes), "stops": list(stops)}


# ---- the commute itself --------------------------------------------------


def test_to_work_leaves_as_late_as_it_can(store, noon):
    found = commute.status(store, {}, [], PLAN, noon - 3600)
    assert found["direction"] == "work" and found["target"] == noon + 60 * MIN
    plan = found["journey"]
    assert plan["rides"][0]["trip_id"] == "T2" and not plan["late"]
    assert plan["leave_at"] == noon + 25 * MIN and plan["arrive_at"] == noon + 55 * MIN


def test_a_late_train_means_an_earlier_one(store, noon):
    plan = commute.status(store, late(10, noon, noon - 600), [], PLAN, noon - 600)["journey"]
    assert plan["rides"][0]["trip_id"] == "T1"
    # Once that has gone, late is better than never.
    plan = commute.status(store, late(10, noon, noon + 600), [], PLAN, noon + 600)["journey"]
    assert plan["rides"][0]["trip_id"] == "T2" and plan["late"] and plan["rides"][0]["realtime"]


def test_cancelled_trains_are_avoided_and_mentioned(store, noon):
    now = noon - 600
    found = commute.status(store, {"T2": cancel("T2", now)}, [], PLAN, now)
    assert found["journey"]["rides"][0]["trip_id"] == "T1"
    assert found["cancelled"]["trip_id"] == "T2"


def test_home_starts_no_earlier_than_asked(store, noon):
    way = TO_WORK.model_copy(update={"time": "12:10"})
    plan = commute.Commute(days=WEEKDAYS, home=way)
    found = commute.status(store, {}, [], plan, noon - 3600)
    assert found["direction"] == "home"
    assert found["journey"]["rides"][0]["trip_id"] == "T2"  # not the 12:00


def test_changing_vehicles_leaves_time_to_change(store, noon):
    way = commute.Way(
        time="13:05",
        rides=[{"from_stop": "A", "to_stop": "C"}, {"from_stop": "L1", "to_stop": "L2"}],
        walks=[0, 120, 0],
    )
    plan = commute.journey(store, {}, "work", way, noon + 65 * MIN, noon - 600)
    assert [r["trip_id"] for r in plan["rides"]] == ["T1", "B1"]


def test_the_next_trip_is_on_a_commuting_day(store, noon):
    friday = commute.Commute(days=[4], work=TO_WORK)
    assert commute.upcoming(friday, noon).day.isoformat() == "2027-01-01"
    # Monday's is over an hour after it was due; Tuesday is next.
    assert commute.upcoming(PLAN, noon + 121 * MIN).day.isoformat() == "2026-12-29"


def test_only_alerts_about_the_stops_used_count(store, noon):
    alerts = [alert("1", "201"), alert("2", "201", stops=["B"]), alert("3", "9"), alert("4", "201", stops=["A"])]
    found = commute.status(store, {}, alerts, PLAN, noon - 600)
    assert [a["id"] for a in found["alerts"]] == ["1", "4"]


def test_renumbered_stops_are_noticed(store, noon):
    way = commute.Way(time="13:00", rides=[{"from_stop": "gone", "to_stop": "C"}], walks=[0, 0])
    found = commute.status(store, {}, [], commute.Commute(days=WEEKDAYS, work=way), noon)
    assert found["outdated"] and found["journey"] is None


def test_options_hold_no_addresses(store, noon):
    # On Christmas Eve: tomorrow has no service, but Monday does.
    now = noon - 4 * 24 * 3600
    (found,) = commute.options(store, "work", ALPHA, GAMMA, WEEKDAYS, "13:00", now)
    assert found["way"]["rides"] == [{"from_stop": "A", "to_stop": "C"}]
    assert found["journey"]["rides"][0]["trip_id"] == "T2"
    assert set(found["way"]) == {"time", "rides", "walks"}


# ---- notifications -------------------------------------------------------


@pytest.fixture
def subscribers(tmp_path):
    return push.Subscribers(tmp_path / "push.sqlite3")


def wishes(**wants):
    address = {"endpoint": "https://fcm.googleapis.com/fcm/send/x", "keys": {"p256dh": "k", "auth": "a"}}
    return push.Wishes(subscription=address, **wants)


@pytest.fixture
def tick(subscribers, store, monkeypatch):
    """Runs one round and returns the messages it sent."""
    sent = []

    def post(_, message):
        sent.append(message)
        return True

    monkeypatch.setattr(push, "_post", post)

    def run(now, updates=None, alerts=()):
        sent.clear()
        push._tick(subscribers, store, updates or {}, list(alerts), now)
        return list(sent)

    return run


def test_told_once_when_to_leave(subscribers, tick, noon):
    subscribers.save(wishes(commute=PLAN), [], noon)
    assert tick(noon + 14 * MIN) == []
    (message,) = tick(noon + 15 * MIN, alerts=[alert("1", "201")])
    assert message.title == "Leave by 12:25 pm for work"
    assert "Red Line at 12:30 pm from Alpha Station" in message.body and "Trouble 1" in message.body
    assert message.link == "/#commute=work&city=calgary"
    assert tick(noon + 16 * MIN) == []
    assert tick(noon + 45 * MIN) == []  # it left, with them on it


def test_told_again_when_the_plan_changes(subscribers, tick, noon):
    subscribers.save(wishes(commute=PLAN), [], noon)
    now = noon + 16 * MIN
    assert len(tick(now)) == 1
    assert tick(now + 30, late(2, noon, now)) == []  # not worth it
    (message,) = tick(now + 60, late(9, noon, now))
    assert message.title == "The 12:30 pm Red Line is 9 min late"
    assert message.body.startswith("Leave by 12:34 pm")
    assert tick(now + 90, late(9, noon, now)) == []


def test_told_when_the_train_is_cancelled(subscribers, tick, noon):
    early = commute.Commute(days=WEEKDAYS, work=TO_WORK.model_copy(update={"time": "12:30"}))
    subscribers.save(wishes(commute=early), [], noon)
    now = noon - 10 * MIN
    (first,) = tick(now)
    assert first.title == "Leave by 11:55 am for work"
    (message,) = tick(now + 60, {"T1": cancel("T1", now)})
    assert message.title == "The 12:00 pm Red Line is cancelled"
    assert "12:30 pm" in message.body


def test_a_commute_set_up_in_the_evening_waits_for_tomorrow(subscribers, tick, noon):
    way = commute.Way(time="11:00", rides=[{"from_stop": "A", "to_stop": "C"}], walks=[0, 0])
    subscribers.save(wishes(commute=commute.Commute(days=WEEKDAYS, home=way)), [], noon)
    assert tick(noon + 31 * MIN) == []


def test_alerts_are_told_once_and_not_at_night(subscribers, tick, noon):
    old, new, other = alert("old", "9"), alert("new", "9"), alert("other", "3")
    subscribers.save(wishes(routes=["9"]), [old], noon)
    assert tick(noon, alerts=[old, other]) == []
    night = noon + 12 * 3600
    assert tick(night, alerts=[old, new, other]) == []
    (message,) = tick(night + 7 * 3600, alerts=[old, new, other])
    assert message.title == "Route 9: Trouble new"
    assert tick(night + 7 * 3600 + 30, alerts=[old, new]) == []
    assert tick(night + 7 * 3600 + 60, alerts=[]) == []
    assert tick(night + 7 * 3600 + 90, alerts=[old, new]) == []  # flickering feed
    (many,) = tick(night + 8 * 3600, alerts=[alert(str(i), "9") for i in range(5)])
    assert many.title == "5 new alerts on your routes"


def test_a_failed_push_is_tried_again_and_a_dead_address_forgotten(
    subscribers, tick, store, noon, monkeypatch
):
    subscribers.save(wishes(commute=PLAN), [], noon)
    good, now = push._post, noon + 16 * MIN

    def fails(*_):
        raise ConnectionError

    monkeypatch.setattr(push, "_post", fails)
    tick(now)
    monkeypatch.setattr(push, "_post", good)
    assert len(tick(now + 30)) == 1
    monkeypatch.setattr(push, "_post", lambda *_: False)
    subscribers.save(wishes(commute=PLAN, routes=["9"]), [], noon)
    tick(now, alerts=[alert("1", "9")])
    assert not subscribers.any()


@pytest.mark.parametrize("endpoint", [
    "http://fcm.googleapis.com/x", "https://169.254.169.254/latest", "https://localhost/x",
    "https://fcm.googleapis.com.evil.test/x", "https://fcm.googleapis.com:8000/x",
    "https://evilpush.apple.com/x", "https://fcm.googleapis.com@evil.test/x",
])
def test_the_server_only_posts_to_push_services(endpoint):
    with pytest.raises(ValueError):
        push.Address(endpoint=endpoint, keys={"p256dh": "k", "auth": "a"})


def test_subscribing_and_leaving(tmp_path, store, monkeypatch):
    sent = []
    monkeypatch.setattr(push.settings, "data_dir", str(tmp_path))
    monkeypatch.setattr(push, "_post", lambda _, m: sent.append(m) or True)
    monkeypatch.setattr(main, "get_store", lambda: store)

    async def no_alerts():
        return []

    monkeypatch.setattr(push, "get_alerts", no_alerts)
    assert push.open_store()
    key = push.public_key()
    assert len(key) == 87 and push.open_store() and push.public_key() == key  # kept

    async def post(path, body):
        transport = httpx.ASGITransport(app=main.app)
        async with httpx.AsyncClient(transport=transport, base_url="http://test") as c:
            return await c.post(path, content=body, headers={"Content-Type": "application/json"})

    body = wishes(routes=["9"], commute=PLAN).model_dump_json()
    for _ in range(2):
        assert asyncio.run(post("/push/subscribe", body)).status_code == 204
    assert [m.tag for m in sent] == ["hello"]  # greeted once
    assert len(push._subscribers.all()) == 1
    gone = json.dumps({"endpoint": "https://fcm.googleapis.com/fcm/send/x"})
    assert asyncio.run(post("/push/unsubscribe", gone)).status_code == 204
    assert not push._subscribers.any()

    question = {"direction": "work", "origin": ALPHA, "destination": GAMMA, "days": [0], "time": "13:00"}
    r = asyncio.run(post("/commute/options", json.dumps(question)))
    assert r.status_code == 200 and len(r.json()["options"]) == 1
    question["origin"] = [999, 0]
    assert asyncio.run(post("/commute/options", json.dumps(question))).status_code == 422


def test_first_plans_at_the_same_moment(tmp_path, request):
    """Right after a restart, two threads both find the planner's tables missing."""
    for name, text in FILES.items():
        (tmp_path / name).write_text(text)
    interval = sys.getswitchinterval()
    request.addfinalizer(lambda: sys.setswitchinterval(interval))
    sys.setswitchinterval(1e-6)  # so that threads interrupt each other constantly
    for _ in range(50):
        fresh = gtfs_static.load_store(tmp_path)
        with ThreadPoolExecutor(8) as pool:
            plans = [
                pool.submit(commute.options, fresh, "work", ALPHA, GAMMA, WEEKDAYS, "13:00", 1798200000)
                for _ in range(8)
            ]
            assert all(len(p.result()) == 1 for p in plans)

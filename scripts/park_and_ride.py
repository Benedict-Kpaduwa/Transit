"""
Fetches every city's park and ride lots from OpenStreetMap into
backend/park_and_ride.json, which the trip planner reads.

    backend/venv/bin/python scripts/park_and_ride.py

Lots change rarely, so this is run by hand and the result checked in. The data
is © OpenStreetMap contributors, under the Open Database Licence.
"""

import json
import math
import re
import time
from pathlib import Path

import httpx

ROOT = Path(__file__).resolve().parent.parent
OUT = ROOT / "backend" / "park_and_ride.json"
OVERPASS = "https://overpass-api.de/api/interpreter"
# Lots this close together are one place to a driver.
SAME_PLACE_M = 350
# Not for changing to transit, or not for everyone.
SKIP = re.compile(r"park (and|&) bike|car ?pool|\bprivate\b|long.?term|\bfly\b", re.I)


def query(bounds) -> str:
    west, south, east, north = bounds
    box = f"({south},{west},{north},{east})"
    return f"""[out:json][timeout:120];(
        nwr["amenity"="parking"]["park_ride"]["park_ride"!~"^(no|carpool|car_sharing)$"]{box};
        nwr["amenity"="parking"]["name"~"park (and|&|.n.) ride|park.?ride|incitatif",i]{box};
    );out center tags;"""


def meters(a, b) -> float:
    kx = math.cos(math.radians(a["lat"]))
    return 111_195 * math.hypot(a["lat"] - b["lat"], (a["lon"] - b["lon"]) * kx)


def lots(bounds) -> list:
    for wait in (30, 60, 120, 0):  # it is often busy
        reply = httpx.post(
            OVERPASS, data={"data": query(bounds)}, timeout=180,
            headers={"User-Agent": "park-and-ride-lookup/1.0"},
        )
        if reply.status_code not in (429, 502, 503, 504):
            break
        time.sleep(wait)
    reply.raise_for_status()
    places = []
    for element in reply.json()["elements"]:
        tags, at = element["tags"], element.get("center", element)
        name = tags.get("name", "")
        if tags.get("access") in ("private", "no") or SKIP.search(name):
            continue
        fee = tags.get("fee")
        # "Mo-Fr 06:00-18:00" and the like: free only some of the time.
        fee = {"no": False, None: None}.get(fee, True)
        size = tags.get("capacity", "")
        lot = {
            "name": name, "lat": round(at["lat"], 6), "lon": round(at["lon"], 6),
            "fees": {fee}, "size": int(size) if size.isdigit() else 0,
        }
        near = next((p for p in places if meters(p, lot) < SAME_PLACE_M), None)
        if near is None:
            places.append(lot)
            continue
        near["fees"] |= lot["fees"]
        # Send people to the bigger one.
        if lot["size"] > near["size"]:
            near.update({k: lot[k] for k in ("name", "lat", "lon", "size")})
        near["name"] = near["name"] or lot["name"]
    return [
        {
            "name": p["name"], "lat": p["lat"], "lon": p["lon"],
            # "some": part of it is free. None: nobody has said.
            "fee": "some" if {True, False} <= p["fees"] else "yes" if True in p["fees"]
            else "no" if False in p["fees"] else None,
        }
        for p in sorted(places, key=lambda p: (p["lat"], p["lon"]))
    ]


if __name__ == "__main__":
    found = {}
    for city in json.loads((ROOT / "cities.json").read_text("utf-8")):
        found[city["id"]] = lots(city["bounds"])
        print(city["name"], len(found[city["id"]]))
        time.sleep(5)  # it's a free service
    rows = ",\n".join(
        f'  {json.dumps(city)}: [\n'
        + ",\n".join(f"    {json.dumps(lot, ensure_ascii=False)}" for lot in places)
        + "\n  ]"
        for city, places in found.items()
    )
    OUT.write_text(f"{{\n{rows}\n}}\n", "utf-8")

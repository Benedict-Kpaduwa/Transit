# Calgary Transit Live Tracker

Live CTrains and buses on a 3D map of Calgary, with departure boards and door-to-door trip planning. There is a web app, an iOS app, and one API behind both.

## What it does

- **Live map**: buses at their reported GPS positions and CTrains placed between stations, drawn as 3D models when you zoom in. Pick one to see its next stop and delay, or follow it with the camera.
- **Departures**: live predictions for any station or bus stop, and for the stops nearest you. Trips with no prediction are labelled "Scheduled".
- **Trip planner**: transit, driving and walking routes, leaving now, leaving at, or arriving by a given time. Shows walking directions, transfers, stops along the way, later departures, fares and service alerts.
- **Trip guidance**: start a trip and it tells you when to leave, how far off your bus is and when to get off, using the live trip and your location. If you miss a connection it plans again.
- **Saved places**: home, work, favourite stops and routes to watch for disruptions. Kept on the device; there are no accounts.
- **Links** that open a stop, station or trip. Your own location is never put in one.
- **Offline**: the web app can be installed, and keeps the timetables of saved stops.
- **Step-free routes**, where the Transit App API says so. The city's schedule has no accessibility data, so the fallback planner can't.
- **Punctuality** of each route, measured by the API over the last 28 days. A route is shown once there are 100 observations.
- **Service alerts** from the City of Calgary.

The city publishes no GPS for CTrains. Their positions are estimated from live stop-time predictions and the shape of the track.

## Running it locally

You need Python 3.12, Node 22, pnpm 10 and a [Mapbox](https://www.mapbox.com/) access token. A [Transit App API](https://transitapp.com/apis) key is optional: without one, trips are planned from the published schedule.

**API** (http://localhost:8000, interactive docs at `/docs`)

```bash
cd backend
python3 -m venv venv && source venv/bin/activate
pip install -r requirements-dev.txt
cp .env.example .env        # add your keys
python main.py
```

The first start downloads the city's schedule, so give it a minute. After that the API replaces the schedule by itself whenever the city publishes a new one.

**Web app** (http://localhost:5173)

```bash
cd frontend
pnpm install
cp .env.example .env.local  # add VITE_MAPBOX_ACCESS_TOKEN
pnpm dev
```

For local development, set `VITE_API_BASE_URL=http://localhost:8000`. The example value, `/api`, is for production, where Nginx serves both.

**iOS app**: see [ios/README.md](ios/README.md).

## Configuration

| File | Variable | Purpose |
|---|---|---|
| `backend/.env` | `MAPBOX_ACCESS_TOKEN` | Walking and driving directions, place search |
| `backend/.env` | `TRANSIT_API_KEY` | Transit App trip planning (optional) |
| `frontend/.env.local` | `VITE_MAPBOX_ACCESS_TOKEN` | Map tiles and map search. Visible in the browser, so restrict it by URL |
| `frontend/.env.local` | `VITE_API_BASE_URL` | Where the API is |
| `backend/.env` | `DATA_DIR` | Where punctuality history is kept (default `backend/data`) |

## Checks

```bash
cd backend && python -m pytest
cd frontend && pnpm lint && pnpm build && pnpm test
```

`pnpm test` drives the production build in a browser with the API and map tiles faked, including an accessibility check. The first time, run `pnpm exec playwright install chromium`. GitHub Actions runs all of this on every pull request, and `.github/workflows/uptime.yml` checks the live site every 15 minutes.

## How it fits together

```
backend/
  main.py                          HTTP endpoints
  services/gtfs_static.py          schedule: download, index, refresh
  services/realtime.py             live vehicles, predictions, alerts
  services/ctrain_interpolation.py where each train is between stops
  services/arrivals_service.py     departure boards
  services/live_trip.py            one trip stop by stop, and timetables
  services/reliability.py          punctuality history (SQLite)
  services/client_errors.py        crash reports from the web app
  services/trip_service.py         trip planning (Transit App API)
  services/schedule_planner.py     fallback planner using the schedule
  services/network.py              stations, tracks, stops, route shapes
  services/mapbox.py               street directions and place search
frontend/src/
  components/Map.tsx               the map and everything on it
  lib/map/                         map layers and the 3D vehicle layer
  lib/vehicle-animator.ts          smooth movement between position reports
  lib/guidance.ts                  what a rider should do next (also in Swift, for iOS)
  hooks/useTripPlanner.ts          trip planner state
  service-worker.js                offline support
  components/trip/                 trip planner UI, desktop and mobile
ios/                               SwiftUI app
deploy/                            production compose file and scripts
```

## API

| Endpoint | Returns |
|---|---|
| `GET /health` | Status, age of the live feeds, recent browser crashes |
| `GET /vehicles/ctrains`, `/vehicles/buses` | Vehicles on the road now |
| `GET /arrivals/nearby?lat=&lng=` | Departures from the closest stops |
| `GET /arrivals/station/{name}`, `/arrivals/{stop_id}` | Departures from one place |
| `GET /alerts` | Service alerts |
| `GET /trip/plan?origin_lng=&origin_lat=&dest_lng=&dest_lat=` | Transit routes; add `leave_time` or `arrive_by` (Unix seconds) |
| `GET /trips/{trip_id}/live?near=` | One trip's times at every stop, as it is running now |
| `GET /timetable?stop_id=` or `?station=` | Scheduled departures for the next `days` (1 to 3) |
| `GET /reliability?route=` | How often each route is on time |
| `GET /shapes/{shape_id}` | The track of a trip, with distances |
| `POST /client-errors` | Records a browser crash |
| `GET /directions/simple` | Walking or driving route |
| `GET /geocode?q=` | Stations, stops, addresses and places |
| `GET /lrt/stations`, `/lrt/stations/sorted`, `/lrt/tracks` | CTrain network (GeoJSON) |
| `GET /stops`, `/stops/nearby`, `/routes/{route}/shape` | Bus stops and route shapes |

## Deployment

Pushing to `master` deploys to AWS EC2. See [DEPLOY.md](DEPLOY.md).

## Data

Schedule and live feeds come from [Calgary's open data portal](https://data.calgary.ca/). Maps, directions and search come from [Mapbox](https://www.mapbox.com/). Trip planning uses the [Transit App API](https://transitapp.com/apis).

## Authors

- [Benedict Kpaduwa](https://github.com/Benedict-Kpaduwa)
- [Kamsi Okonji](https://github.com/kamsiokonji)

UI inspired by the [Spots Project](https://spots.aksharbarot.com). Found a problem? [Open an issue](https://github.com/Benedict-Kpaduwa/Transit/issues).

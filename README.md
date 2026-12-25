# Transit Live

Live trains and buses on a 3D map of Canadian cities, with departure boards and door-to-door trip planning. It began in Calgary. There is a web app, an Android app that wraps it, an iOS app, and one API behind them all.

## Cities

| City | Trains | Live buses | Service alerts |
|---|---|---|---|
| Calgary | Predictions, when the city publishes them; otherwise the timetable | Yes | Yes |
| Edmonton | Timetable | Yes | Yes |
| Toronto (TTC) | Timetable | Yes, with streetcars | Yes |
| Vancouver (TransLink) | Timetable | With a free key | With a free key |
| Montréal (STM) | Timetable | With a free key | No |
| Ottawa (OC Transpo) | Timetable | With a free key | No |

Departures and trip planning work in all of them. Where there is no live data, times are the timetable's and are labelled so.

## What it does

- **Live map**: buses at their reported GPS positions and trains placed between stations, drawn as 3D models when you zoom in. Pick one to see its next stop and delay, or follow it with the camera.
- **Departures**: live predictions for any station or bus stop, and for the stops nearest you. Trips with no prediction are labelled "Scheduled".
- **Trip planner**: transit, park and ride, cycling, driving and walking routes, leaving now, leaving at, or arriving by a given time. Shows walking directions, transfers, stops along the way, later departures, fares and service alerts.
- **"Will I make it?"**: how often a change of vehicles works out, from how late both routes have run at that time of day, and when the next one leaves if it doesn't. Shown once there is enough history, 100 observations of a route.
- **Around disruptions**: when part of a line isn't running, trips that go around it come first and the others are marked. A route with an alert can also be left out by hand.
- **Park and ride, and bikes**: drive or cycle to a station and take the train from there, or cycle all the way. Only the way there is planned, not getting back to the car, and nobody publishes how full the lots are.
- **English and French**, on the web, on the iPhone and in notifications. Stop names and most alerts stay in the language the city publishes them in.
- **Trip guidance**: start a trip and it tells you when to leave, how far off your bus is and when to get off, using the live trip and your location. If you miss a connection it plans again.
- **My commute**: when to leave for work and for home, on which days, as things are running now.
- **Notifications** with the app closed: when it's time to leave, if that bus is then late or cancelled, and when something happens on a route you watch. Web and Android. The iPhone app sets its own reminders on the phone, so a delay that starts while it is closed can arrive late or not at all; the web app added to the Home Screen gets them in full.
- **Saved places**: home, work, favourite stops and routes to watch for disruptions. Kept on the device; there are no accounts.
- **Links** that open a stop, station or trip. Your own location is never put in one.
- **Offline**: the web app can be installed, and keeps the timetables of saved stops.
- **Step-free routes**, where the Transit App API says so. The published schedule isn't used for this, so the fallback planner can't.
- **Punctuality** of each route, measured by the API over the last 28 days. A route is shown once there are 100 observations.
- **Service alerts** from the city.
- **Accessible** by design: the web app aims for WCAG 2.1 AA. Everything on the map is also in a list that works from the keyboard and with a screen reader, and the layout holds at 400% zoom, with text at twice the size, and with less movement.
- **Several cities**: pick one, or take the suggestion when you are in another. Each keeps its own saved places.

No city here publishes GPS for its trains. Their positions are estimated from stop times and the shape of the track. All are drawn as the same Calgary train.

## Running it locally

You need Python 3.12, Node 22, pnpm 10 and a [Mapbox](https://www.mapbox.com/) access token. A [Transit App API](https://transitapp.com/apis) key is optional: without one, trips are planned from the published schedule.

**API** (http://localhost:8000, interactive docs at `/docs`)

```bash
cd backend
python3 -m venv venv && source venv/bin/activate
pip install -r requirements-dev.txt
cp .env.example .env        # add your keys
python main.py              # Calgary
python dev.py               # every city, on ports 8000 to 8005
python dev.py calgary toronto
```

The first start downloads each schedule, so give it a minute. After that the API replaces the schedule by itself whenever the city publishes a new one.

**Web app** (http://localhost:5173)

```bash
cd frontend
pnpm install
cp .env.example .env.local  # add VITE_MAPBOX_ACCESS_TOKEN
pnpm dev
```

Leave `VITE_API_BASE_URL` at `/api`: the dev server passes `/api/<city>/` on to the right port. Only the cities you started will load.

**iOS app**: see [ios/README.md](ios/README.md). **Android app**: see [android/README.md](android/README.md).

## Configuration

| File | Variable | Purpose |
|---|---|---|
| `backend/.env` | `MAPBOX_ACCESS_TOKEN` | Walking, cycling and driving directions, place search |
| `backend/.env` | `TRANSIT_API_KEY` | Transit App trip planning (optional) |
| `backend/.env` | `TRANSLINK_API_KEY` | Live Vancouver data, from [TransLink](https://www.translink.ca/about-us/doing-business-with-translink/app-developer-resources) (optional) |
| `backend/.env` | `STM_API_KEY` | Live Montréal data, from [STM](https://portail.developpeurs.stm.info/) (optional) |
| `backend/.env` | `OCTRANSPO_API_KEY` | Live Ottawa data, from [OC Transpo](https://www.octranspo.com/en/plan-your-trip/travel-tools/developers/) (optional) |
| `frontend/.env.local` | `VITE_MAPBOX_ACCESS_TOKEN` | Map tiles and map search. Visible in the browser, so restrict it by URL |
| `frontend/.env.local` | `VITE_API_BASE_URL` | Where the API is |
| `backend/.env` | `DATA_DIR` | Where punctuality history and notification subscriptions are kept (default `backend/data`) |
| `backend/.env` | `SITE_URL` | Your site's address, which browsers' push services require. Change it if you run a copy |

## Words and languages

The English sentence is the key. Write `t("Leave by {time}", { time })` on the web and `tr("Leave by {time}", time=...)` on the server, always as a whole sentence, then add the French to `frontend/src/lib/i18n/fr.ts` or `backend/services/language.py`. `pnpm test` fails if text on a screen skips this or a sentence has no translation. The iPhone app uses Xcode's string catalogs. To add a language, add a list beside each French one and its code to the two `LANGUAGES`.

The French was written for this app and hasn't been reviewed by a professional translator.

## Checks

```bash
cd backend && python -m pytest
cd frontend && pnpm lint && pnpm build && pnpm test
```

`pnpm test` drives the production build in a browser with the API and map tiles faked. `e2e/accessibility.spec.ts` checks every screen in both themes, on a computer and on a phone, for contrast, names, keyboard use, zoom and large text. Add new screens to it. It can't replace trying them with a screen reader. The first time, run `pnpm exec playwright install chromium`. GitHub Actions runs all of this on every pull request, and `.github/workflows/uptime.yml` checks the live site every 15 minutes.

## How it fits together

One API process runs per city, all from the same code. `cities.json` describes the cities and is read by the API, the web app, the iOS app and the server's start script. A city with a GTFS schedule can be added there without changing code.

```
cities.json                        the cities: feeds, lines, map area
backend/
  main.py                          HTTP endpoints
  dev.py                           runs several cities at once
  services/city.py                 the city this process serves
  services/gtfs_static.py          schedule: download, index, refresh
  services/realtime.py             live vehicles, predictions, alerts
  services/ctrain_interpolation.py where each train is between stops
  services/arrivals_service.py     departure boards
  services/live_trip.py            one trip stop by stop, and timetables
  services/commute.py              the regular trip to work and back
  services/push.py                 notifications: who wants what, and sending them
  services/reliability.py          punctuality history (SQLite)
  services/client_errors.py        crash reports from the web app
  services/trip_service.py         trip planning (Transit App API)
  services/schedule_planner.py     fallback planner using the schedule
  services/connections.py          how likely a change of vehicles is to work
  services/disruptions.py          which alerts mean a line is down, and where
  services/park_ride.py            driving or cycling to a station
  services/language.py             the server's words, in French
  park_and_ride.json               car parks, from scripts/park_and_ride.py
  services/network.py              stations, tracks, stops, route shapes
  services/mapbox.py               street directions and place search
frontend/src/
  components/Map.tsx               the map and everything on it
  lib/map/                         map layers and the 3D vehicle layer
  lib/vehicle-animator.ts          smooth movement between position reports
  lib/city.ts                      the city on screen
  lib/i18n/                        the web app's words, in French
  lib/guidance.ts                  what a rider should do next (also in Swift, for iOS)
  hooks/useTripPlanner.ts          trip planner state
  lib/push.ts                      turning notifications on and off
  service-worker.js                offline support, and showing notifications
  components/trip/                 trip planner UI, desktop and mobile
ios/                               SwiftUI app
android/                           Android app: the website in a Trusted Web Activity
deploy/                            production compose file and scripts
  start.py                         starts the chosen cities in the container
```

## API

In production each city is under `/api/<city>/`, such as `/api/toronto/alerts`. Plain `/api/` is Calgary, for older apps, and `GET /api/cities` lists what is running. Add `lang=fr` to any of them for French.

| Endpoint | Returns |
|---|---|
| `GET /health` | Status, age of the live feeds, recent browser crashes |
| `GET /vehicles/ctrains`, `/vehicles/buses` | Vehicles on the road now |
| `GET /arrivals/nearby?lat=&lng=` | Departures from the closest stops |
| `GET /arrivals/station/{name}`, `/arrivals/{stop_id}` | Departures from one place |
| `GET /alerts` | Service alerts |
| `GET /trip/plan?origin_lng=&origin_lat=&dest_lng=&dest_lat=` | Transit routes; add `leave_time` or `arrive_by` (Unix seconds), `access=car` or `bike`, and `avoid=` for each route to go without |
| `GET /trips/{trip_id}/live?near=` | One trip's times at every stop, as it is running now |
| `GET /timetable?stop_id=` or `?station=` | Scheduled departures for the next `days` (1 to 3) |
| `GET /reliability?route=` | How often each route is on time |
| `GET /shapes/{shape_id}` | The track of a trip, with distances |
| `POST /commute/options` | Ways to make a commute, to choose from |
| `POST /commute/next` | When to leave for the next trip of a commute |
| `GET /push/key`, `POST /push/subscribe`, `/push/unsubscribe` | Notifications |
| `POST /client-errors` | Records a browser crash |
| `GET /directions/simple` | Walking, cycling or driving route |
| `GET /geocode?q=` | Stations, stops, addresses and places |
| `GET /lrt/stations`, `/lrt/stations/sorted`, `/lrt/tracks` | Train network (GeoJSON) |
| `GET /stops`, `/stops/nearby`, `/routes/{route}/shape` | Bus stops and route shapes |

## What the server knows about people

There are no accounts. Home, work and saved places stay in the browser, and are sent only as part of a question, such as planning a trip, which isn't kept.

Turning notifications on stores the browser's push address, the routes being watched and the commute's stops, walking times, days and times. It never stores an address, but the stops do suggest a neighbourhood. Turning them off deletes all of it, and so do 180 days without opening the app. The messages pass through the browser maker's push service, encrypted.

## Deployment

Pushing to `master` deploys to AWS EC2. See [DEPLOY.md](DEPLOY.md).

## Data

Schedules and live feeds are the open data of [Calgary](https://data.calgary.ca/), [Edmonton](https://data.edmonton.ca/), [Toronto](https://open.toronto.ca/), [TransLink](https://www.translink.ca/), [STM](https://www.stm.info/) and [OC Transpo](https://www.octranspo.com/), each under its own licence. This app isn't affiliated with any of them. Maps, directions and search come from [Mapbox](https://www.mapbox.com/). Trip planning uses the [Transit App API](https://transitapp.com/apis). Park and ride lots are © [OpenStreetMap](https://www.openstreetmap.org/copyright) contributors, under the Open Database Licence; run `scripts/park_and_ride.py` to fetch them again.

Alberta and British Columbia stopped changing their clocks in 2026. Phones and browsers that haven't been updated since don't know, so `fixed_clock` in `cities.json` tells the apps.

## Authors

- [Benedict Kpaduwa](https://github.com/Benedict-Kpaduwa)
- [Kamsi Okonji](https://github.com/kamsiokonji)

UI inspired by the [Spots Project](https://spots.aksharbarot.com). Found a problem? [Open an issue](https://github.com/Benedict-Kpaduwa/Transit/issues).

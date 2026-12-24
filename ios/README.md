# Transit Live — iOS

SwiftUI app (iOS 17+) using **Apple Maps (MapKit)** instead of Mapbox. It talks to the existing FastAPI backend in `../backend`.

## Setup
```sh
brew install xcodegen   # once
cd ios && xcodegen generate && open CalgaryTransit.xcodeproj
```
Set `API_BASE_URL` per configuration in `project.yml` (Debug: `http://localhost:8000`, works in the simulator; use your Mac's LAN IP on a device. Release: your deployed `https://<host>/api`). Re-run `xcodegen generate` after editing.

The cities come from `../cities.json`, which is bundled into the app. A deployed server has them all under `/api`; in development each is on its own port, counting up from the one in `API_BASE_URL` (see `backend/dev.py`).

## Features
- **Cities**: `Models/City.swift`. Choosing another replaces the whole `AppModel`, and saved things are kept per city.
- **Trips**: "Start trip" follows the rider by GPS (also with the screen off, hence the `location` background mode) and against `/trips/{id}/live`. Leave, board and get-off reminders are handed to iOS as local notifications, so they arrive even without location access. `Models/Guidance.swift` mirrors `frontend/src/lib/guidance.ts`: change both together.
- **Saved** home, work, stops and watched routes live in `UserDefaults`.
- **Disruption alerts** come from a background refresh. iOS decides when it runs, sometimes hours apart. Prompt alerts would need a push server.
- **Shared links** open the web app (`WEB_BASE_URL`).

## Tests
```sh
xcodebuild test -project CalgaryTransit.xcodeproj -scheme CalgaryTransit \
  -destination 'platform=iOS Simulator,name=iPhone 17' -derivedDataPath ~/Library/Developer/Xcode/DerivedData/CalgaryTransit
```
If signing fails with "resource fork, Finder information, or similar detritus not allowed", the build folder is inside an iCloud-synced folder; keep `-derivedDataPath` outside it.

## Mapbox → Apple replacements
| Web (Mapbox) | iOS |
|---|---|
| Mapbox GL map, 3D buildings | SwiftUI `Map` with realistic elevation |
| Mapbox Search Box | `MKLocalSearchCompleter` / `MKLocalSearch` |
| `/directions/simple` (walk/drive) | `MKDirections` |

Transit data (stations, tracks, vehicles, arrivals, trip planning) still comes from the backend.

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
- **My commute**: when to leave for work and home, and on what (`/commute/options`, `/commute/next`). "Tell me when to leave" sets local notifications two weeks ahead at the usual times (`Services/CommuteReminders.swift`). The next one is moved to match live times whenever the app is open or iOS wakes it. No push server, so no paid developer account is needed. The cost is that a delay which starts while the app is closed may not be noticed in time.
- **Leave at / arrive by** in Directions, and five ways to go: transit, park and ride, bike, drive and walk.
- **Changes and disruptions**: how likely a change is to work, trips around a line that is down, and "Find a way without" a route that has an alert.
- **French**: `Localizable.xcstrings`, following the phone's language or the app's own in iOS Settings. Wrap text that isn't a literal in a SwiftUI view in `String(localized:)`. Names that come with the data (lines, "Subway") go through `City.named`.
- **Lock screen**: a trip under way is a Live Activity (`CalgaryTransitWidgets`, `Shared/TripActivity.swift`), updated by the app itself.
- **Vehicles** glide between reports, trains along their track (`Models/Motion.swift`). Tap one for its next stops.
- **Cities**: `Models/City.swift`. Choosing another replaces the whole `AppModel`, and saved things are kept per city.
- **Trips**: "Start trip" follows the rider by GPS (also with the screen off, hence the `location` background mode) and against `/trips/{id}/live`. Leave, board and get-off reminders are handed to iOS as local notifications, so they arrive even without location access. `Models/Guidance.swift` mirrors `frontend/src/lib/guidance.ts`: change both together.
- **Saved** home, work, stops and watched routes live in `UserDefaults`.
- **Disruption alerts** come from a background refresh. iOS decides when it runs, sometimes hours apart. Prompt alerts would need a push server and a paid developer account.
- **Shared links** open the web app (`WEB_BASE_URL`).

## Accessibility
Built to WCAG 2.1 AA, the usual yardstick for the ADA. Keep to these when changing a screen:
- **Text**: use `.quiet`, `.good`, `.caution` and `.danger` (`Models/Colours.swift`), not `.secondary`, `.green` or `.orange`, which are too faint. Text on a route's colour uses `color.ink`. `CommuteTests` checks the contrast of each.
- **Colour is never the only sign**: trains carry their line's letter, and a chosen route has a tick.
- **Large text**: `Reflow` stacks a row when text is very large, and `Wrap` carries on underneath. Avoid `lineLimit` and fixed heights.
- **VoiceOver**: whatever can be tapped is a `Button` with a name. Results and changes during a trip are announced. "Stations and vehicles as a list" does what the map does without the map.
- **Motion**: camera moves and gliding vehicles stop with Reduce Motion on.
- **Either way up**: on its side, the sheet moves beside the map.
- Don't put `.sheet` or `.task` on a `Section`: SwiftUI repeats it for every row.

These checks can't replace trying it with VoiceOver on a real phone, or an audit by someone who relies on it.

## Tests
`CalgaryTransitUITests` runs Apple's accessibility audit on each screen. It needs the backend running (`python dev.py calgary`). It attaches a screenshot of each screen; look through the ones at the largest text size, since cut-off text isn't failed automatically.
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

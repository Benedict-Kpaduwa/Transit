#!/usr/bin/env bash
# Start an image the way production does and check that it really works.
#
# Usage: smoke-test.sh <image> [cities]
set -euo pipefail

IMAGE="${1:?usage: smoke-test.sh <image> [cities]}"
read -ra CITIES <<<"${2:-calgary}"
SITE=http://localhost:18080
NAME="smoke-$$"
VOLUME="$NAME-data"

cleanup() {
  status=$?
  [ "$status" -eq 0 ] || docker logs --tail 80 "$NAME" || true
  docker rm -f "$NAME" >/dev/null 2>&1 || true
  docker volume rm "$VOLUME" >/dev/null 2>&1 || true
}
trap cleanup EXIT

docker run -d --name "$NAME" -p 18080:8080 -v "$VOLUME:/data" \
  -e CITIES="${CITIES[*]}" "$IMAGE" >/dev/null

# The first start downloads each city's schedule, one after another.
for city in "${CITIES[@]}"; do
  for _ in $(seq 60); do
    health=$(curl -fsS --max-time 5 "$SITE/api/$city/health" 2>/dev/null || true)
    [[ "$health" == *'"status":"healthy"'* ]] && break
    sleep 5
  done
  [[ "$health" == *'"status":"healthy"'* && "$health" == *"\"city\":\"$city\""* ]] ||
    { echo "$city never became healthy: $health"; exit 1; }
  echo "ok  $city is up"
done

expect() { # path, content type
  got=$(curl -fsS --max-time 20 -o /dev/null -w '%{content_type}' "$SITE$1") || { echo "$1 failed"; exit 1; }
  [[ "$got" == "$2"* ]] || { echo "$1 is $got, not $2"; exit 1; }
  echo "ok  $1"
}
expect / text/html
expect /sw.js application/javascript
expect /manifest.webmanifest application/manifest+json
expect /.well-known/assetlinks.json application/json # lets the Android app run full screen
expect /api/cities application/json
expect /api/push/key application/json
expect /api/health application/json # apps from before there were other cities
# Answering isn't enough: an empty schedule answers perfectly well.
for city in "${CITIES[@]}"; do
  expect "/api/$city/vehicles/buses" application/json
  for path in lrt/stations lrt/tracks stops; do
    size=$(curl -fsS --max-time 20 "$SITE/api/$city/$path" | wc -c)
    [ "$size" -gt 2000 ] || { echo "$city/$path is empty ($size bytes)"; exit 1; }
    echo "ok  $city/$path has data"
  done
done
docker exec "$NAME" sh -c "find /data -name 'history*.sqlite3' -size +0 | grep -q ." || { echo "The data volume isn't writable"; exit 1; }
echo "ok  history is kept on the volume"

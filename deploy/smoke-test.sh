#!/usr/bin/env bash
# Start an image the way production does and check that it really works.
#
# Usage: smoke-test.sh <image>
set -euo pipefail

IMAGE="${1:?usage: smoke-test.sh <image>}"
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

docker run -d --name "$NAME" -p 18080:8080 -v "$VOLUME:/data" "$IMAGE" >/dev/null

# The first start downloads the city's schedule.
for _ in $(seq 60); do
  health=$(curl -fsS --max-time 5 "$SITE/api/health" 2>/dev/null || true)
  [[ "$health" == *'"status":"healthy"'* ]] && break
  sleep 5
done
[[ "$health" == *'"status":"healthy"'* ]] || { echo "Never became healthy: $health"; exit 1; }

expect() { # path, content type
  got=$(curl -fsS --max-time 20 -o /dev/null -w '%{content_type}' "$SITE$1") || { echo "$1 failed"; exit 1; }
  [[ "$got" == "$2"* ]] || { echo "$1 is $got, not $2"; exit 1; }
  echo "ok  $1"
}
expect / text/html
expect /sw.js application/javascript
expect /manifest.webmanifest application/manifest+json
expect /api/lrt/stations application/json
expect /api/vehicles/buses application/json
# Answering isn't enough: an empty schedule answers perfectly well.
for path in /api/timetable?stop_id=8566 /api/lrt/tracks; do
  size=$(curl -fsS --max-time 20 "$SITE$path" | wc -c)
  [ "$size" -gt 2000 ] || { echo "$path is empty ($size bytes)"; exit 1; }
  echo "ok  $path has data"
done
docker exec "$NAME" test -s /data/history.sqlite3 || { echo "The data volume isn't writable"; exit 1; }
echo "ok  history is kept on the volume"

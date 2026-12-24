"""
Run the API for several cities at once, for development.

    python dev.py                    every city
    python dev.py calgary toronto    just these

Each gets its own port, from 8000 up in the order of cities.json. The web
app's dev server passes /api/<city>/ on to them.
"""

import json
import os
import subprocess
import sys
from pathlib import Path

HERE = Path(__file__).resolve().parent
CITIES = [c["id"] for c in json.loads((HERE.parent / "cities.json").read_text("utf-8"))]

wanted = sys.argv[1:] or CITIES
if unknown := set(wanted) - set(CITIES):
    sys.exit(f"Unknown city: {', '.join(sorted(unknown))}. Choose from {', '.join(CITIES)}.")

running = [
    subprocess.Popen(
        [sys.executable, "-u", "main.py"], cwd=HERE,
        env={**os.environ, "CITY": city, "PORT": str(8000 + CITIES.index(city))},
    )
    for city in wanted
]
try:
    for process in running:
        process.wait()
except KeyboardInterrupt:
    pass
finally:
    for process in running:
        process.terminate()

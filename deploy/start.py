"""
Starts the container: one API process per city, behind one nginx.

CITIES names the cities to run ("calgary toronto", or "all"); just Calgary if
it isn't set. Each takes 0.25 to 0.6 GB of memory: see DEPLOY.md.

    /api/toronto/...   goes to Toronto's process
    /api/...           goes to the first city's, for apps from before there were others
    /api/cities        lists what is running
"""

import json
import os
import re
import sys
from pathlib import Path

RUN = Path("/run/transit")
INDEX = Path("/var/www/html/index.html")

PROXY = """
location {path} {{
    client_max_body_size 16k;
    proxy_pass http://127.0.0.1:{port}/;
    proxy_set_header Host $host;
    proxy_set_header X-Real-IP $remote_addr;
    proxy_set_header X-Forwarded-For $proxy_add_x_forwarded_for;
    proxy_set_header X-Forwarded-Proto $scheme;
    proxy_read_timeout 120s;
    proxy_connect_timeout 10s;
}}
"""

LIST = """
location = /api/cities {{
    default_type application/json;
    add_header Cache-Control "no-cache";
    return 200 '{cities}';
}}
"""

PROGRAM = """
[program:{city}]
; --proxy-headers: trust X-Forwarded-* from the local nginx in front
command=uvicorn main:app --host 127.0.0.1 --port {port} --proxy-headers --forwarded-allow-ips=127.0.0.1
environment=CITY="{city}"
directory=/app
autostart=true
autorestart=true
stdout_logfile=/dev/stdout
stdout_logfile_maxbytes=0
stderr_logfile=/dev/stderr
stderr_logfile_maxbytes=0
"""


def chosen(known: list, wanted: str) -> list:
    """The cities to run, in the order of cities.json."""
    names = set(re.split(r"[\s,]+", wanted.strip().lower())) - {""} or {known[0]}
    if names == {"all"}:
        return known
    if unknown := names - set(known):
        sys.exit(f"CITIES: no such city: {', '.join(sorted(unknown))}. Known: {', '.join(known)}")
    return [city for city in known if city in names]


def nginx_config(ports: dict) -> str:
    first = next(iter(ports.values()))
    routes = [PROXY.format(path=f"/api/{city}/", port=port) for city, port in ports.items()]
    return "".join(
        [LIST.format(cities=json.dumps(list(ports))), *routes, PROXY.format(path="/api/", port=first)]
    )


def programs(ports: dict) -> str:
    return "".join(PROGRAM.format(city=city, port=port) for city, port in ports.items())


def main() -> None:
    known = [c["id"] for c in json.loads(Path("/cities.json").read_text("utf-8"))]
    ports = {
        city: 8000 + known.index(city) for city in chosen(known, os.environ.get("CITIES", ""))
    }
    RUN.mkdir(exist_ok=True)
    (RUN / "nginx.conf").write_text(nginx_config(ports))
    (RUN / "supervisor.conf").write_text(programs(ports))
    # So the web app offers only these. Safe to repeat when restarted.
    page, found = re.subn(
        r'(<meta name="cities" content=")[^"]*', rf"\g<1>{' '.join(ports)}", INDEX.read_text("utf-8")
    )
    if not found:
        sys.exit("index.html has nowhere to name the cities")
    INDEX.write_text(page, "utf-8")
    print(f"Running {', '.join(ports)}", flush=True)
    os.execvp("supervisord", ["supervisord", "-c", "/etc/supervisor/conf.d/supervisord.conf"])


if __name__ == "__main__":
    main()

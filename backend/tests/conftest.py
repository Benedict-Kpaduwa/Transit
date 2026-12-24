"""A tiny schedule: one CTrain line, one looping bus, one connecting bus."""

import sys
from datetime import datetime
from pathlib import Path

import pytest

sys.path.insert(0, str(Path(__file__).resolve().parent.parent))

from services import gtfs_static  # noqa: E402

# A Monday.
NOON = datetime(2026, 12, 28, 12, 0, tzinfo=gtfs_static.CALGARY_TZ)

FILES = {
    "calendar.txt": """service_id,monday,tuesday,wednesday,thursday,friday,saturday,sunday,start_date,end_date
WK,1,1,1,1,1,0,0,20261201,20261231
""",
    "calendar_dates.txt": """service_id,date,exception_type
WK,20261225,2
""",
    "stops.txt": """stop_id,stop_code,stop_name,stop_lat,stop_lon
A,A,SB Alpha CTrain Station,51.00,-114.00
B,B,SB Beta CTrain Station (Free Fare Zone),51.02,-114.00
C,C,SB Gamma CTrain Station,51.04,-114.00
L1,L1,Loop Terminal,51.0401,-114.0010
L2,L2,Loop Far End,51.0400,-114.0300
""",
    "routes.txt": """route_id,route_short_name,route_long_name,route_type
201-1,201,Red Line,0
9-1,9,The Loop,3
303-1,MO,MAX Orange Somewhere,3
""",
    "trips.txt": """route_id,service_id,trip_id,trip_headsign,direction_id,shape_id
201-1,WK,T1,GAMMA STN,0,S1
201-1,WK,T2,GAMMA STN,0,S1
9-1,WK,B1,LOOP,0,S2
201-1,WK,N1,GAMMA STN,0,S1
""",
    "stop_times.txt": """trip_id,arrival_time,departure_time,stop_id,stop_sequence,shape_dist_traveled
T1,12:00:00,12:00:00,A,1,0
T1,12:10:00,12:10:00,B,2,2.224
T1,12:20:00,12:20:00,C,3,4.448
T2,12:30:00,12:30:00,A,1,0
T2,12:40:00,12:40:00,B,2,2.224
T2,12:50:00,12:50:00,C,3,4.448
B1,12:30:00,12:30:00,L1,1,0
B1,12:40:00,12:40:00,L2,2,2.03
B1,12:55:00,12:55:00,L1,3,4.06
N1,24:30:00,24:30:00,A,1,0
N1,24:50:00,24:50:00,C,2,4.448
""",
    "shapes.txt": """shape_id,shape_pt_lat,shape_pt_lon,shape_pt_sequence,shape_dist_traveled
S1,51.00,-114.00,1,0
S1,51.02,-114.00,2,2.224
S1,51.04,-114.00,3,4.448
S2,51.0401,-114.0010,1,0
S2,51.0400,-114.0300,2,2.03
S2,51.0401,-114.0010,3,4.06
""",
}


@pytest.fixture(scope="session")
def store(tmp_path_factory):
    folder = tmp_path_factory.mktemp("gtfs")
    for name, text in FILES.items():
        (folder / name).write_text(text)
    return gtfs_static.load_store(folder)


@pytest.fixture
def noon():
    return int(NOON.timestamp())

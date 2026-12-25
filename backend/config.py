from typing import Optional

from pydantic_settings import BaseSettings, SettingsConfigDict


class Settings(BaseSettings):
    """Settings from environment variables or backend/.env. All are optional."""

    # Which entry of cities.json this process serves.
    city: str = "calgary"
    port: int = 8000

    # Street directions, walking steps and address search.
    mapbox_access_token: Optional[str] = None
    # Realtime-aware trip planning; without it trips come from the schedule.
    transit_api_key: Optional[str] = None

    # Live feeds that need a free key. Without one, a city runs on its timetable.
    translink_api_key: Optional[str] = None  # Vancouver
    stm_api_key: Optional[str] = None  # Montréal
    octranspo_api_key: Optional[str] = None  # Ottawa

    # Told to the browsers' push services, so they know who is sending. They
    # require an address; put your own here if you run a copy.
    site_url: str = "https://transit.benedictk.dev"

    # Where schedules and recorded history are kept. A mounted volume in production.
    data_dir: str = "data"

    # "ignore": an .env may still hold keys that older versions used.
    model_config = SettingsConfigDict(env_file=".env", env_file_encoding="utf-8", extra="ignore")


settings = Settings()

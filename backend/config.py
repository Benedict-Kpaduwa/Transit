from typing import Optional

from pydantic_settings import BaseSettings, SettingsConfigDict


class Settings(BaseSettings):
    """Settings from environment variables or backend/.env. All are optional."""

    # Street directions, walking steps and address search.
    mapbox_access_token: Optional[str] = None
    # Realtime-aware trip planning; without it trips come from the schedule.
    transit_api_key: Optional[str] = None

    # Where recorded history is kept. A mounted volume in production.
    data_dir: str = "data"

    # "ignore": an .env may still hold keys that older versions used.
    model_config = SettingsConfigDict(env_file=".env", env_file_encoding="utf-8", extra="ignore")


settings = Settings()

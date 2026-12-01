"""Application settings, loaded from environment / .env (prefix OCR_)."""

from functools import lru_cache
from typing import Literal

from pydantic_settings import BaseSettings, SettingsConfigDict


class Settings(BaseSettings):
    model_config = SettingsConfigDict(env_prefix="OCR_", env_file=".env", extra="ignore")

    model_tier: Literal["medium", "small", "tiny"] = "tiny"
    device: str = "cpu"
    # A Team Evaluation capture is ~600 KB; 8 MB leaves room for a lossless
    # 4K screenshot while keeping the decoded image small.
    max_upload_mb: int = 8
    # Reject images whose decoded size exceeds this many pixels: a 2 MB PNG can
    # decompress into hundreds of MB (or more) and take the process down.
    # 12 M px accepts a 3840x2160 capture and rejects anything larger, which is
    # what keeps the container inside its 1 GiB limit.
    max_image_pixels: int = 12_000_000
    # Shared secret required on /api/v1/*. Empty disables the check, which is
    # only acceptable while the Cloud Run service stays private (IAM) or bound
    # to localhost.
    api_key: str = ""
    warmup_on_startup: bool = False
    # Swagger UI / OpenAPI schema. Off for public deployments: they are not a
    # data leak, but they advertise the whole surface for free.
    enable_docs: bool = True
    # Deployment-specific player data. Lives in the environment / local .env,
    # never in the repository: OCR readings are snapped to this list.
    known_usernames: list[str] = []
    # Team name -> username, for columns where the game hides the gamertag
    # (e.g. an Xbox user seen from Steam shows "Multiplataforma" + team name).
    team_aliases: dict[str, str] = {}

    @property
    def detection_model_name(self) -> str:
        return f"PP-OCRv6_{self.model_tier}_det"

    @property
    def recognition_model_name(self) -> str:
        return f"PP-OCRv6_{self.model_tier}_rec"


@lru_cache
def get_settings() -> Settings:
    return Settings()

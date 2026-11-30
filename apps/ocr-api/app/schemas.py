"""API response models."""

from pydantic import BaseModel, Field


class OCRLine(BaseModel):
    text: str
    score: float = Field(description="Recognition confidence in [0, 1]")
    bbox: list[list[float]] = Field(
        description="Text region polygon, 4 points [[x, y], ...] in image pixels"
    )


class OCRResponse(BaseModel):
    filename: str
    model: str = Field(description="Detection + recognition models used")
    lines: list[OCRLine]
    full_text: str = Field(description="All recognized lines joined with newlines")
    elapsed_ms: float


class PlayerStats(BaseModel):
    offensive_positioning: int | None = None
    shooting: int | None = None
    dueling: int | None = None
    defensive_positioning: int | None = None
    passing: int | None = None
    dribbling: int | None = None


class PlayerResult(BaseModel):
    username: str | None = Field(description="In-game username (below the platform label)")
    platform: str | None = Field(default=None, description='Platform label, e.g. "Cross Network"; null when only an icon is shown')
    team_name: str | None = Field(default=None, description="Team name shown under the username, if any")
    total_points: int | None = None
    stats: PlayerStats = Field(default_factory=PlayerStats)


class ExtractResponse(BaseModel):
    ocr: OCRResponse
    players: list[PlayerResult] = Field(description="One entry per player column, left to right")


class HealthResponse(BaseModel):
    status: str
    engine_loaded: bool
    model_tier: str
    device: str

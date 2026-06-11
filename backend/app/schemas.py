from typing import Literal

from pydantic import BaseModel, Field, field_validator

from .config import MAX_TEXT_LENGTH


class TTSRequest(BaseModel):
    text: str = Field(min_length=1, max_length=MAX_TEXT_LENGTH)
    voice: str = "af_heart"
    speed: float = Field(default=1.0, ge=0.5, le=2.0)
    highlight_mode: Literal["word", "sentence"] = "word"
    source_segments: list[str] | None = None

    @field_validator("text")
    @classmethod
    def text_must_contain_content(cls, value: str) -> str:
        value = value.strip()
        if not value:
            raise ValueError("text must contain non-whitespace characters")
        return value


class AlignmentSegment(BaseModel):
    index: int
    text: str
    start: float
    end: float


class TTSResponse(BaseModel):
    session_id: str
    audio_url: str
    duration: float
    alignment_strategy: Literal["estimated", "native"]
    segments: list[AlignmentSegment]

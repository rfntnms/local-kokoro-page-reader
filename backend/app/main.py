from contextlib import asynccontextmanager
from uuid import uuid4

import httpx
from fastapi import FastAPI, HTTPException
from fastapi.middleware.cors import CORSMiddleware
from fastapi.staticfiles import StaticFiles

from .config import MEDIA_DIR, METADATA_DIR, PUBLIC_BASE_URL, ensure_data_directories
from .schemas import TTSRequest, TTSResponse
from .services.alignment_service import estimate_alignment, native_alignment
from .services.chunking_service import split_text
from .services.media_service import save_audio, save_metadata, wav_duration
from .services.tts_service import KokoroService


@asynccontextmanager
async def lifespan(_: FastAPI):
    ensure_data_directories()
    yield


ensure_data_directories()
app = FastAPI(title="Local Page Reader TTS", version="0.1.0", lifespan=lifespan)
app.add_middleware(
    CORSMiddleware,
    allow_origins=["*"],
    allow_credentials=False,
    allow_methods=["GET", "POST", "OPTIONS"],
    allow_headers=["*"],
)
app.mount("/media", StaticFiles(directory=MEDIA_DIR), name="media")
tts_service = KokoroService()


@app.get("/health")
async def health() -> dict:
    return {"status": "ok"}


@app.post("/api/tts", response_model=TTSResponse)
async def create_tts(request: TTSRequest) -> TTSResponse:
    session_id = uuid4().hex
    try:
        synthesis = await tts_service.synthesize(request.text, request.voice, request.speed)
    except httpx.HTTPStatusError as exc:
        detail = exc.response.text[:500] or exc.response.reason_phrase
        raise HTTPException(status_code=502, detail=f"Kokoro rejected the request: {detail}") from exc
    except httpx.RequestError as exc:
        raise HTTPException(status_code=503, detail=f"Kokoro is unavailable: {exc}") from exc

    audio_path = save_audio(MEDIA_DIR, session_id, synthesis.audio_bytes)
    try:
        duration = wav_duration(audio_path)
    except ValueError as exc:
        audio_path.unlink(missing_ok=True)
        raise HTTPException(status_code=502, detail=str(exc)) from exc

    source_segments = request.source_segments or split_text(request.text, request.highlight_mode)
    segments = native_alignment(source_segments, synthesis.timestamps or [])
    alignment_strategy = "native" if segments else "estimated"
    if not segments:
        segments = estimate_alignment(
            request.text,
            duration,
            request.highlight_mode,
            source_segments,
        )
    response = TTSResponse(
        session_id=session_id,
        audio_url=f"{PUBLIC_BASE_URL}/media/{session_id}.wav",
        duration=round(duration, 3),
        alignment_strategy=alignment_strategy,
        segments=segments,
    )
    save_metadata(METADATA_DIR, session_id, response.model_dump())
    return response

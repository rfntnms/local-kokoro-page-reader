import base64
from dataclasses import dataclass

import httpx

from ..config import KOKORO_API_KEY, KOKORO_BASE_URL, KOKORO_MODEL, REQUEST_TIMEOUT_SECONDS


@dataclass
class SynthesisResult:
    audio_bytes: bytes
    timestamps: list[dict] | None = None


class KokoroService:
    async def _captioned_speech(self, text: str, voice: str, speed: float) -> SynthesisResult:
        headers = {"Authorization": f"Bearer {KOKORO_API_KEY}"}
        payload = {
            "model": KOKORO_MODEL,
            "input": text,
            "voice": voice,
            "speed": speed,
            "response_format": "wav",
            "stream": False,
            "return_timestamps": True,
            "return_download_link": False,
        }
        async with httpx.AsyncClient(timeout=REQUEST_TIMEOUT_SECONDS) as client:
            response = await client.post(
                f"{KOKORO_BASE_URL}/dev/captioned_speech",
                json=payload,
                headers=headers,
            )
            response.raise_for_status()
            body = response.json()
            return SynthesisResult(
                audio_bytes=base64.b64decode(body["audio"]),
                timestamps=body.get("timestamps") or None,
            )

    async def _standard_speech(self, text: str, voice: str, speed: float) -> SynthesisResult:
        headers = {"Authorization": f"Bearer {KOKORO_API_KEY}"}
        payload = {
            "model": KOKORO_MODEL,
            "input": text,
            "voice": voice,
            "speed": speed,
            "response_format": "wav",
        }
        async with httpx.AsyncClient(timeout=REQUEST_TIMEOUT_SECONDS) as client:
            response = await client.post(
                f"{KOKORO_BASE_URL}/v1/audio/speech",
                json=payload,
                headers=headers,
            )
            response.raise_for_status()
            return SynthesisResult(audio_bytes=response.content)

    async def synthesize(self, text: str, voice: str, speed: float) -> SynthesisResult:
        try:
            return await self._captioned_speech(text, voice, speed)
        except (KeyError, ValueError, httpx.HTTPError):
            # Older Kokoro-FastAPI versions may not expose captioned speech.
            return await self._standard_speech(text, voice, speed)

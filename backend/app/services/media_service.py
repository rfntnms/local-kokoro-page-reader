import json
import struct
import wave
from pathlib import Path


def save_audio(media_dir: Path, session_id: str, audio_bytes: bytes) -> Path:
    path = media_dir / f"{session_id}.wav"
    path.write_bytes(audio_bytes)
    return path


def _streaming_wav_duration(path: Path) -> float | None:
    """Read WAVs whose RIFF/data lengths use the streaming 0xFFFFFFFF sentinel."""
    file_size = path.stat().st_size
    with path.open("rb") as audio_file:
        if audio_file.read(4) != b"RIFF":
            return None
        riff_size = struct.unpack("<I", audio_file.read(4))[0]
        if audio_file.read(4) != b"WAVE":
            return None

        byte_rate: int | None = None
        while audio_file.tell() + 8 <= file_size:
            chunk_id = audio_file.read(4)
            chunk_size = struct.unpack("<I", audio_file.read(4))[0]
            payload_start = audio_file.tell()

            if chunk_id == b"fmt ":
                fmt = audio_file.read(min(chunk_size, 16))
                if len(fmt) >= 12:
                    byte_rate = struct.unpack_from("<I", fmt, 8)[0]
            elif chunk_id == b"data":
                if not byte_rate:
                    return None
                available_bytes = max(0, file_size - payload_start)
                data_bytes = available_bytes if chunk_size == 0xFFFFFFFF else min(chunk_size, available_bytes)
                return data_bytes / byte_rate

            if chunk_size == 0xFFFFFFFF:
                break
            audio_file.seek(payload_start + chunk_size + (chunk_size % 2))

        if riff_size != 0xFFFFFFFF:
            return None
    return None


def wav_duration(path: Path) -> float:
    try:
        with wave.open(str(path), "rb") as wav_file:
            frame_rate = wav_file.getframerate()
            declared_duration = wav_file.getnframes() / frame_rate if frame_rate else 0.0

        streaming_duration = _streaming_wav_duration(path)
        if streaming_duration is not None:
            return streaming_duration
        return declared_duration
    except (OSError, struct.error, wave.Error, EOFError) as exc:
        raise ValueError("Kokoro returned audio that is not a readable WAV file") from exc


def save_metadata(metadata_dir: Path, session_id: str, payload: dict) -> Path:
    path = metadata_dir / f"{session_id}.json"
    path.write_text(json.dumps(payload, ensure_ascii=False, indent=2), encoding="utf-8")
    return path

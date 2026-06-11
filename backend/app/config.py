from pathlib import Path
import os


BASE_DIR = Path(__file__).resolve().parents[1]
DATA_DIR = Path(os.getenv("DATA_DIR", BASE_DIR / "data"))
MEDIA_DIR = DATA_DIR / "media"
METADATA_DIR = DATA_DIR / "metadata"
PUBLIC_BASE_URL = os.getenv("PUBLIC_BASE_URL", "http://localhost:8000").rstrip("/")
KOKORO_BASE_URL = os.getenv("KOKORO_BASE_URL", "http://kokoro:8880").rstrip("/")
KOKORO_API_KEY = os.getenv("KOKORO_API_KEY", "not-needed")
KOKORO_MODEL = os.getenv("KOKORO_MODEL", "kokoro")
REQUEST_TIMEOUT_SECONDS = float(os.getenv("REQUEST_TIMEOUT_SECONDS", "300"))
MAX_TEXT_LENGTH = int(os.getenv("MAX_TEXT_LENGTH", "100000"))


def ensure_data_directories() -> None:
    MEDIA_DIR.mkdir(parents=True, exist_ok=True)
    METADATA_DIR.mkdir(parents=True, exist_ok=True)

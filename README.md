# Local Kokoro Page Reader

A self-hosted text-to-speech reader that highlights the text **inside the active website** while local Kokoro audio plays. The project is a Chrome Manifest V3 extension plus a FastAPI adapter around Kokoro-FastAPI. It uses no paid TTS API.

## Architecture

```text
Active article DOM
  -> content script extracts and wraps readable text
  -> extension background sends ordered segments to FastAPI
  -> FastAPI requests WAV audio from Kokoro-FastAPI
  -> FastAPI stores WAV + estimated alignment metadata
  -> offscreen extension document plays audio
  -> background maps audio.currentTime to segment indexes
  -> content script highlights the matching spans in the page DOM
```

The offscreen audio document keeps playback alive when the extension popup closes. Clicking a wrapped word or sentence seeks playback to that segment.

## Run the backend

Requirements:

- An NVIDIA GPU with a current NVIDIA driver.
- Docker Desktop with WSL 2 GPU support on Windows, or Docker Engine with NVIDIA Container Toolkit on Linux.
- Docker Compose and enough disk space for the Kokoro GPU model image.

Confirm Docker can see the GPU before starting:

```powershell
docker run --rm --gpus all nvidia/cuda:12.6.3-base-ubuntu24.04 nvidia-smi
```

```powershell
docker compose up --build
```

The first start downloads `ghcr.io/remsky/kokoro-fastapi-gpu:latest` and can take several minutes. Compose reserves all available NVIDIA GPUs for Kokoro. When ready:

- Reader API: `http://localhost:8000`
- Health check: `http://localhost:8000/health`
- Kokoro API: `http://localhost:8880`
- Generated audio: `backend/data/media/`
- Alignment metadata: `backend/data/metadata/`

The default `latest` GPU image currently uses CUDA 12.6 and is appropriate for most NVIDIA GPUs. For an RTX 50-series GPU, use the CUDA 12.8 image:

```powershell
$env:KOKORO_GPU_IMAGE = "ghcr.io/remsky/kokoro-fastapi-gpu:latest-cu128"
docker compose up --build
```

Test the reader API:

```powershell
Invoke-RestMethod -Method Post -Uri http://localhost:8000/api/tts `
  -ContentType "application/json" `
  -Body '{"text":"Hello local reader.","voice":"af_heart","highlight_mode":"word"}'
```

## Load the extension in Chrome

1. Open `chrome://extensions`.
2. Enable **Developer mode**.
3. Click **Load unpacked**.
4. Select the `extension` directory in this repository.
5. Pin **Local Kokoro Page Reader** to the toolbar.

After changing extension files, click **Reload** on the extension card. Reload any already-open article tab as well so Chrome reinjects the content script.

## Use it

1. Start Docker Compose and wait for both services to become healthy.
2. Open an `http` or `https` article page.
3. Open the extension popup.
4. Choose **Main article** or **Selected text**, plus voice, speed from the `0.5x-2.0x` slider, word or sentence highlighting, and an optional highlight sync offset.
5. For selected text, highlight the desired passage on the webpage before opening the extension.
6. Click **Read main article** or **Read selected text**.
7. Use **Play/Pause** or **Stop**. Click highlighted page text to seek.

Stopping removes the reader spans and normalizes the affected article DOM. The extension never replaces the article with a separate reader page.

## API

`POST /api/tts`

```json
{
  "text": "Hello world",
  "voice": "af_heart",
  "speed": 1.0,
  "highlight_mode": "word"
}
```

The extension also sends an optional `source_segments` array. Those strings are the exact units wrapped in the DOM, allowing the backend response indexes to map back without fuzzy matching.

```json
{
  "session_id": "...",
  "audio_url": "http://localhost:8000/media/session-id.wav",
  "duration": 1.23,
  "alignment_strategy": "estimated",
  "segments": [
    {"index": 0, "text": "Hello", "start": 0.0, "end": 0.55},
    {"index": 1, "text": "world", "start": 0.55, "end": 1.23}
  ]
}
```

## Extraction and highlighting

The content script selects the largest visible `article`, `main`, or `[role=main]` element, falling back to `document.body`. It skips navigation, headers, footers, sidebars, controls, ads, hidden nodes, scripts, and media elements.

Each readable text node is split into words or sentences. The original whitespace remains as text nodes and only the spoken units are wrapped in spans with `data-reader-index`. Current text is yellow, completed text gets a soft green wash, and upcoming text is unchanged. Auto-scroll only runs when the active segment leaves the central viewport area.

Cleanup replaces every wrapper with its original text and calls `normalize()` to merge adjacent text nodes. Event listeners are removed first.

## Timestamp alignment

The backend first requests Kokoro-FastAPI's `/dev/captioned_speech` response and maps its native word timestamps back to the exact DOM segments. Word mode merges separate punctuation tokens such as `Hello` + `,` into the page's `Hello,` span; sentence mode aggregates all native tokens in that sentence. Successful requests return `alignment_strategy="native"` and the popup's default **Auto (native timing)** needs no manual offset.

If native timestamps are unavailable or cannot be reconciled with the page tokens, the backend returns `alignment_strategy="estimated"`. That fallback distributes measured WAV duration using estimated spoken syllables, word overhead, and punctuation pauses. The popup can still shift highlighting earlier or later for unusual pages or voices.

To add true timing later:

1. Add a Kokoro caption/timestamp provider beside `KokoroService`.
2. Return timestamped words from that provider.
3. Replace `estimate_alignment()` with a native alignment implementation that emits the same `index`, `text`, `start`, and `end` shape.
4. Set `alignment_strategy="native"`.
5. Keep indexes aligned to `source_segments`; if the provider tokenization differs, add a tokenizer reconciliation layer in the backend rather than fuzzy matching in the page.

The extension playback and DOM code do not need to change as long as the response schema remains stable.

## Known limitations

- Chrome/Chromium is the supported MVP target because MV3 offscreen audio is Chrome-specific. Firefox needs a background-page audio adapter or another persistent playback mechanism.
- Estimated timestamps drift on pauses, punctuation, and unusual pronunciation.
- Very long pages are sent as one request; production use should synthesize chunks and concatenate timing offsets.
- Pages with virtualized content, closed shadow roots, cross-origin frames, canvas text, or aggressive DOM rerendering may not be fully readable.
- Content Security Policy does not block the extension fetch, but enterprise browser policies may block localhost access.
- The first GPU synthesis can still be slower while CUDA and the model warm up.
- Docker startup fails if the NVIDIA runtime cannot expose a compatible GPU to the container.

## Development without Compose

Point `KOKORO_BASE_URL` at any OpenAI-compatible Kokoro-FastAPI instance, then run the backend with Python 3.11+:

```powershell
cd backend
python -m venv .venv
.venv\Scripts\Activate.ps1
pip install -r requirements.txt
$env:KOKORO_BASE_URL = "http://localhost:8880"
uvicorn app.main:app --reload --port 8000
```

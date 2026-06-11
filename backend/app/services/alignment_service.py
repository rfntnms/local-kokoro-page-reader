import re

from .chunking_service import split_text


LETTER_PATTERN = re.compile(r"[A-Za-z]+")
VOWEL_GROUP_PATTERN = re.compile(r"[aeiouy]+", re.IGNORECASE)


def _english_syllable_count(word: str) -> int:
    normalized = word.lower().strip()
    if len(normalized) <= 3:
        return 1

    groups = len(VOWEL_GROUP_PATTERN.findall(normalized))
    if normalized.endswith("e") and not normalized.endswith(("le", "ye")) and groups > 1:
        groups -= 1
    return max(1, groups)


def _speech_weight(part: str, mode: str) -> float:
    words = LETTER_PATTERN.findall(part)
    if words:
        syllables = sum(_english_syllable_count(word) for word in words)
        letters = sum(len(word) for word in words)
        weight = 0.28 * len(words) + 0.62 * syllables + 0.018 * letters
    else:
        weight = max(0.45, sum(character.isalnum() for character in part) * 0.12)

    # Keep punctuation pauses attached to the segment that precedes the pause.
    if re.search(r"[.!?][\"'\u2019\u201d)]*$", part):
        weight += 0.9
    elif re.search(r"[;:][\"'\u2019\u201d)]*$", part):
        weight += 0.55
    elif re.search(r",[\"'\u2019\u201d)]*$", part):
        weight += 0.35
    elif re.search(r"[-\u2013\u2014][\"'\u2019\u201d)]*$", part):
        weight += 0.3

    if mode == "sentence":
        weight += 0.15 * max(0, len(words) - 1)
    return max(0.35, weight)


def _match_text(value: str) -> str:
    punctuation_map = {
        "\u2018": "'",
        "\u2019": "'",
        "\u201c": '"',
        "\u201d": '"',
        "\u2013": "-",
        "\u2014": "-",
    }
    kept_punctuation = set(".,!?;:'\"-()")
    normalized = []
    for character in value:
        character = punctuation_map.get(character, character)
        if character.isalnum() or character in kept_punctuation:
            normalized.append(character.casefold())
    return "".join(normalized)


def native_alignment(source_segments: list[str], timestamps: list[dict]) -> list[dict] | None:
    """Map Kokoro timestamp tokens back to the exact DOM segment ordering."""
    if not source_segments or not timestamps:
        return None

    timestamp_index = 0
    segments: list[dict] = []
    for index, source in enumerate(source_segments):
        target = _match_text(source)
        accumulated = ""
        consumed: list[dict] = []

        while timestamp_index < len(timestamps):
            timestamp = timestamps[timestamp_index]
            consumed.append(timestamp)
            timestamp_index += 1
            accumulated += _match_text(str(timestamp.get("word", "")))

            if accumulated == target:
                break
            if target and not target.startswith(accumulated):
                return None

        if accumulated != target or not consumed:
            return None
        segments.append(
            {
                "index": index,
                "text": source,
                "start": round(float(consumed[0]["start_time"]), 3),
                "end": round(float(consumed[-1]["end_time"]), 3),
            }
        )

    # Remaining punctuation can safely extend the final visible segment.
    if timestamp_index < len(timestamps) and segments:
        trailing = timestamps[timestamp_index:]
        if all(not _match_text(str(item.get("word", ""))) for item in trailing):
            segments[-1]["end"] = round(float(trailing[-1]["end_time"]), 3)
        else:
            return None
    return segments


def estimate_alignment(
    text: str,
    duration: float,
    mode: str,
    source_segments: list[str] | None = None,
) -> list[dict]:
    # Kokoro's OpenAI-compatible endpoint does not expose word timestamps.
    # Keep this strategy isolated so native timestamps can replace it later.
    parts = [part.strip() for part in (source_segments or split_text(text, mode)) if part.strip()]
    if not parts:
        return []

    weights = [_speech_weight(part, mode) for part in parts]
    total_weight = sum(weights)
    cursor = 0.0
    segments: list[dict] = []

    for index, (part, weight) in enumerate(zip(parts, weights)):
        end = duration if index == len(parts) - 1 else cursor + duration * weight / total_weight
        segments.append(
            {
                "index": index,
                "text": part,
                "start": round(cursor, 3),
                "end": round(end, 3),
            }
        )
        cursor = end

    return segments

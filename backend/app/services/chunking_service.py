import re


WORD_PATTERN = re.compile(r"\S+")
SENTENCE_PATTERN = re.compile(r"[^.!?]+(?:[.!?]+(?:['\"\u2019\u201d)]*)|$)", re.MULTILINE)


def normalize_space(text: str) -> str:
    return re.sub(r"\s+", " ", text).strip()


def split_text(text: str, mode: str) -> list[str]:
    normalized = normalize_space(text)
    if mode == "word":
        return WORD_PATTERN.findall(normalized)

    sentences = [normalize_space(match.group(0)) for match in SENTENCE_PATTERN.finditer(normalized)]
    return [sentence for sentence in sentences if sentence]

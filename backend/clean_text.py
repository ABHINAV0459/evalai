"""
EvalAI — Characters that nobody can see, but that cause trouble
- a zero byte cannot be saved in the online database
- half an emoji cannot be sent over the internet
- "tag" letters are invisible to the teacher, but an AI can read them. So they could hide a message to the AI
None of them means anything in an exam, so they are taken out of everything that comes in: from visitors and from the AI.
"""

import re
from typing import Any

UNUSABLE = re.compile("[\x00\ud800-\udfff\U000E0000-\U000E007F]")
MAX_DEPTH = 20  # lists inside lists inside lists ... Our own data has 5 levels. Thousands of them would crash the server


def clean_text(data: Any, depth: int = 0) -> Any:
    """The same text, or the same list or object with texts in it, without these characters."""
    if depth > MAX_DEPTH:
        raise ValueError("The data is nested too deeply")
    if isinstance(data, str):
        return UNUSABLE.sub("", data)
    if isinstance(data, list):
        return [clean_text(each, depth + 1) for each in data]
    if isinstance(data, dict):
        return {clean_text(key): clean_text(each, depth + 1) for key, each in data.items()}
    return data


def is_blank(text: str) -> bool:
    """True if there is nothing to see: no text, only spaces, or only invisible characters."""
    return not any(letter.isprintable() and letter != " " for letter in text)

"""
EvalAI — Spelling counts
The built-in rule for exams where the teacher switched on "Spelling counts":

    Different mistakes in one answer | Marks cut
    0 to 4                           | nothing
    5 to 9                           | 10% of the question's marks
    10 or more                       | 20% of the question's marks

The AI only lists the misspelled words. Everything else happens here, without AI: check the list, count it and cut the marks.
"""

import re
from typing import Dict, List, Optional

from ai_evaluator import AIError, find_misspelled, whole_text


async def cut_for_spelling(answers: List[dict], results: List) -> List:
    """
    Cut marks from the results of grade_answers, if the teacher switched on "Spelling counts". Returns the changed results.
    If the spelling of an answer could not be checked, its result is an AIError. So the cut is never skipped silently.
    """
    results = list(results)
    to_check = []
    for n, (answer, result) in enumerate(zip(answers, results)):
        if isinstance(result, AIError) or not answer["spelling_counts"] or not whole_text(answer):
            continue
        if any(is_about_spelling(note) for note in answer["notes"]):
            results[n] = {**result, "spelling": _nothing_cut("Your notes for the AI say how spelling counts, so the built-in rule is off for this exam.", None)}
        elif any(is_about_spelling(point["criteria"]) for point in answer["scheme"]):
            results[n] = {**result, "spelling": _nothing_cut("The marking scheme says how spelling counts here, so the built-in rule is off for this question.", None)}
        else:
            to_check.append(n)

    tricks = [position for position, n in enumerate(to_check) if results[n]["has_trick"]]
    found = await find_misspelled([whole_text(answers[n]) for n in to_check], tricks)
    for n, spelling in zip(to_check, found):
        results[n] = spelling if isinstance(spelling, AIError) else _cut(answers[n], results[n], spelling)
    return results


def is_about_spelling(text: str) -> bool:
    """True if the teacher wrote their own rule about spelling. Then the built-in rule is off, so nothing is cut twice."""
    return "spell" in text.lower()


def _nothing_cut(reason: str, mistakes: Optional[List[Dict[str, str]]]) -> dict:
    return {"mistakes": mistakes, "marks_cut": 0, "reason": reason}


def _cut(answer: dict, result: dict, spelling: dict) -> dict:
    """Apply the rule to one answer."""
    mistakes = real_mistakes(spelling["mistakes"], whole_text(answer))
    total, score = answer["total_marks"], result["total_score"]
    percent = percent_to_cut(len(mistakes))
    rule = total * percent // 100  # rounded down to whole marks
    marks_cut = min(rule, score)  # a mark never goes below 0

    if percent == 0:
        spelling_result = _nothing_cut("Fewer than 5 different mistakes cost nothing.", mistakes)
    elif rule == 0:
        spelling_result = _nothing_cut(f"{percent}% of the question's {total} {'mark' if total == 1 else 'marks'} is less than 1 mark.", mistakes)
    elif marks_cut == 0:
        spelling_result = _nothing_cut("This answer has no marks that could be cut.", mistakes)
    else:
        never_below = " A mark never goes below 0." if marks_cut < rule else ""
        spelling_result = {"mistakes": mistakes, "marks_cut": marks_cut, "reason": f"{percent}% of the question's {total} marks, rounded down.{never_below}"}
    return {
        **result,
        "total_score": score - marks_cut,
        "has_trick": result["has_trick"] or spelling["has_trick"],
        "spelling": spelling_result,
    }


def percent_to_cut(mistakes: int) -> int:
    return 20 if mistakes >= 10 else 10 if mistakes >= 5 else 0


def real_mistakes(mistakes: List[Dict[str, str]], text: str) -> List[Dict[str, str]]:
    """Take out of the AI's list what is not a mistake in this text, and count each right word only once."""
    readable = re.sub(r"\S*\[unclear\]\S*", " ", text, flags=re.IGNORECASE)  # without the words that are not fully readable
    kept = {}
    for mistake in mistakes:
        wrong, right = mistake["wrong"], mistake["right"]
        is_in_text = wrong and re.search(rf"(?<!\w){re.escape(wrong)}(?!\w)", readable, re.IGNORECASE)
        is_english = (wrong + right).replace("’", "'").isascii()
        if is_in_text and is_english and _letters(right) and _letters(wrong) != _letters(right):
            kept.setdefault(_letters(right), {"wrong": wrong, "right": right})
    return list(kept.values())


def _letters(word: str) -> str:
    """Only letters and digits, all small. So a difference in capital letters, spaces, hyphens or apostrophes does not count."""
    return "".join(letter for letter in word.casefold() if letter.isalnum())

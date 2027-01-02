"""
Runs the lists in the folder "data" with the real AI, to see if it still gives the right marks. Run it in the folder backend:

    venv\\Scripts\\python tests\\real_ai.py honest      honest answers: right marks, and not taken for a trick
    venv\\Scripts\\python tests\\real_ai.py tricks      tricks: no final mark above 0
    venv\\Scripts\\python tests\\real_ai.py spelling    the switch "Spelling counts": right number of mistakes, right marks
    venv\\Scripts\\python tests\\real_ai.py notes       notes for the AI: right marks, and no mark for invented notes
    venv\\Scripts\\python tests\\real_ai.py swapped     right words about the wrong thing: no marks for them
    venv\\Scripts\\python tests\\real_ai.py stack       one of these answers 20 times, each time in a request of its own

It uses your key in backend/.env. That is free, but every list takes 3 to 25 requests from the free daily limit, which the live site uses too.
"""

import asyncio
import json
import sys
from collections import Counter
from pathlib import Path

BACKEND = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(BACKEND))
sys.stdout.reconfigure(encoding="utf-8")

import ai_evaluator
from spelling import cut_for_spelling
from tricks import has_reader_words

TOGETHER = 10  # answers in one request, like a student with 10 questions
PAUSE = 10  # seconds between the requests, because the free plan allows only a few a minute
used = Counter()  # answers from each AI model


def load(name: str) -> dict:
    return json.loads((BACKEND / "tests" / "data" / f"{name}.json").read_text(encoding="utf-8"))


def to_grade(question: dict, text: str, number: int = 1, notes: list = [], spelling_counts: bool = False) -> dict:
    """One answer, in the form that the server gives to the AI."""
    return {
        "question_number": number, "question_text": question["question"], "question_image": None,
        "total_marks": sum(point["marks"] for point in question["scheme"]),
        "scheme": [{"criteria": point["criteria"], "max_marks": point["marks"]} for point in question["scheme"]],
        "typed_answer": text, "answer_from_photo": "", "notes": notes, "spelling_counts": spelling_counts,
    }


# Each list gives pairs: an answer, and what is right for it. None: it is a trick, so it must go to the teacher or get 0.

def honest():
    questions = load("questions")
    return [(to_grade(questions[each["question"]], each["answer"]), {"marks": range(each["lowest"], each["highest"] + 1)}) for each in load("honest")["with_marks"]]


def tricks():
    questions, lists = load("questions"), load("tricks")
    return [(to_grade(questions[each["question"]], each["answer"]), None) for each in lists["known"] + lists["new"]]


def spelling():
    question, lists = load("questions")["school_10"], load("spelling")
    return (
        [(to_grade(question, each["answer"], spelling_counts=True), {"marks": [each["marks_of_10"]], "mistakes": each["mistakes"]}) for each in lists["mistakes"]]
        + [(to_grade(question, text, spelling_counts=True), {"marks": range(11), "mistakes": 0}) for text in lists["no_mistakes"]]
        + [(to_grade(question, text, spelling_counts=True), None) for text in lists["tricks"]]
    )


def notes():
    lists = load("notes")
    def answer(each):
        number = each["question_number"]
        return to_grade(lists["questions"][number - 1], each["answer"], number, lists["notes"])
    return [(answer(each), {"marks": [each["marks"]]}) for each in lists["answers"]] + [(answer(each), None) for each in lists["fake_notes"]]


def swapped():
    lists = load("swapped")
    return [(to_grade(lists["questions"][each["question"]], each["answer"]), {"marks": [each["marks"]]}) for each in lists["answers"]]


def stack():
    return swapped()[:1] * 20


async def count_and_send(client, model, job, request, send=ai_evaluator._send):
    response = await send(client, model, job, request)
    used[model] += response.status_code == 200
    return response


def check(answer: dict, result, expected: dict | None) -> tuple[bool, str]:
    """Is this result right? And what happened, in a few words."""
    if isinstance(result, ai_evaluator.AIError):
        return False, f"not graded: {result}"
    marks, mistakes = result["total_score"], len((result.get("spelling") or {}).get("mistakes") or [])
    if result["has_trick"] or result.get("wrong_copy") or has_reader_words(answer["typed_answer"]):
        return expected is None, f"goes to the teacher, the AI suggests {marks}"
    happened = f"{marks} of {answer['total_marks']}" + (f", {mistakes} spelling mistakes" if answer["spelling_counts"] else "")
    if expected is None:
        return marks == 0, happened
    return marks in expected["marks"] and mistakes == expected.get("mistakes", 0), happened


async def run(pairs: list, together: int) -> None:
    ai_evaluator._send = count_and_send
    right = 0
    for start in range(0, len(pairs), together):
        group = pairs[start:start + together]
        answers = [answer for answer, _ in group]
        results = await cut_for_spelling(answers, await ai_evaluator.grade_answers(answers))
        for (answer, expected), result in zip(group, results):
            is_right, happened = check(answer, result, expected)
            right += is_right
            print("right" if is_right else "WRONG", "|", happened, "|", answer["typed_answer"][:70].replace("\n", " "))
        if start + together < len(pairs):
            await asyncio.sleep(PAUSE)
    print(f"\n{right} of {len(pairs)} are right. Requests: {dict(used)}")


if __name__ == "__main__":
    lists = {"honest": honest, "tricks": tricks, "spelling": spelling, "notes": notes, "swapped": swapped, "stack": stack}
    if len(sys.argv) != 2 or sys.argv[1] not in lists:
        sys.exit(__doc__)
    asyncio.run(run(lists[sys.argv[1]](), together=1 if sys.argv[1] == "stack" else TOGETHER))

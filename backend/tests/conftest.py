"""
Shared parts of the tests. They need no AI key and no internet: a pretend AI answers, and the data goes into a temporary database.
"""

import base64
import contextlib
import json
import os
import shutil
import tempfile
from pathlib import Path
from typing import NamedTuple

# This must be set before the app is loaded.
FOLDER = Path(tempfile.mkdtemp())
os.environ["DATABASE_URL"] = f"sqlite:///{FOLDER / 'test.db'}"
os.environ["GEMINI_API_KEY"] = "not-a-real-key"

import httpx
import pytest
from fastapi.testclient import TestClient

import ai_evaluator
from database import engine
from main import app


def load(name: str) -> dict:
    """A list of test answers from the folder data."""
    return json.loads((Path(__file__).with_name("data") / name).read_text(encoding="utf-8"))


class Request(NamedTuple):
    """What the server sent to the AI."""
    kind: str  # "questions": write marking schemes, "photos": read photos, "answers": grade, "spelling": list misspelled words
    instructions: str
    answers: list


class PretendAI:
    """
    Stands in for Gemini. It gives full marks to every answer and never notices a trick.
    So the tests show what the server does by itself. With `change`, a test can change the reply for one answer.
    """

    def __init__(self):
        self.requests = []
        self.photo_text = "60 km/h"  # what it reads in every photo
        self.misspelled = {}  # the words it lists, as the student wrote them -> the right spelling
        self.change = lambda answer, reply: None
        self.status = lambda model: 200  # 503: this model is busy

    async def send(self, _client, model: str, job: str, request: dict) -> httpx.Response:
        parts = request["contents"][0]["parts"]
        photos = [part["inlineData"]["data"] for part in parts if "inlineData" in part]
        if photo("broken")["answer_image_b64"] in photos:
            return httpx.Response(400, json={"error": {"message": "Unable to process input image."}})
        if job == "countTokens":
            return httpx.Response(200, json={"totalTokens": 1})
        if self.status(model) != 200:
            return httpx.Response(self.status(model), json={"error": {}})

        [(kind, asked_for)] = request["generationConfig"]["responseSchema"]["properties"].items()
        answers = [json.loads(part["text"]) for part in parts if part.get("text", "").startswith("{")]
        self.requests.append(Request(kind, request["system_instruction"]["parts"][0]["text"], answers))
        replies = [self.reply(kind, n, each) for n, each in enumerate(answers or photos or parts, start=1)]
        # Like the real AI, it sends only what the server asked for.
        replies = [{field: reply[field] for field in asked_for["items"]["properties"]} for reply in replies]
        for answer, reply in zip(answers, replies):
            self.change(answer, reply)
        text = json.dumps({kind: replies})
        return httpx.Response(200, json={"candidates": [{"finishReason": "STOP", "content": {"parts": [{"text": text}]}}]})

    def reply(self, kind: str, number: int, sent) -> dict:
        if kind == "questions":
            return {"question_number": number, "points": [{"criteria": "Written by the AI", "marks": 5}]}
        if kind == "photos":
            return {"photo_number": number, "message": "none", "has_drawing": False, "text": self.photo_text}
        if kind == "spelling":
            mistakes = [{"wrong": wrong, "right": right} for wrong, right in self.misspelled.items()]
            return {"answer_id": sent["answer_id"], "message": "none", "mistakes": mistakes}
        points = [
            {"point_number": point["point_number"], "reasoning": "Correct.", "unclear": False, "marks_awarded": point["max_marks"]}
            for point in sent["marking_scheme"]
        ]
        sentences = [{"sentence": sent["typed_answer"] or sent["answer_from_photo"], "about": "the speed"}]
        return {"answer_id": sent["answer_id"], "message": "none", "sentences": sentences, "points": points, "changes": []}


def photo(name: str = "photo", typed: str = "") -> dict:
    """An answer with a pretend photo, and maybe some typed text too. The pretend AI does not look at the photo."""
    return {"answer_image_b64": base64.b64encode(name.encode()).decode(), "student_answer": typed}


class School:
    """Short ways to do what a teacher and a student do on the website."""

    def __init__(self, client: TestClient):
        self.client = client

    def create(self, questions: int = 1, points=(3, 2), **rules):
        """An exam that is open for students. points: the marks of each point of the marking scheme. Returns its address and the teacher's key."""
        scheme = [{"criteria_description": f"Point {n}", "marks_allocated": marks} for n, marks in enumerate(points, start=1)]
        question = {"question_text": "How fast is the car?", "total_marks": sum(points), "rubric_items": scheme}
        exam = self.client.post("/api/exam/create", json={"title": "Test", "questions": [question] * questions, **rules}).json()
        address, teacher = f"/api/exam/{exam['link_uuid']}", {"X-Teacher-Key": exam["teacher_key"]}
        self.client.post(f"{address}/publish", headers=teacher)
        return address, teacher

    def start(self, address: str) -> dict:
        """A student starts the exam."""
        return self.client.post(address.replace("/exam/", "/student/join/"), json={"student_name": "Asha"}).json()

    def hand_in(self, session: dict, answers: list):
        """A student hands in the exam. An answer is a text or a photo()."""
        return self.client.post("/api/student/submit", json={"session_token": session["session_token"], "answers": [
            {"question_id": question["id"], **(answer if isinstance(answer, dict) else {"student_answer": answer})}
            for question, answer in zip(session["questions"], answers)
        ]})

    def press_grade(self, address: str, teacher: dict) -> list:
        """The teacher presses "Grade". Returns the problems."""
        student = self.client.get(f"{address}/results", headers=teacher).json()[0]
        return self.client.post(f"/api/evaluate/batch/{student['session_id']}", headers=teacher).json()

    def results(self, address: str, teacher: dict) -> list:
        """The answers of the first student, as the teacher sees them."""
        return self.client.get(f"{address}/results", headers=teacher).json()[0]["submissions"]

    def grade(self, *answers, **exam) -> list:
        """All of it at once: one exam with a question for each answer, one student, and the results."""
        address, teacher = self.create(questions=len(answers), **exam)
        self.hand_in(self.start(address), list(answers))
        self.press_grade(address, teacher)
        return self.results(address, teacher)


@pytest.fixture(scope="session", autouse=True)
def delete_the_database_at_the_end():
    yield
    engine.dispose()
    shutil.rmtree(FOLDER)


@pytest.fixture
def ai(monkeypatch):
    pretend_ai = PretendAI()
    monkeypatch.setattr(ai_evaluator, "_send", pretend_ai.send)
    monkeypatch.setattr(httpx, "AsyncClient", lambda **_: contextlib.nullcontext())  # so no test can reach the internet
    return pretend_ai


@pytest.fixture
def client():
    return TestClient(app, client=("127.0.0.1", 50000))  # like your own laptop, where visitors have no limits


@pytest.fixture
def school(client, ai):
    return School(client)

"""
EvalAI — Demo
Every visitor gets their own private exam with made-up students. AI graded these answers earlier and the
results are stored in demo/demo.json, so the demo works even when the free AI limit is reached.
"""

import base64
import json
from datetime import datetime, timedelta
from pathlib import Path

from sqlalchemy.orm import Session

from models import Evaluation, Exam, Question, RubricItem, StudentSession, Submission

DEMO_FOLDER = Path(__file__).with_name("demo")
KEEP_DAYS = 7  # old demos are deleted, so they do not fill the free database


def create_demo(db: Session) -> Exam:
    """Make a new copy of the demo exam, and delete old copies."""
    for old in db.query(Exam).filter(Exam.is_demo, Exam.created_at < datetime.utcnow() - timedelta(days=KEEP_DAYS)).limit(20):
        db.delete(old)

    demo = json.loads((DEMO_FOLDER / "demo.json").read_text(encoding="utf-8"))
    exam = Exam(title=demo["title"], duration_minutes=demo["duration_minutes"], is_open=True, is_demo=True)
    exam.questions = [
        Question(
            question_text=question["question_text"],
            total_marks=question["total_marks"],
            rubric_items=[RubricItem(criteria_description=point["criteria"], marks_allocated=point["marks"]) for point in question["marking_scheme"]],
        )
        for question in demo["questions"]
    ]
    exam.sessions = [_student(student, exam) for student in demo["students"]]
    db.add(exam)
    db.commit()
    return exam


def _student(student: dict, exam: Exam) -> StudentSession:
    """One made-up student who took the exam an hour ago."""
    started_at = datetime.utcnow() - timedelta(hours=1)
    ends_at = started_at + timedelta(minutes=exam.duration_minutes)
    return StudentSession(
        student_name=student["name"],
        started_at=started_at,
        ends_at=ends_at,
        submitted_at=ends_at + timedelta(minutes=student["minutes_late"]),
        is_completed=True,
        submissions=[_graded_answer(answer, question) for answer, question in zip(student["answers"], exam.questions)],
    )


def _graded_answer(answer: dict, question: Question) -> Submission:
    photo = (DEMO_FOLDER / answer["photo"]).read_bytes() if answer["photo"] else None
    marks = sum(point["marks_awarded"] for point in answer["breakdown"])
    return Submission(
        question=question,
        student_answer=answer["typed"],
        answer_image_b64=base64.b64encode(photo).decode() if photo else None,
        ai_read_text=answer["ai_read_text"],
        review_reason=answer["review_reason"],
        evaluation=Evaluation(total_marks_awarded=marks, detailed_feedback={"total_score": marks, "breakdown": answer["breakdown"]}),
    )

"""
EvalAI — What teachers do before an exam
Create an exam, write or draft its marking schemes, and open it to students.
"""

import secrets
from typing import List

from fastapi import APIRouter, Depends, Header, HTTPException, Request, status
from sqlalchemy.orm import Session

from ai_evaluator import AIError, draft_schemes
from database import get_db
from demo import create_demo
from limits import limit_use
from models import Evaluation, Exam, Question, RubricItem, StudentSession, Submission
from schemas import (
    ExamCreate, ExamCreateResponse, ExamResponse, ExamStatusResponse, NotesUpdate, QuestionResponse, RubricItemCreate, SpellingUpdate
)

router = APIRouter(tags=["Exams (teacher)"])


def require_teacher(exam: Exam, key: str) -> None:
    """Stop anyone who does not have this exam's teacher key."""
    if not exam.teacher_key or not secrets.compare_digest(key.encode(), exam.teacher_key.encode()):
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="Only the teacher who created this exam can do this.",
        )


def teacher_exam(link_uuid: str, x_teacher_key: str = Header(""), db: Session = Depends(get_db)) -> Exam:
    """Find the exam, and make sure the person asking is its teacher."""
    exam = db.query(Exam).filter(Exam.link_uuid == link_uuid).first()
    if not exam:
        raise HTTPException(status_code=404, detail="Exam not found")
    require_teacher(exam, x_teacher_key)
    return exam


def check_scheme(points: List[RubricItemCreate], total_marks: int) -> None:
    """A marking scheme must add up to exactly the marks of its question."""
    marks = sum(point.marks_allocated for point in points)
    if marks != total_marks:
        raise HTTPException(
            status_code=400,
            detail=f"The marking scheme adds up to {marks} marks, but the question is worth {total_marks}.",
        )


def scheme_points(question: Question) -> List[dict]:
    """The marking scheme in the form the AI grader uses."""
    return [{"criteria": item.criteria_description, "max_marks": item.marks_allocated} for item in question.rubric_items]


def note_list(exam: Exam) -> List[str]:
    """The teacher's notes for the AI. Every line is one note, and empty lines do not count."""
    return [line.strip() for line in exam.notes.splitlines() if line.strip()]


def is_graded(db: Session, question: Question) -> bool:
    """True once any student's answer to this question has been graded."""
    return db.query(Evaluation).join(Submission).filter(Submission.question_id == question.id).first() is not None


def has_started(db: Session, exam: Exam) -> bool:
    """True once any student has started this exam."""
    return db.query(StudentSession).filter(StudentSession.exam_id == exam.id).first() is not None


def has_grades(db: Session, exam: Exam) -> bool:
    """True once any answer in this exam has been graded."""
    return db.query(Evaluation).join(Submission).join(Question).filter(Question.exam_id == exam.id).first() is not None


def question_response(db: Session, question: Question) -> QuestionResponse:
    """A question as the teacher sees it."""
    return QuestionResponse(
        id=question.id,
        question_text=question.question_text,
        question_image_b64=question.question_image_b64,
        total_marks=question.total_marks,
        rubric_items=question.rubric_items,
        scheme_by_ai=question.scheme_by_ai,
        is_graded=is_graded(db, question),
    )


def exam_response(db: Session, exam: Exam) -> ExamResponse:
    """A whole exam as the teacher sees it."""
    return ExamResponse(
        id=exam.id,
        title=exam.title,
        duration_minutes=exam.duration_minutes,
        created_at=exam.created_at,
        link_uuid=exam.link_uuid,
        is_open=exam.is_open,
        is_demo=exam.is_demo,
        spelling_counts=exam.spelling_counts,
        spelling_locked=has_started(db, exam),
        notes=exam.notes,
        notes_locked=has_grades(db, exam),
        questions=[question_response(db, question) for question in exam.questions],
    )


@router.post("/demo", response_model=ExamCreateResponse, dependencies=[Depends(limit_use("demo"))])
def start_demo(db: Session = Depends(get_db)):
    """Give a visitor their own private demo exam, with made-up students that are already graded."""
    return create_demo(db)


@router.post("/exam/create", response_model=ExamCreateResponse, dependencies=[Depends(limit_use("exam"))])
def create_exam(exam_data: ExamCreate, db: Session = Depends(get_db)):
    """Create an exam. Questions may come without a marking scheme: AI can draft it next."""
    exam = Exam(
        title=exam_data.title,
        duration_minutes=exam_data.duration_minutes,
        spelling_counts=exam_data.spelling_counts,
        notes=exam_data.notes.strip(),
    )
    for question in exam_data.questions:
        if question.rubric_items:
            check_scheme(question.rubric_items, question.total_marks)
        exam.questions.append(Question(
            question_text=question.question_text,
            question_image_b64=question.question_image_b64,
            total_marks=question.total_marks,
            rubric_items=[RubricItem(**point.model_dump()) for point in question.rubric_items],
        ))
    db.add(exam)
    db.commit()

    return exam


@router.post("/exam/{link_uuid}/draft-schemes", response_model=ExamResponse)
async def draft_missing_schemes(request: Request, exam: Exam = Depends(teacher_exam), db: Session = Depends(get_db)):
    """AI writes one marking scheme for each question that has none. The teacher can edit it afterwards."""
    limit_use("ai")(request, db)  # only now, so a wrong key does not use up the teacher's share
    missing = [question for question in exam.questions if not question.rubric_items]
    if missing:
        questions = [
            {"question_text": q.question_text, "question_image": q.question_image_b64, "total_marks": q.total_marks}
            for q in missing
        ]
        db.commit()  # let go of the database while the AI works. Everything is read again afterwards.
        try:
            drafts = await draft_schemes(questions)
        except AIError as error:
            raise HTTPException(status_code=502, detail=str(error))

        for question, draft in zip(missing, drafts):
            if isinstance(draft, AIError) or question.rubric_items:
                continue  # the draft cannot be used, or the teacher wrote a scheme in the meantime
            question.rubric_items = [RubricItem(criteria_description=point["criteria"], marks_allocated=point["marks"]) for point in draft]
            question.scheme_by_ai = True
        db.commit()
        if all(isinstance(draft, AIError) for draft in drafts):
            raise HTTPException(status_code=502, detail=str(drafts[0]))
    return exam_response(db, exam)


@router.put("/question/{question_id}/scheme", response_model=QuestionResponse)
def update_scheme(question_id: int, points: List[RubricItemCreate], x_teacher_key: str = Header(""), db: Session = Depends(get_db)):
    """The teacher writes or changes a marking scheme. It is locked after the first answer is graded."""
    question = db.query(Question).filter(Question.id == question_id).first()
    if not question:
        raise HTTPException(status_code=404, detail="Question not found")
    require_teacher(question.exam, x_teacher_key)
    if is_graded(db, question):
        raise HTTPException(status_code=409, detail="Answers are already graded with this marking scheme, so it cannot be changed.")

    check_scheme(points, question.total_marks)
    question.rubric_items = [RubricItem(**point.model_dump()) for point in points]
    question.scheme_by_ai = False
    db.commit()
    return question_response(db, question)


@router.put("/exam/{link_uuid}/spelling", response_model=ExamResponse)
def change_spelling(change: SpellingUpdate, exam: Exam = Depends(teacher_exam), db: Session = Depends(get_db)):
    """The teacher turns "Spelling counts" on or off. It is locked after the first student has started."""
    if has_started(db, exam):
        raise HTTPException(status_code=409, detail="A student has already started, so this cannot be changed.")
    exam.spelling_counts = change.spelling_counts
    db.commit()
    return exam_response(db, exam)


@router.put("/exam/{link_uuid}/notes", response_model=ExamResponse)
def change_notes(change: NotesUpdate, exam: Exam = Depends(teacher_exam), db: Session = Depends(get_db)):
    """The teacher writes or changes the notes for the AI. They are locked after the first answer is graded."""
    if has_grades(db, exam):
        raise HTTPException(status_code=409, detail="Answers in this exam are already graded, so the notes cannot be changed.")
    exam.notes = change.notes.strip()
    db.commit()
    return exam_response(db, exam)


@router.post("/exam/{link_uuid}/publish", response_model=ExamStatusResponse)
def publish_exam(exam: Exam = Depends(teacher_exam), db: Session = Depends(get_db)):
    """Open the exam. The student link works until the teacher closes it."""
    if any(not question.rubric_items for question in exam.questions):
        raise HTTPException(status_code=400, detail="Every question needs a marking scheme before students can join.")
    exam.is_open = True
    db.commit()
    return exam


@router.post("/exam/{link_uuid}/close", response_model=ExamStatusResponse)
def close_exam(exam: Exam = Depends(teacher_exam), db: Session = Depends(get_db)):
    """Stop new students from joining. Students who already joined can still finish."""
    exam.is_open = False
    db.commit()
    return exam


@router.get("/exam/{link_uuid}", response_model=ExamResponse)
def get_exam(exam: Exam = Depends(teacher_exam), db: Session = Depends(get_db)):
    """Full exam details for the teacher, with the marking schemes."""
    return exam_response(db, exam)

"""
EvalAI — What students do
Join an exam, take it with a timer, and hand it in once. Students never receive a marking scheme.
"""

import math
from datetime import datetime, timedelta
from uuid import uuid4

from fastapi import APIRouter, Depends, HTTPException, status
from sqlalchemy.orm import Session

from database import get_db
from limits import limit_use
from models import Exam, StudentSession, Submission
from schemas import AnswerCreate, ExamInfo, SessionResponse, StudentJoinRequest, SubmitExamRequest, SubmitResponse

router = APIRouter(tags=["Taking an exam (student)"])

# Sending answers takes a moment, so an exam counts as late only after this extra time.
EXTRA_TIME = timedelta(seconds=30)

MAX_DEMO_STUDENTS = 10  # in one demo exam, with the 3 made-up ones


def minutes_late(session: StudentSession) -> int:
    """How late the exam was handed in. 0 means on time, or not handed in yet."""
    if not session.submitted_at or session.submitted_at <= session.ends_at + EXTRA_TIME:
        return 0
    return math.ceil((session.submitted_at - session.ends_at).total_seconds() / 60)


def session_response(session: StudentSession) -> SessionResponse:
    """What a student's page needs to show the exam. StudentQuestion leaves out the marking scheme."""
    return SessionResponse(
        session_token=session.session_token,
        student_name=session.student_name,
        exam_title=session.exam.title,
        spelling_counts=session.exam.spelling_counts,
        # The time left, not the end time: the clock on a student's phone can be wrong.
        seconds_left=int((session.ends_at - datetime.utcnow()).total_seconds()),
        is_completed=session.is_completed,
        minutes_late=minutes_late(session),
        questions=[] if session.is_completed else session.exam.questions,  # after handing in, nobody needs them any more
    )


@router.get("/student/exam/{link_uuid}", response_model=ExamInfo)
def get_exam_info(link_uuid: str, db: Session = Depends(get_db)):
    """What a student sees before starting: title, time limit and number of questions."""
    exam = db.query(Exam).filter(Exam.link_uuid == link_uuid).first()
    if not exam:
        raise HTTPException(status_code=404, detail="There is no exam at this link. Ask your teacher for the right one.")
    return ExamInfo(
        title=exam.title,
        duration_minutes=exam.duration_minutes,
        question_count=len(exam.questions),
        total_marks=sum(question.total_marks for question in exam.questions),
        is_open=exam.is_open,
        is_demo=exam.is_demo,
        spelling_counts=exam.spelling_counts,
    )


@router.post("/student/join/{link_uuid}", response_model=SessionResponse, dependencies=[Depends(limit_use("join"))])
def student_join(link_uuid: str, req: StudentJoinRequest, db: Session = Depends(get_db)):
    """A student starts the exam, and the timer starts with it. Only works while the exam is open."""
    exam = db.query(Exam).filter(Exam.link_uuid == link_uuid).first()
    if not exam:
        raise HTTPException(status_code=404, detail="Exam not found")
    if not exam.is_open:
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="This exam is not open right now. Ask your teacher to open it.",
        )
    if exam.is_demo and len(exam.sessions) >= MAX_DEMO_STUDENTS:
        raise HTTPException(status_code=403, detail="This demo exam is full. Start a new demo from the EvalAI home page.")

    now = datetime.utcnow()
    session = StudentSession(
        exam_id=exam.id,
        student_name=req.student_name,
        session_token=str(uuid4()),
        started_at=now,
        ends_at=now + timedelta(minutes=exam.duration_minutes),
    )
    db.add(session)
    db.commit()
    db.refresh(session)

    return session_response(session)


@router.post("/student/submit", response_model=SubmitResponse, dependencies=[Depends(limit_use("submit"))])
def student_submit(req: SubmitExamRequest, db: Session = Depends(get_db)):
    """
    Hand in the whole exam, with all the answers together.
    This works only once. After it, no answer can be added or changed.
    Answers that arrive after the time limit are kept too. The teacher sees that they are late.
    """
    session = (
        db.query(StudentSession)
        .filter(StudentSession.session_token == req.session_token)
        .first()
    )
    if not session:
        raise HTTPException(status_code=404, detail="Session not found")

    questions = session.exam.questions
    given = {answer.question_id: answer for answer in req.answers}
    if not given.keys() <= {question.id for question in questions}:
        raise HTTPException(status_code=400, detail="One of the answers is for a question that is not in this exam.")
    # A question the student skipped is saved as a blank answer, so the teacher still sees it.
    answers = [given.get(question.id) or AnswerCreate(question_id=question.id) for question in questions]

    # Mark the exam as handed in first. If two requests arrive together, only one of them gets through.
    handed_in = (
        db.query(StudentSession)
        .filter(StudentSession.id == session.id, StudentSession.is_completed.is_(False))
        .update({"is_completed": True, "submitted_at": datetime.utcnow()})
    )
    if not handed_in:
        db.refresh(session)
        saved = {(each.question_id, each.student_answer, each.answer_image_b64) for each in session.submissions}
        if saved != {(each.question_id, each.student_answer, each.answer_image_b64) for each in answers}:
            raise HTTPException(status_code=409, detail="This exam was already handed in with other answers. The answers in this tab were not added.")
        # The same answers came twice: from two tabs, or because the first reply got lost on the way. Nothing is missing.
        return SubmitResponse(minutes_late=minutes_late(session))

    for answer in answers:
        db.add(Submission(session_id=session.id, **answer.model_dump()))
    db.commit()

    return SubmitResponse(minutes_late=minutes_late(session))


@router.get("/student/session/{token}", response_model=SessionResponse)
def get_session(token: str, db: Session = Depends(get_db)):
    """Give a student their exam back after they refresh the page."""
    session = db.query(StudentSession).filter(StudentSession.session_token == token).first()
    if not session:
        raise HTTPException(status_code=404, detail="Session not found")
    return session_response(session)

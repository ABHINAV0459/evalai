"""
EvalAI — FastAPI Application
All API routes: what teachers and students can do, and the checks that keep them apart.
"""

import math
import secrets
from datetime import datetime, timedelta
from typing import List
from uuid import uuid4

from fastapi import FastAPI, Depends, Header, HTTPException, status
from fastapi.middleware.cors import CORSMiddleware
from sqlalchemy.orm import Session

from database import engine, get_db, upgrade_old_database, Base
from models import Exam, Question, RubricItem, StudentSession, Submission, Evaluation
from schemas import (
    ExamCreate,
    ExamCreateResponse,
    ExamInfo,
    ExamResponse,
    ExamStatusResponse,
    QuestionResponse,
    RubricItemCreate,
    StudentJoinRequest,
    SessionResponse,
    SubmitExamRequest,
    SubmitResponse,
    EvaluationResponse,
)
from ai_evaluator import AIError, draft_schemes, grade_answers

# ──────────────────────────────────────────────
# Initialize database tables
# ──────────────────────────────────────────────
Base.metadata.create_all(bind=engine)
upgrade_old_database()

# ──────────────────────────────────────────────
# FastAPI app
# ──────────────────────────────────────────────
app = FastAPI(
    title="EvalAI",
    description="Exams with written answers, graded by AI with the teacher's own marking scheme",
    version="1.0.0",
)

app.add_middleware(
    CORSMiddleware,
    allow_origins=["http://localhost:5173"],
    allow_credentials=True,
    allow_methods=["*"],
    allow_headers=["*"],
)


# ──────────────────────────────────────────────
# Health Check
# ──────────────────────────────────────────────

@app.get("/")
def root():
    return {"message": "EvalAI API is running", "version": "1.0.0"}


# ──────────────────────────────────────────────
# Teacher check
# ──────────────────────────────────────────────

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


# ──────────────────────────────────────────────
# Exam Management
# ──────────────────────────────────────────────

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


def is_graded(db: Session, question: Question) -> bool:
    """True once any student's answer to this question has been graded."""
    return db.query(Evaluation).join(Submission).filter(Submission.question_id == question.id).first() is not None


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
        questions=[question_response(db, question) for question in exam.questions],
    )


@app.post("/exam/create", response_model=ExamCreateResponse)
def create_exam(exam_data: ExamCreate, db: Session = Depends(get_db)):
    """Create an exam. Questions may come without a marking scheme: AI can draft it next."""
    exam = Exam(title=exam_data.title, duration_minutes=exam_data.duration_minutes)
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

    return ExamCreateResponse(
        id=exam.id,
        title=exam.title,
        link_uuid=exam.link_uuid,
        teacher_key=exam.teacher_key,
        message="Exam created successfully",
    )


@app.post("/exam/{link_uuid}/draft-schemes", response_model=ExamResponse)
async def draft_missing_schemes(exam: Exam = Depends(teacher_exam), db: Session = Depends(get_db)):
    """AI writes one marking scheme for each question that has none. The teacher can edit it afterwards."""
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


@app.put("/question/{question_id}/scheme", response_model=QuestionResponse)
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


@app.post("/exam/{link_uuid}/publish", response_model=ExamStatusResponse)
def publish_exam(exam: Exam = Depends(teacher_exam), db: Session = Depends(get_db)):
    """Open the exam. The student link works until the teacher closes it."""
    if any(not question.rubric_items for question in exam.questions):
        raise HTTPException(status_code=400, detail="Every question needs a marking scheme before students can join.")
    exam.is_open = True
    db.commit()
    return exam


@app.post("/exam/{link_uuid}/close", response_model=ExamStatusResponse)
def close_exam(exam: Exam = Depends(teacher_exam), db: Session = Depends(get_db)):
    """Stop new students from joining. Students who already joined can still finish."""
    exam.is_open = False
    db.commit()
    return exam


@app.get("/exam/{link_uuid}", response_model=ExamResponse)
def get_exam(exam: Exam = Depends(teacher_exam), db: Session = Depends(get_db)):
    """Full exam details for the teacher, with the marking schemes."""
    return exam_response(db, exam)


# ──────────────────────────────────────────────
# Taking an exam
# ──────────────────────────────────────────────

# Sending answers takes a moment, so an exam counts as late only after this extra time.
EXTRA_TIME = timedelta(seconds=30)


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
        # The time left, not the end time: the clock on a student's phone can be wrong.
        seconds_left=int((session.ends_at - datetime.utcnow()).total_seconds()),
        is_completed=session.is_completed,
        minutes_late=minutes_late(session),
        questions=session.exam.questions,
    )


@app.get("/student/exam/{link_uuid}", response_model=ExamInfo)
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
    )


@app.post("/student/join/{link_uuid}", response_model=SessionResponse)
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


@app.post("/student/submit", response_model=SubmitResponse)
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
    answers = {answer.question_id: answer for answer in req.answers}
    if not answers.keys() <= {question.id for question in questions}:
        raise HTTPException(status_code=400, detail="One of the answers is for a question that is not in this exam.")

    # Mark the exam as handed in first. If two requests arrive together, only one of them gets through.
    handed_in = (
        db.query(StudentSession)
        .filter(StudentSession.id == session.id, StudentSession.is_completed.is_(False))
        .update({"is_completed": True, "submitted_at": datetime.utcnow()})
    )
    if not handed_in:
        raise HTTPException(status_code=409, detail="You have already submitted this exam. Your answers cannot be changed.")

    # A question the student skipped is saved as a blank answer, so the teacher still sees it.
    for question in questions:
        answer = answers.get(question.id)
        db.add(Submission(
            session_id=session.id,
            question_id=question.id,
            student_answer=answer.student_answer if answer else "",
            answer_image_b64=answer.answer_image_b64 if answer else None,
        ))
    db.commit()

    return SubmitResponse(minutes_late=minutes_late(session))


@app.get("/student/session/{token}", response_model=SessionResponse)
def get_session(token: str, db: Session = Depends(get_db)):
    """Give a student their exam back after they refresh the page."""
    session = db.query(StudentSession).filter(StudentSession.session_token == token).first()
    if not session:
        raise HTTPException(status_code=404, detail="Session not found")
    return session_response(session)


# ──────────────────────────────────────────────
# AI Evaluation
# ──────────────────────────────────────────────

async def grade_submissions(db: Session, submissions: List[Submission]) -> dict:
    """
    Grade a few answers of one student with AI and save the marks.
    Returns the problems: submission id -> why that answer was not graded. An answer with a problem gets no marks.
    """
    answers = [
        {
            "question_text": submission.question.question_text,
            "question_image": submission.question.question_image_b64,
            "total_marks": submission.question.total_marks,
            "scheme": scheme_points(submission.question),
            "student_answer": submission.student_answer or "",
            "student_image": submission.answer_image_b64,
        }
        for submission in submissions
    ]
    if any(not answer["scheme"] for answer in answers):
        raise HTTPException(status_code=400, detail="A question has no marking scheme yet. Add one on the exam page first.")

    db.commit()  # let go of the database while the AI works. Everything is read again afterwards.
    results = await grade_answers(answers)

    problems = {}
    for submission, answer, result in zip(submissions, answers, results):
        if isinstance(result, AIError):
            problems[submission.id] = str(result)
        elif scheme_points(submission.question) != answer["scheme"]:
            problems[submission.id] = "The marking scheme was changed during grading. Please grade this answer again."
        elif not submission.evaluation:  # if it was graded twice at once, the first marks stay
            db.add(Evaluation(submission_id=submission.id, total_marks_awarded=result["total_score"], detailed_feedback=result))
            db.commit()
    return problems


@app.post("/evaluate/{submission_id}", response_model=EvaluationResponse)
async def evaluate_submission(submission_id: int, x_teacher_key: str = Header(""), db: Session = Depends(get_db)):
    """Grade one answer with AI. An answer that already has marks is not graded again."""
    submission = db.query(Submission).filter(Submission.id == submission_id).first()
    if not submission:
        raise HTTPException(status_code=404, detail="Submission not found")
    require_teacher(submission.session.exam, x_teacher_key)

    if not submission.evaluation:
        problems = await grade_submissions(db, [submission])
        if problems:
            raise HTTPException(status_code=502, detail=problems[submission_id])

    return EvaluationResponse(
        submission_id=submission_id,
        total_score=submission.evaluation.total_marks_awarded,
        breakdown=submission.evaluation.detailed_feedback["breakdown"],
    )


@app.post("/evaluate/batch/{session_id}")
async def evaluate_session_batch(session_id: int, x_teacher_key: str = Header(""), db: Session = Depends(get_db)):
    """Grade all of one student's ungraded answers. One failed answer does not stop the others."""
    session = db.query(StudentSession).filter(StudentSession.id == session_id).first()
    if not session:
        raise HTTPException(status_code=404, detail="Session not found")
    require_teacher(session.exam, x_teacher_key)
    if not session.is_completed:
        raise HTTPException(status_code=400, detail="Student has not submitted yet")

    ungraded = [submission for submission in session.submissions if not submission.evaluation]
    problems = await grade_submissions(db, ungraded)
    return {"failed": [{"submission_id": submission_id, "error": error} for submission_id, error in problems.items()]}


# ──────────────────────────────────────────────
# Exam Results Dashboard
# ──────────────────────────────────────────────

@app.get("/exam/{link_uuid}/results")
def get_exam_results(exam: Exam = Depends(teacher_exam), db: Session = Depends(get_db)):
    """Every student's answers and marks. Teacher only."""
    # 1. DIRECT QUERY: Fetch sessions manually instead of using exam.sessions
    sessions = db.query(StudentSession).filter(StudentSession.exam_id == exam.id).all()
    
    results = []
    for session in sessions:
        # 2. DIRECT QUERY: Fetch submissions manually 
        submissions = db.query(Submission).filter(Submission.session_id == session.id).all()
        
        submissions_list = []
        for sub in submissions:
            eval_data = None
            # 3. DIRECT QUERY: Fetch evaluation manually
            evaluation = db.query(Evaluation).filter(Evaluation.submission_id == sub.id).first()
            
            if evaluation:
                eval_data = {
                    "id": evaluation.id,
                    "total_marks_awarded": evaluation.total_marks_awarded,
                    "breakdown": evaluation.detailed_feedback.get("breakdown", [])
                }
            
            question = db.query(Question).filter(Question.id == sub.question_id).first()
            
            submissions_list.append({
                "id": sub.id,
                "question_id": sub.question_id,
                "question_text": question.question_text if question else "Unknown",
                "question_image_b64": question.question_image_b64 if question else None,
                "total_marks": question.total_marks if question else 0,
                "student_answer": sub.student_answer,
                "answer_image_b64": sub.answer_image_b64,
                "evaluation": eval_data
            })
            
        results.append({
            "session_id": session.id,
            "student_name": session.student_name,
            "is_completed": session.is_completed,
            "time_is_up": datetime.utcnow() > session.ends_at,
            "minutes_late": minutes_late(session),
            "submissions": submissions_list
        })
        
    return {
        "exam_title": exam.title,
        "results": results
    }

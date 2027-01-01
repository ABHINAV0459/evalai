"""
EvalAI — FastAPI Application
All API routes with security logic for link expiry and auto-submit.
"""

import secrets
from datetime import datetime, timedelta
from uuid import uuid4

from fastapi import FastAPI, Depends, Header, HTTPException, status
from fastapi.middleware.cors import CORSMiddleware
from sqlalchemy.orm import Session

from database import engine, get_db, upgrade_old_database, Base
from models import Exam, Question, RubricItem, StudentSession, Submission, Evaluation
from schemas import (
    ExamCreate,
    ExamCreateResponse,
    ExamResponse,
    PublishResponse,
    StudentJoinRequest,
    SessionResponse,
    SubmitAnswerRequest,
    SubmitResponse,
    EvaluationResponse,
    QuestionResponse,
    RubricItemResponse,
    ExamResultsResponse,
    SessionResult,
    SubmissionDetail,
    EvaluationDetail,
    EvaluationBreakdownItem,
)
from ai_evaluator import evaluate_answer, evaluate_batch_async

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
    description="Government-grade AI-powered exam evaluation platform",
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

@app.post("/exam/create", response_model=ExamCreateResponse)
def create_exam(exam_data: ExamCreate, db: Session = Depends(get_db)):
    """Create an exam with questions and rubric items. Generates a secure UUID link."""
    exam = Exam(
        title=exam_data.title,
        duration_minutes=exam_data.duration_minutes,
        link_uuid=str(uuid4()),
    )
    db.add(exam)
    db.flush()

    for q_data in exam_data.questions:
        question = Question(
            exam_id=exam.id,
            question_text=q_data.question_text or "",
            question_image_b64=q_data.question_image_b64,
            total_marks=q_data.total_marks,
        )
        db.add(question)
        db.flush()

        for r_data in q_data.rubric_items:
            rubric = RubricItem(
                question_id=question.id,
                criteria_description=r_data.criteria_description,
                marks_allocated=r_data.marks_allocated,
            )
            db.add(rubric)

    db.commit()
    db.refresh(exam)

    return ExamCreateResponse(
        id=exam.id,
        title=exam.title,
        link_uuid=exam.link_uuid,
        teacher_key=exam.teacher_key,
        message="Exam created successfully",
    )


@app.post("/exam/{link_uuid}/publish", response_model=PublishResponse)
def publish_exam(exam: Exam = Depends(teacher_exam), db: Session = Depends(get_db)):
    """Publish exam — sets link_expires_at to exactly 15 minutes from now."""
    exam.link_expires_at = datetime.utcnow() + timedelta(minutes=15)
    db.commit()
    db.refresh(exam)

    return PublishResponse(
        message="Exam published. Link expires in 15 minutes.",
        link_expires_at=exam.link_expires_at,
    )


@app.get("/exam/{link_uuid}", response_model=ExamResponse)
def get_exam(exam: Exam = Depends(teacher_exam)):
    """Full exam details for the teacher (includes questions and rubric)."""
    return exam


# ──────────────────────────────────────────────
# Student Session Management
# ──────────────────────────────────────────────

@app.post("/student/join/{link_uuid}", response_model=SessionResponse)
def student_join(link_uuid: str, req: StudentJoinRequest, db: Session = Depends(get_db)):
    """
    Student joins an exam session.

    Security:
    - 403 if exam has not been published yet.
    - 403 if current time is past link_expires_at ("Exam link has expired").
    - On success: creates StudentSession with auto_submit_at = now + duration_minutes.
    """
    exam = db.query(Exam).filter(Exam.link_uuid == link_uuid).first()
    if not exam:
        raise HTTPException(status_code=404, detail="Exam not found")

    # Security Check: link must be published
    if exam.link_expires_at is None:
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="Exam has not been published yet",
        )

    # Security Check: link expiry
    if datetime.utcnow() > exam.link_expires_at:
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="Exam link has expired",
        )

    now = datetime.utcnow()
    session = StudentSession(
        exam_id=exam.id,
        student_name=req.student_name,
        session_token=str(uuid4()),
        started_at=now,
        auto_submit_at=now + timedelta(minutes=exam.duration_minutes),
    )
    db.add(session)
    db.commit()
    db.refresh(session)

    return SessionResponse(
        session_token=session.session_token,
        student_name=session.student_name,
        exam_title=exam.title,
        started_at=session.started_at,
        auto_submit_at=session.auto_submit_at,
        questions=[
            QuestionResponse(
                id=q.id,
                question_text=q.question_text,
                question_image_b64=q.question_image_b64,
                total_marks=q.total_marks,
                rubric_items=[
                    RubricItemResponse(
                        id=r.id,
                        criteria_description=r.criteria_description,
                        marks_allocated=r.marks_allocated,
                    )
                    for r in q.rubric_items
                ],
            )
            for q in exam.questions
        ],
    )


@app.post("/student/submit", response_model=SubmitResponse)
def student_submit(req: SubmitAnswerRequest, db: Session = Depends(get_db)):
    """
    Submit a student's answer for one question.
    Supports multi-question exams: accepts submissions per-question
    and marks session complete only when all questions are answered.
    """
    session = (
        db.query(StudentSession)
        .filter(StudentSession.session_token == req.session_token)
        .first()
    )
    if not session:
        raise HTTPException(status_code=404, detail="Session not found")

    now = datetime.utcnow()
    is_auto = now > session.auto_submit_at

    # Upsert submission for this question
    submission = (
        db.query(Submission)
        .filter(
            Submission.session_id == session.id,
            Submission.question_id == req.question_id,
        )
        .first()
    )

    if submission:
        submission.student_answer = req.student_answer
        submission.answer_image_b64 = req.answer_image_b64
    else:
        submission = Submission(
            session_id=session.id,
            question_id=req.question_id,
            student_answer=req.student_answer,
            answer_image_b64=req.answer_image_b64,
        )
        db.add(submission)

    # Check if all questions now have submissions
    exam = session.exam
    total_questions = len(exam.questions)
    db.flush()
    submitted_count = db.query(Submission).filter(Submission.session_id == session.id).count()

    session.submitted_at = now
    if submitted_count >= total_questions:
        session.is_completed = True

    db.commit()

    return SubmitResponse(
        message="Auto-submitted (time expired)" if is_auto else "Answer submitted successfully",
        is_auto_submitted=is_auto,
        submitted_at=now,
    )


@app.get("/student/session/{token}")
def get_session(token: str, db: Session = Depends(get_db)):
    session = db.query(StudentSession).filter(StudentSession.session_token == token).first()
    if not session:
        raise HTTPException(status_code=404, detail="Session not found")
    exam = session.exam
    return {
        "session_token": session.session_token,
        "student_name": session.student_name,
        "exam_title": exam.title,
        "started_at": session.started_at.isoformat(),
        "auto_submit_at": session.auto_submit_at.isoformat(),
        "is_completed": session.is_completed,
        "questions": [
            {
                "id": q.id,
                "question_text": q.question_text,
                "question_image_b64": q.question_image_b64,
                "total_marks": q.total_marks,
            }
            for q in exam.questions
        ],
    }


# ──────────────────────────────────────────────
# AI Evaluation
# ──────────────────────────────────────────────

@app.post("/evaluate/{submission_id}", response_model=EvaluationResponse)
def evaluate_submission(submission_id: int, x_teacher_key: str = Header(""), db: Session = Depends(get_db)):
    """Trigger AI evaluation for a specific submission and cache it."""
    submission = db.query(Submission).filter(Submission.id == submission_id).first()
    if not submission:
        raise HTTPException(status_code=404, detail="Submission not found")
    require_teacher(submission.session.exam, x_teacher_key)

    existing = db.query(Evaluation).filter(Evaluation.submission_id == submission_id).first()
    if existing:
        return EvaluationResponse(
            submission_id=submission_id,
            total_score=existing.total_marks_awarded,
            breakdown=existing.detailed_feedback.get("breakdown", []),
        )
    
    question_text = submission.question.question_text
    question_image_b64 = submission.question.question_image_b64
    total_marks = submission.question.total_marks
    
    result = evaluate_answer(
        question_text=question_text,
        total_marks=total_marks,
        student_answer=submission.student_answer or "",
        question_image=question_image_b64,
        student_image=submission.answer_image_b64,
    )
    
    # New ai_evaluator.py signals failure via a top-level "error" key,
    # not a fake breakdown entry — check that instead.
    if result.get("error"):
        raise HTTPException(status_code=502, detail=f"AI evaluation failed: {result['error']}")

    evaluation = Evaluation(
        submission_id=submission_id,
        total_marks_awarded=result["total_score"],
        detailed_feedback=result,
    )
    db.add(evaluation)
    db.commit()

    return EvaluationResponse(
        submission_id=submission_id,
        total_score=result["total_score"],
        breakdown=result.get("breakdown", []),
    )


@app.post("/evaluate/batch/{session_id}")
async def evaluate_session_batch(session_id: int, x_teacher_key: str = Header(""), db: Session = Depends(get_db)):
    """Evaluate ALL un-graded submissions for a session concurrently for speed."""
    session = db.query(StudentSession).filter(StudentSession.id == session_id).first()
    if not session:
        raise HTTPException(status_code=404, detail="Session not found")
    require_teacher(session.exam, x_teacher_key)
    if not session.is_completed:
        raise HTTPException(status_code=400, detail="Student has not submitted yet")

    submissions = db.query(Submission).filter(Submission.session_id == session_id).all()
    
    # Separate already-graded from un-graded
    to_evaluate = []
    for sub in submissions:
        existing = db.query(Evaluation).filter(Evaluation.submission_id == sub.id).first()
        if not existing:
            question = sub.question
            to_evaluate.append({
                "submission_id": sub.id,
                "question_text": question.question_text,
                "total_marks": question.total_marks,
                "student_answer": sub.student_answer or "",
                "question_image": question.question_image_b64,
                "student_image": sub.answer_image_b64,
            })

    if not to_evaluate:
        return {"message": "All submissions already graded", "results": []}

    # Fire all API calls concurrently
    results = await evaluate_batch_async(to_evaluate)

    response_results = []
    for item, result in zip(to_evaluate, results):
        if result.get("error"):
            response_results.append({"submission_id": item["submission_id"], "error": result["error"]})
            continue

        evaluation = Evaluation(
            submission_id=item["submission_id"],
            total_marks_awarded=result["total_score"],
            detailed_feedback=result,
        )
        db.add(evaluation)
        response_results.append({
            "submission_id": item["submission_id"],
            "total_score": result["total_score"],
            "breakdown": result.get("breakdown", []),
        })

    db.commit()
    return {"message": f"Evaluated {len(response_results)} submissions", "results": response_results}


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
            "started_at": session.started_at.isoformat(),
            "submitted_at": session.submitted_at.isoformat() if session.submitted_at else None,
            "is_completed": session.is_completed,
            "submissions": submissions_list
        })
        
    return {
        "exam_title": exam.title,
        "results": results
    }

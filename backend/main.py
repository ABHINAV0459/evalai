"""
EvalAI — FastAPI Application
All API routes: what teachers and students can do, and the checks that keep them apart.
"""

import math
import re
import secrets
from datetime import datetime, timedelta
from typing import List
from uuid import uuid4

from fastapi import FastAPI, Depends, Header, HTTPException, status
from fastapi.middleware.cors import CORSMiddleware
from sqlalchemy.exc import IntegrityError
from sqlalchemy.orm import Session, defer, joinedload, selectinload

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
    MarksUpdate,
    TextUpdate,
    PhotoResponse,
    AnswerResult,
    StudentResult,
    GradingProblem,
)
from ai_evaluator import AIError, draft_schemes, grade_answers, read_photos
from demo import create_demo
from limits import limit_use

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
        is_demo=exam.is_demo,
        questions=[question_response(db, question) for question in exam.questions],
    )


@app.post("/demo", response_model=ExamCreateResponse, dependencies=[Depends(limit_use("demo"))])
def start_demo(db: Session = Depends(get_db)):
    """Give a visitor their own private demo exam, with made-up students that are already graded."""
    return create_demo(db)


@app.post("/exam/create", response_model=ExamCreateResponse, dependencies=[Depends(limit_use("exam"))])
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

    return exam


@app.post("/exam/{link_uuid}/draft-schemes", response_model=ExamResponse, dependencies=[Depends(limit_use("ai"))])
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
        is_demo=exam.is_demo,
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
# Grading
# ──────────────────────────────────────────────

NOTHING_READ = "The AI found no writing it could read in the photo."
UNCLEAR_WORDS = "Something the AI could not read, or a drawing, could change the marks."


def teacher_submission(submission_id: int, x_teacher_key: str = Header(""), db: Session = Depends(get_db)) -> Submission:
    """Find one answer, and make sure the person asking is the teacher of that exam."""
    submission = db.query(Submission).filter(Submission.id == submission_id).first()
    if not submission:
        raise HTTPException(status_code=404, detail="Answer not found")
    require_teacher(submission.session.exam, x_teacher_key)
    return submission


def photo_text(submission: Submission) -> str:
    """The text of the handwritten answer. The teacher's correction counts before what the AI read."""
    if submission.corrected_text is not None:
        return submission.corrected_text
    return submission.ai_read_text or ""


def whole_answer(submission: Submission) -> str:
    """The text that gets graded: what the student typed, and what was read from the photo."""
    return "\n\n".join(part for part in (submission.student_answer, photo_text(submission)) if part and part.strip())


def nothing_read(submission: Submission) -> bool:
    """True if there is a photo, but the AI could not read a single word in it."""
    read = photo_text(submission).replace("[unclear]", "")
    return submission.has_photo and submission.corrected_text is None and not re.search(r"\w", read)


async def read_new_photos(db: Session, submissions: List[Submission]) -> dict:
    """Step 1 of grading: turn photos into text. A photo is read only once. Returns problems like grade_submissions."""
    unread = [s for s in submissions if s.has_photo and s.ai_read_text is None and s.corrected_text is None]
    if not unread:
        return {}
    photos = [submission.answer_image_b64 for submission in unread]
    db.commit()  # let go of the database while the AI works. Everything is read again afterwards.
    problems = {}
    for submission, text in zip(unread, await read_photos(photos)):
        if isinstance(text, AIError):
            problems[submission.id] = str(text)
        else:
            submission.ai_read_text = text
    db.commit()
    return problems


async def grade_submissions(db: Session, submissions: List[Submission]) -> dict:
    """
    Grade a few answers of one student with AI and save the marks.
    Returns the problems: submission id -> why that answer was not graded. An answer with a problem gets no marks.
    """
    if any(not submission.question.rubric_items for submission in submissions):
        raise HTTPException(status_code=400, detail="A question has no marking scheme yet. Add one on the exam page first.")
    problems = await read_new_photos(db, submissions)

    # Step 2: grade the text.
    to_grade, answers = [], []
    for submission in submissions:
        if submission.id in problems:
            continue
        if nothing_read(submission) and not (submission.student_answer or "").strip():
            submission.review_reason = NOTHING_READ  # the AI gives no mark here, not even a 0
            continue
        to_grade.append(submission)
        answers.append({
            "question_text": submission.question.question_text,
            "question_image": submission.question.question_image_b64,
            "total_marks": submission.question.total_marks,
            "scheme": scheme_points(submission.question),
            "student_answer": whole_answer(submission),
        })
    db.commit()
    results = await grade_answers(answers)

    for submission, answer, result in zip(to_grade, answers, results):
        if isinstance(result, AIError):
            problems[submission.id] = str(result)
        elif scheme_points(submission.question) != answer["scheme"]:
            problems[submission.id] = "The marking scheme was changed during grading. Please grade this answer again."
        elif whole_answer(submission) != answer["student_answer"]:
            problems[submission.id] = "The text was changed during grading. Please grade this answer again."
        elif not submission.evaluation:
            submission.evaluation = Evaluation(total_marks_awarded=result["total_score"], detailed_feedback=result)
            if nothing_read(submission):
                submission.review_reason = NOTHING_READ
            elif any(point.get("unclear") for point in result["breakdown"]):
                submission.review_reason = UNCLEAR_WORDS
            try:
                db.commit()
            except IntegrityError:
                db.rollback()  # it was graded twice at the same moment: the first marks stay
    return problems


@app.post("/evaluate/{submission_id}", response_model=AnswerResult, dependencies=[Depends(limit_use("ai"))])
async def evaluate_submission(submission: Submission = Depends(teacher_submission), db: Session = Depends(get_db)):
    """Grade one answer with AI. An answer that already has marks is not graded again."""
    if not submission.evaluation:
        problems = await grade_submissions(db, [submission])
        if problems:
            raise HTTPException(status_code=502, detail=problems[submission.id])
    return answer_result(submission)


@app.post("/evaluate/batch/{session_id}", response_model=List[GradingProblem], dependencies=[Depends(limit_use("ai"))])
async def evaluate_session_batch(session_id: int, x_teacher_key: str = Header(""), db: Session = Depends(get_db)):
    """Grade all of one student's ungraded answers. Returns the ones that failed. They do not stop the others."""
    session = db.query(StudentSession).filter(StudentSession.id == session_id).first()
    if not session:
        raise HTTPException(status_code=404, detail="Student not found")
    require_teacher(session.exam, x_teacher_key)
    if not session.is_completed:
        raise HTTPException(status_code=400, detail="This student has not submitted yet.")

    ungraded = [submission for submission in session.submissions if not submission.evaluation and submission.teacher_marks is None]
    problems = await grade_submissions(db, ungraded)
    return [GradingProblem(submission_id=submission_id, error=error) for submission_id, error in problems.items()]


@app.put("/submission/{submission_id}/marks", response_model=AnswerResult)
def change_marks(change: MarksUpdate, submission: Submission = Depends(teacher_submission), db: Session = Depends(get_db)):
    """The teacher sets the mark. The AI's mark is kept next to it. Sending None goes back to the AI's mark."""
    most = submission.question.total_marks
    if change.marks is not None and change.marks > most:
        raise HTTPException(status_code=400, detail=f"This question is worth {most} marks, so the mark cannot be higher.")
    submission.teacher_marks = change.marks
    db.commit()
    return answer_result(submission)


@app.put("/submission/{submission_id}/text", response_model=AnswerResult)
def correct_text(correction: TextUpdate, submission: Submission = Depends(teacher_submission), db: Session = Depends(get_db)):
    """The teacher corrects what the AI read. The old mark came from the wrong text, so the answer must be graded again."""
    if not submission.has_photo:
        raise HTTPException(status_code=400, detail="Only text that was read from a photo can be corrected.")
    submission.corrected_text = correction.text.strip()
    submission.review_reason = None
    if submission.evaluation:
        if submission.first_ai_marks is None:
            submission.first_ai_marks = submission.evaluation.total_marks_awarded
        submission.evaluation = None
    db.commit()
    return answer_result(submission)


# ──────────────────────────────────────────────
# Results, for the teacher
# ──────────────────────────────────────────────

def answer_result(submission: Submission) -> AnswerResult:
    """One answer with its marks. The photo is left out: the page asks for it separately."""
    evaluation = submission.evaluation
    return AnswerResult(
        id=submission.id,
        question_id=submission.question_id,
        student_answer=submission.student_answer or "",
        has_photo=submission.has_photo,
        ai_read_text=submission.ai_read_text,
        corrected_text=submission.corrected_text,
        review_reason=submission.review_reason,
        marks=submission.marks,
        teacher_marks=submission.teacher_marks,
        ai_marks=evaluation.total_marks_awarded if evaluation else None,
        first_ai_marks=submission.first_ai_marks,
        breakdown=evaluation.detailed_feedback["breakdown"] if evaluation else [],
    )


@app.get("/exam/{link_uuid}/results", response_model=List[StudentResult])
def get_exam_results(exam: Exam = Depends(teacher_exam), db: Session = Depends(get_db)):
    """Every student's answers and marks, without the photos. The page asks for this often, so it must stay small."""
    sessions = (
        db.query(StudentSession)
        .filter(StudentSession.exam_id == exam.id)
        .options(selectinload(StudentSession.submissions).options(defer(Submission.answer_image_b64), joinedload(Submission.evaluation)))
        .order_by(StudentSession.id)
        .all()
    )
    return [
        StudentResult(
            session_id=session.id,
            student_name=session.student_name,
            is_completed=session.is_completed,
            time_is_up=datetime.utcnow() > session.ends_at,
            minutes_late=minutes_late(session),
            submissions=[answer_result(submission) for submission in session.submissions],
        )
        for session in sessions
    ]


@app.get("/submission/{submission_id}/photo", response_model=PhotoResponse)
def get_answer_photo(submission: Submission = Depends(teacher_submission)):
    """The photo of one handwritten answer. Teacher only."""
    if not submission.has_photo:
        raise HTTPException(status_code=404, detail="This answer has no photo.")
    return PhotoResponse(photo_b64=submission.answer_image_b64)

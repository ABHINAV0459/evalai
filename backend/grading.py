"""
EvalAI — Grading and results
How an answer becomes a mark: read the photo, grade the text, cut marks if spelling counts, and let the teacher check or change it.
"""

import re
from datetime import datetime
from typing import List, Optional

from fastapi import APIRouter, Depends, Header, HTTPException, Request
from sqlalchemy.exc import IntegrityError
from sqlalchemy.orm import Session, defer, joinedload, selectinload

from ai_evaluator import AIError, grade_answers, read_photos
from database import get_db
from exams import note_list, require_teacher, scheme_points, teacher_exam
from limits import limit_use
from models import Evaluation, Exam, StudentSession, Submission
from schemas import AnswerResult, GradingProblem, MarksUpdate, PhotoResponse, StudentResult, TextUpdate
from spelling import cut_for_spelling
from students import minutes_late
from tricks import has_reader_words

router = APIRouter(tags=["Grading and results (teacher)"])

# Why an answer needs a teacher. With one of these, the AI's mark is only a suggestion.
TRICK = "Some words in this answer may be meant for the grader. This can happen in honest answers too, so please read it."
OLD_TRICK = "This answer seems to contain text that tries to change the marks. Read it before you give any."  # answers from before 2 January 2027
TYPED_READER_WORDS = "The student typed [drawing] or [unclear]. Only the AI that reads photos may write these words, so do not trust them."
NOTHING_READ = "The AI found no writing it could read in the photo."
DRAWING = "This answer has a drawing. The AI cannot judge drawings well, so look at it yourself."
UNCLEAR_WORDS = "A word that the AI could not read could change the marks."
UNKNOWN_NOTE = "The AI used a note that you did not write. That change does not count, so please check the mark."
WRONG_COPY = "The AI gave marks for something that the server did not find in this answer. So please check the marks."
UNSURE_SPELLING = "Spelling would cost marks here, but the AI could not read every word. Some of these mistakes may be reading mistakes, so please check them."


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


def answer_text(submission: Submission) -> dict:
    """The text that gets graded: what the student typed, and what was read from the photo. They stay apart, so typed text cannot pretend to be a photo."""
    return {"typed_answer": submission.student_answer or "", "answer_from_photo": photo_text(submission)}


def teacher_rules(submission: Submission) -> dict:
    """What the teacher decided about grading this answer."""
    exam = submission.question.exam
    return {"scheme": scheme_points(submission.question), "notes": note_list(exam), "spelling_counts": exam.spelling_counts}


def nothing_read(submission: Submission) -> bool:
    """True if there is a photo, but the AI could not read a single word in it."""
    read = photo_text(submission).replace("[unclear]", "")
    return submission.has_photo and submission.corrected_text is None and not re.search(r"\w", read)


def review_reason(submission: Submission, result: dict) -> Optional[str]:
    """Why a teacher must look at this answer before it gets a final mark. None: no need. The server decides, not the AI."""
    if result["has_trick"] or submission.review_reason in (TRICK, OLD_TRICK):  # found in the text, or already while reading the photo
        return TRICK
    if has_reader_words(submission.student_answer or ""):
        return TYPED_READER_WORDS
    if nothing_read(submission):
        return NOTHING_READ
    if "[drawing" in photo_text(submission).lower():
        return DRAWING
    if any(part.get("unclear") for part in result["breakdown"] + result["changes"]):
        return UNCLEAR_WORDS
    if result["unknown_note"]:
        return UNKNOWN_NOTE
    if result["wrong_copy"]:
        return WRONG_COPY
    if result.get("spelling", {}).get("marks_cut") and "[unclear" in photo_text(submission).lower():
        return UNSURE_SPELLING
    return None


async def read_new_photos(db: Session, submissions: List[Submission]) -> dict:
    """Step 1 of grading: turn photos into text. A photo is read only once. Returns problems like grade_submissions."""
    unread = [s for s in submissions if s.has_photo and s.ai_read_text is None and s.corrected_text is None]
    if not unread:
        return {}
    photos = [submission.answer_image_b64 for submission in unread]
    db.commit()  # let go of the database while the AI works. Everything is read again afterwards.
    problems = {}
    for submission, result in zip(unread, await read_photos(photos)):
        if isinstance(result, AIError):
            problems[submission.id] = str(result)
        else:
            submission.ai_read_text = result["text"]
            submission.review_reason = TRICK if result["has_trick"] else None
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
            "question_number": submission.question.exam.questions.index(submission.question) + 1,
            "question_text": submission.question.question_text,
            "question_image": submission.question.question_image_b64,
            "total_marks": submission.question.total_marks,
            **teacher_rules(submission),
            **answer_text(submission),
        })
    db.commit()
    results = await cut_for_spelling(answers, await grade_answers(answers))

    for submission, answer, result in zip(to_grade, answers, results):
        if isinstance(result, AIError):
            problems[submission.id] = str(result)
        elif not teacher_rules(submission).items() <= answer.items():
            problems[submission.id] = "The marking scheme or another rule was changed during grading. Please grade this answer again."
        elif not answer_text(submission).items() <= answer.items():
            problems[submission.id] = "The text was changed during grading. Please grade this answer again."
        elif not submission.evaluation:
            submission.evaluation = Evaluation(total_marks_awarded=result["total_score"], detailed_feedback=result)
            submission.review_reason = review_reason(submission, result)
            try:
                db.commit()
            except IntegrityError:
                db.rollback()  # it was graded twice at the same moment: the first marks stay
    return problems


@router.post("/evaluate/{submission_id}", response_model=AnswerResult)
async def evaluate_submission(request: Request, submission: Submission = Depends(teacher_submission), db: Session = Depends(get_db)):
    """Grade one answer with AI. An answer that already has marks is not graded again."""
    limit_use("ai")(request, db)  # only now, so a wrong key does not use up the teacher's share
    if not submission.evaluation:
        problems = await grade_submissions(db, [submission])
        if problems:
            raise HTTPException(status_code=502, detail=problems[submission.id])
    return answer_result(submission)


@router.post("/evaluate/batch/{session_id}", response_model=List[GradingProblem])
async def evaluate_session_batch(request: Request, session_id: int, x_teacher_key: str = Header(""), db: Session = Depends(get_db)):
    """Grade all of one student's ungraded answers. Returns the ones that failed. They do not stop the others."""
    session = db.query(StudentSession).filter(StudentSession.id == session_id).first()
    if not session:
        raise HTTPException(status_code=404, detail="Student not found")
    require_teacher(session.exam, x_teacher_key)
    if not session.is_completed:
        raise HTTPException(status_code=400, detail="This student has not submitted yet.")
    limit_use("ai")(request, db)  # only now, so a wrong key does not use up the teacher's share

    ungraded = [submission for submission in session.submissions if not submission.evaluation and submission.teacher_marks is None]
    problems = await grade_submissions(db, ungraded)
    return [GradingProblem(submission_id=submission_id, error=error) for submission_id, error in problems.items()]


@router.put("/submission/{submission_id}/marks", response_model=AnswerResult)
def change_marks(change: MarksUpdate, submission: Submission = Depends(teacher_submission), db: Session = Depends(get_db)):
    """The teacher sets the mark. The AI's mark is kept next to it. Sending None goes back to the AI's mark."""
    most = submission.question.total_marks
    if change.marks is not None and change.marks > most:
        raise HTTPException(status_code=400, detail=f"This question is worth {most} marks, so the mark cannot be higher.")
    submission.teacher_marks = change.marks
    db.commit()
    return answer_result(submission)


@router.put("/submission/{submission_id}/text", response_model=AnswerResult)
def correct_text(correction: TextUpdate, submission: Submission = Depends(teacher_submission), db: Session = Depends(get_db)):
    """The teacher corrects what the AI read. The old marks came from the wrong text, so the answer must be graded again."""
    if not submission.has_photo:
        raise HTTPException(status_code=400, detail="Only text that was read from a photo can be corrected.")
    submission.corrected_text = correction.text.strip()
    submission.review_reason = None
    submission.teacher_marks = None
    if submission.evaluation:
        if submission.first_ai_marks is None:
            submission.first_ai_marks = submission.evaluation.total_marks_awarded
        submission.evaluation = None
    db.commit()
    return answer_result(submission)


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
        review_reason=TRICK if submission.review_reason == OLD_TRICK else submission.review_reason,
        can_grade=submission.teacher_marks is None and not evaluation and submission.review_reason != NOTHING_READ,
        marks=submission.marks,
        teacher_marks=submission.teacher_marks,
        ai_marks=evaluation.total_marks_awarded if evaluation else None,
        first_ai_marks=submission.first_ai_marks,
        breakdown=evaluation.detailed_feedback["breakdown"] if evaluation else [],
        changes=evaluation.detailed_feedback.get("changes", []) if evaluation else [],
        spelling=evaluation.detailed_feedback.get("spelling") if evaluation else None,
    )


@router.get("/exam/{link_uuid}/results", response_model=List[StudentResult])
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


@router.get("/submission/{submission_id}/photo", response_model=PhotoResponse)
def get_answer_photo(submission: Submission = Depends(teacher_submission)):
    """The photo of one handwritten answer. Teacher only."""
    if not submission.has_photo:
        raise HTTPException(status_code=404, detail="This answer has no photo.")
    return PhotoResponse(photo_b64=submission.answer_image_b64)

"""
EvalAI — Pydantic Request/Response Schemas
Strict validation for all API endpoints.
"""

from datetime import datetime
from typing import List, Optional

from pydantic import BaseModel, Field

# The website never sends more than this. These limits stop somebody from filling the free database or using up the AI.
MAX_TEXT = 20_000  # characters, about 8 full pages
MAX_PHOTO = 2_000_000  # characters of photo data, about 1.5 MB
MAX_QUESTIONS = 50


# ──────────────────────────────────────────────
# Request Schemas
# ──────────────────────────────────────────────

class RubricItemCreate(BaseModel):
    """One point of a marking scheme: what earns the marks, and how many."""
    criteria_description: str = Field(..., min_length=1, max_length=2000)
    marks_allocated: int = Field(..., ge=1)


class QuestionCreate(BaseModel):
    question_text: str = Field(default="", max_length=MAX_TEXT)
    question_image_b64: Optional[str] = Field(default=None, max_length=MAX_PHOTO)  # base64-encoded question paper image
    total_marks: int = Field(..., ge=1, le=500)
    rubric_items: List[RubricItemCreate] = []  # empty: AI will draft the marking scheme


class ExamCreate(BaseModel):
    title: str = Field(..., min_length=1, max_length=255)
    duration_minutes: int = Field(default=120, ge=1, le=480)
    questions: List[QuestionCreate] = Field(..., min_length=1, max_length=MAX_QUESTIONS)


class StudentJoinRequest(BaseModel):
    student_name: str = Field(..., min_length=1, max_length=255)


class AnswerCreate(BaseModel):
    question_id: int
    student_answer: str = Field(default="", max_length=MAX_TEXT)
    answer_image_b64: Optional[str] = Field(default=None, max_length=MAX_PHOTO)  # base64-encoded handwritten answer photo


class SubmitExamRequest(BaseModel):
    session_token: str
    answers: List[AnswerCreate]


# ──────────────────────────────────────────────
# Response Schemas
# ──────────────────────────────────────────────

class RubricItemResponse(BaseModel):
    id: int
    criteria_description: str
    marks_allocated: int

    class Config:
        from_attributes = True


class StudentQuestion(BaseModel):
    """A question as students see it. The marking scheme is left out on purpose."""
    id: int
    question_text: Optional[str] = None
    question_image_b64: Optional[str] = None
    total_marks: int

    class Config:
        from_attributes = True


class QuestionResponse(StudentQuestion):
    """A question as the teacher sees it, with the marking scheme."""
    rubric_items: List[RubricItemResponse] = []
    scheme_by_ai: bool
    is_graded: bool  # once an answer is graded, the scheme is locked


class ExamResponse(BaseModel):
    id: int
    title: str
    duration_minutes: int
    created_at: datetime
    link_uuid: str
    is_open: bool
    is_demo: bool
    questions: List[QuestionResponse] = []

    class Config:
        from_attributes = True


class ExamCreateResponse(BaseModel):
    title: str
    link_uuid: str
    teacher_key: str  # sent only once, to the browser that created the exam

    class Config:
        from_attributes = True


class ExamStatusResponse(BaseModel):
    is_open: bool


class ExamInfo(BaseModel):
    """What a student sees before starting. The questions come only after the timer has started."""
    title: str
    duration_minutes: int
    question_count: int
    total_marks: int
    is_open: bool
    is_demo: bool


class SessionResponse(BaseModel):
    session_token: str
    student_name: str
    exam_title: str
    seconds_left: int  # below 0 when the time is up
    is_completed: bool
    minutes_late: int
    questions: List[StudentQuestion]


class SubmitResponse(BaseModel):
    minutes_late: int  # 0 when the exam was handed in on time


# ──────────────────────────────────────────────
# Results, for the teacher
# ──────────────────────────────────────────────

class MarksUpdate(BaseModel):
    marks: Optional[int] = Field(..., ge=0)  # None: use the AI's mark again


class TextUpdate(BaseModel):
    text: str = Field(..., max_length=MAX_TEXT)


class PhotoResponse(BaseModel):
    photo_b64: str


class MarkedPoint(BaseModel):
    """One point of the marking scheme, with the AI's reasoning and marks."""
    criteria: str
    max_marks: int = 0
    reasoning: str
    unclear: bool = False  # this point depends on something the AI could not read
    marks_awarded: int


class AnswerResult(BaseModel):
    id: int
    question_id: int
    student_answer: str
    has_photo: bool  # the photo itself is loaded separately, and only once
    ai_read_text: Optional[str]
    corrected_text: Optional[str]
    review_reason: Optional[str]
    marks: Optional[int]  # the mark that counts
    teacher_marks: Optional[int]
    ai_marks: Optional[int]
    first_ai_marks: Optional[int]
    breakdown: List[MarkedPoint]


class StudentResult(BaseModel):
    session_id: int
    student_name: str
    is_completed: bool
    time_is_up: bool
    minutes_late: int
    submissions: List[AnswerResult]


class GradingProblem(BaseModel):
    submission_id: int
    error: str

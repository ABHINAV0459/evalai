"""
EvalAI — SQLAlchemy ORM Models
Six tables: Exam, Question, RubricItem, StudentSession, Submission, Evaluation
"""

import secrets
from datetime import datetime
from uuid import uuid4

from sqlalchemy import (
    Column, Integer, String, Text, DateTime, Boolean, ForeignKey, JSON
)
from sqlalchemy.orm import relationship

from database import Base


class Exam(Base):
    __tablename__ = "exams"

    id = Column(Integer, primary_key=True, index=True)
    title = Column(String(255), nullable=False)
    duration_minutes = Column(Integer, default=120, nullable=False)
    created_at = Column(DateTime, default=datetime.utcnow, nullable=False)
    link_uuid = Column(String(36), unique=True, nullable=False, default=lambda: str(uuid4()))
    # Students can join only while this is on. The teacher turns it on and off.
    is_open = Column(Boolean, default=False, nullable=False)
    # Secret that proves "I am the teacher of this exam". Never send it to students.
    teacher_key = Column(String(64), nullable=False, default=lambda: secrets.token_urlsafe(32))

    questions = relationship("Question", back_populates="exam", cascade="all, delete-orphan", order_by="Question.id")
    sessions = relationship("StudentSession", back_populates="exam", cascade="all, delete-orphan")


class Question(Base):
    __tablename__ = "questions"

    id = Column(Integer, primary_key=True, index=True)
    exam_id = Column(Integer, ForeignKey("exams.id"), nullable=False)
    question_text = Column(Text, nullable=True)  # nullable when using image-only
    question_image_b64 = Column(Text, nullable=True)  # base64-encoded question paper image
    total_marks = Column(Integer, nullable=False)
    scheme_by_ai = Column(Boolean, default=False, nullable=False)  # AI wrote the marking scheme and the teacher has not changed it

    exam = relationship("Exam", back_populates="questions")
    rubric_items = relationship("RubricItem", back_populates="question", cascade="all, delete-orphan", order_by="RubricItem.id")
    submissions = relationship("Submission", back_populates="question")


class RubricItem(Base):
    __tablename__ = "rubric_items"

    id = Column(Integer, primary_key=True, index=True)
    question_id = Column(Integer, ForeignKey("questions.id"), nullable=False)
    criteria_description = Column(Text, nullable=False)
    marks_allocated = Column(Integer, nullable=False)

    question = relationship("Question", back_populates="rubric_items")


class StudentSession(Base):
    __tablename__ = "student_sessions"

    id = Column(Integer, primary_key=True, index=True)
    exam_id = Column(Integer, ForeignKey("exams.id"), nullable=False)
    student_name = Column(String(255), nullable=False)
    session_token = Column(String(36), unique=True, nullable=False, default=lambda: str(uuid4()))
    started_at = Column(DateTime, default=datetime.utcnow, nullable=False)
    ends_at = Column("auto_submit_at", DateTime, nullable=False)  # the column keeps its old name in the database
    submitted_at = Column(DateTime, nullable=True)
    is_completed = Column(Boolean, default=False, nullable=False)

    exam = relationship("Exam", back_populates="sessions")
    submissions = relationship("Submission", back_populates="session", cascade="all, delete-orphan")


class Submission(Base):
    __tablename__ = "submissions"

    id = Column(Integer, primary_key=True, index=True)
    session_id = Column(Integer, ForeignKey("student_sessions.id"), nullable=False)
    question_id = Column(Integer, ForeignKey("questions.id"), nullable=False)
    student_answer = Column(Text, nullable=True)
    answer_image_b64 = Column(Text, nullable=True)  # base64-encoded handwritten answer photo

    session = relationship("StudentSession", back_populates="submissions")
    question = relationship("Question", back_populates="submissions")
    evaluation = relationship("Evaluation", back_populates="submission", uselist=False)


class Evaluation(Base):
    __tablename__ = "evaluations"

    id = Column(Integer, primary_key=True, index=True)
    submission_id = Column(Integer, ForeignKey("submissions.id"), unique=True, nullable=False)
    total_marks_awarded = Column(Integer, nullable=False)
    detailed_feedback = Column(JSON, nullable=False)

    submission = relationship("Submission", back_populates="evaluation")

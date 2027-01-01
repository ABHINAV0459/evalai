"""
EvalAI — Database Configuration
SQLAlchemy engine, session factory, and declarative base for SQLite.
"""

import secrets

from sqlalchemy import create_engine, inspect, text
from sqlalchemy.orm import sessionmaker, declarative_base

SQLALCHEMY_DATABASE_URL = "sqlite:///./evalai.db"

engine = create_engine(
    SQLALCHEMY_DATABASE_URL,
    connect_args={"check_same_thread": False},  # Required for SQLite
)

SessionLocal = sessionmaker(autocommit=False, autoflush=False, bind=engine)

Base = declarative_base()


def upgrade_old_database():
    """Add columns that older evalai.db files do not have yet, so old exams keep working."""
    columns = {column["name"] for column in inspect(engine).get_columns("exams")}
    with engine.begin() as connection:
        if "teacher_key" not in columns:
            connection.execute(text("ALTER TABLE exams ADD COLUMN teacher_key VARCHAR(64)"))
        if "is_open" not in columns:
            connection.execute(text("ALTER TABLE exams ADD COLUMN is_open BOOLEAN NOT NULL DEFAULT 0"))
        for exam_id in connection.execute(text("SELECT id FROM exams WHERE teacher_key IS NULL")).scalars().all():
            connection.execute(
                text("UPDATE exams SET teacher_key = :key WHERE id = :id"),
                {"key": secrets.token_urlsafe(32), "id": exam_id},
            )


def get_db():
    """Dependency that provides a database session per request."""
    db = SessionLocal()
    try:
        yield db
    finally:
        db.close()

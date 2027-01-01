"""
EvalAI — Database Configuration
SQLAlchemy engine, session factory, and declarative base for SQLite.
"""

import secrets

from sqlalchemy import create_engine, inspect, text
from sqlalchemy.orm import sessionmaker, declarative_base

SQLALCHEMY_DATABASE_URL = "sqlite:///./evalai.db"

# Columns added after the first version. Older evalai.db files get them when the app starts.
NEW_COLUMNS = {
    "exams": {"teacher_key": "VARCHAR(64)", "is_open": "BOOLEAN NOT NULL DEFAULT 0", "is_demo": "BOOLEAN NOT NULL DEFAULT 0"},
    "questions": {"scheme_by_ai": "BOOLEAN NOT NULL DEFAULT 0"},
    "submissions": {"ai_read_text": "TEXT", "corrected_text": "TEXT", "review_reason": "TEXT", "teacher_marks": "INTEGER", "first_ai_marks": "INTEGER"},
}

engine = create_engine(
    SQLALCHEMY_DATABASE_URL,
    connect_args={"check_same_thread": False},  # Required for SQLite
)

SessionLocal = sessionmaker(autocommit=False, autoflush=False, bind=engine)

Base = declarative_base()


def upgrade_old_database():
    """Add columns that older evalai.db files do not have yet, so old exams keep working."""
    with engine.begin() as connection:
        for table, columns in NEW_COLUMNS.items():
            existing = {column["name"] for column in inspect(connection).get_columns(table)}
            for name, kind in columns.items():
                if name not in existing:
                    connection.execute(text(f"ALTER TABLE {table} ADD COLUMN {name} {kind}"))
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

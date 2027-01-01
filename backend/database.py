"""
EvalAI — Database
On a laptop the data is in the SQLite file evalai.db. Online, DATABASE_URL points to a Postgres database,
because the files of a free hosting site are deleted at every restart.
"""

import os
import secrets
from pathlib import Path

from sqlalchemy import create_engine, inspect, text
from sqlalchemy.orm import declarative_base, sessionmaker

DATABASE_URL = os.environ.get("DATABASE_URL") or f"sqlite:///{Path(__file__).with_name('evalai.db')}"
DATABASE_URL = DATABASE_URL.replace("postgres://", "postgresql://", 1)  # some sites still use the old spelling

# Columns added after the first version. Older databases get them when the app starts.
NEW_COLUMNS = {
    "exams": {"teacher_key": "VARCHAR(64)", "is_open": "BOOLEAN NOT NULL DEFAULT FALSE", "is_demo": "BOOLEAN NOT NULL DEFAULT FALSE",
              "spelling_counts": "BOOLEAN NOT NULL DEFAULT FALSE", "notes": "TEXT NOT NULL DEFAULT ''"},
    "questions": {"scheme_by_ai": "BOOLEAN NOT NULL DEFAULT FALSE"},
    "submissions": {"ai_read_text": "TEXT", "corrected_text": "TEXT", "review_reason": "TEXT", "teacher_marks": "INTEGER", "first_ai_marks": "INTEGER"},
}

engine = create_engine(
    DATABASE_URL,
    pool_pre_ping=True,  # the online database falls asleep when nobody uses it, and that closes old connections
    connect_args={"check_same_thread": False} if DATABASE_URL.startswith("sqlite") else {},
)

SessionLocal = sessionmaker(autocommit=False, autoflush=False, bind=engine)

Base = declarative_base()


def upgrade_old_database():
    """Add columns that an older database does not have yet, so old exams keep working."""
    # Online, two copies of the server can start at the same moment. Then Postgres skips a column that the other one has just added.
    # SQLite does not know these words, but on a laptop there is only one server.
    if_missing = "IF NOT EXISTS" if engine.dialect.name == "postgresql" else ""
    with engine.begin() as connection:
        for table, columns in NEW_COLUMNS.items():
            existing = {column["name"] for column in inspect(connection).get_columns(table)}
            for name, kind in columns.items():
                if name not in existing:
                    connection.execute(text(f"ALTER TABLE {table} ADD COLUMN {if_missing} {name} {kind}"))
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

"""
EvalAI — Start of the server
Prepares the database and puts all routes under /api. The routes are in exams.py, students.py and grading.py.
"""

from fastapi import FastAPI

import exams
import grading
import students
from database import Base, engine, upgrade_old_database

Base.metadata.create_all(bind=engine)
upgrade_old_database()

app = FastAPI(
    title="EvalAI",
    description="Exams with written answers, graded by AI with the teacher's own marking scheme",
    docs_url="/api/docs",
    openapi_url="/api/openapi.json",
)
app.include_router(exams.router, prefix="/api")
app.include_router(students.router, prefix="/api")
app.include_router(grading.router, prefix="/api")


@app.get("/api")
def root():
    return {"message": "EvalAI is running"}

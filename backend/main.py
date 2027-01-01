"""
EvalAI — Start of the server
Prepares the database and puts all routes under /api. The routes are in exams.py, students.py and grading.py.
"""

from fastapi import FastAPI
from fastapi.exceptions import RequestValidationError
from fastapi.responses import JSONResponse

import exams
import grading
import students
from clean_text import clean_text
from database import Base, engine, upgrade_old_database

Base.metadata.create_all(bind=engine)
upgrade_old_database()

app = FastAPI(
    title="EvalAI",
    description="Exams with written answers, graded by AI with the teacher's own marking scheme",
    docs_url="/api/docs",
    openapi_url="/api/openapi.json",
)


@app.exception_handler(RequestValidationError)
async def explain_wrong_input(_request, error: RequestValidationError):
    """Say what is wrong with the input. It is not sent back, because it can be a whole photo."""
    return JSONResponse(status_code=422, content={"detail": [{"loc": part["loc"], "msg": part["msg"]} for part in error.errors()]})


class CleanAddress:
    """Takes unusable characters out of the address of every request, for example a zero byte in an exam link."""

    def __init__(self, app):
        self.app = app

    async def __call__(self, scope, receive, send):
        if scope["type"] == "http":
            scope["path"] = clean_text(scope["path"])
        await self.app(scope, receive, send)


app.add_middleware(CleanAddress)
app.include_router(exams.router, prefix="/api")
app.include_router(students.router, prefix="/api")
app.include_router(grading.router, prefix="/api")


@app.get("/api")
def root():
    return {"message": "EvalAI is running"}

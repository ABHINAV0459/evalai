"""
EvalAI — Limits for visitors
The AI is free but has a daily limit, and the free database is small. So every visitor gets a fair share per day.
"""

import hashlib
from datetime import date, datetime, timedelta

from fastapi import Depends, HTTPException, Request
from sqlalchemy.orm import Session

from database import get_db
from models import VisitorUse

# What is counted: (times per visitor per day, message at the limit)
# A visitor is one internet connection. A whole class on the same Wi-Fi counts as one visitor.
LIMITS = {
    "ai": (20, "You have reached today's AI limit for visitors. Please try again later. You can still set marks yourself."),
    "demo": (10, "You have started the demo many times today. Please try again later."),
    "exam": (20, "You have created many exams today. Please try again later."),
    # Enough for a class of 40 that takes two exams in one day. Both numbers must stay the same:
    # nobody can submit without joining first, so a student who was allowed to join can always submit too.
    "join": (100, "Too many students have joined from this internet connection today. Use another connection, or try again tomorrow."),
    "submit": (100, "Too many exams were submitted from this internet connection today. Use another connection, or try again tomorrow."),
}
OWN_LAPTOP = ("127.0.0.1", "::1")


def limit_use(kind: str):
    """Put this on a route that costs something. It stops a visitor who did this too often in the last 24 hours."""
    most, message = LIMITS[kind]

    def check(request: Request, db: Session = Depends(get_db)) -> None:
        # Online, the hosting site puts the visitor's address in this header. On your own laptop there is no such header.
        online_address = request.headers.get("x-forwarded-for", "").split(",")[0].strip()
        if not online_address and request.client.host in OWN_LAPTOP:
            return  # no limits while developing

        db.query(VisitorUse).filter(VisitorUse.used_at < datetime.utcnow() - timedelta(days=1)).delete()
        visitor = hashlib.sha256(f"{date.today()} {online_address or request.client.host}".encode()).hexdigest()
        if db.query(VisitorUse).filter(VisitorUse.visitor == visitor, VisitorUse.kind == kind).count() >= most:
            raise HTTPException(status_code=429, detail=message)

        # This is saved together with what the route saves. So an attempt that fails, such as joining a closed exam, does not count.
        db.add(VisitorUse(visitor=visitor, kind=kind))
        if kind == "ai":
            db.commit()  # counts at once, because the AI is used even if something fails afterwards

    return check

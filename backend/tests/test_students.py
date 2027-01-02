"""What students can and cannot do, and what the server refuses."""

from datetime import datetime, timedelta

import pytest
from sqlalchemy import text

from database import SessionLocal, engine, upgrade_old_database
from models import StudentSession

QUESTION = {"question_text": "How fast is the car?", "total_marks": 5}


def test_students_never_get_the_marking_scheme(school, client):
    address, _ = school.create()
    info = client.get(address.replace("/exam/", "/student/exam/")).json()
    session = school.start(address)
    assert "questions" not in info  # the questions come only after the timer has started
    assert set(session["questions"][0]) == {"id", "question_text", "question_image_b64", "total_marks"}


def test_only_the_teacher_can_open_the_exam_and_the_results(school, client):
    address, teacher = school.create()
    for page in (address, f"{address}/results"):
        assert client.get(page, headers=teacher).status_code == 200
        assert client.get(page, headers={"X-Teacher-Key": "wrong"}).status_code == 403
        assert client.get(page).status_code == 403


def test_an_exam_is_handed_in_only_once(school):
    address, teacher = school.create()
    session = school.start(address)
    assert school.hand_in(session, ["first"]).status_code == 200
    assert school.hand_in(session, ["first"]).status_code == 200  # the same answers again, for example from a second tab
    assert school.hand_in(session, ["other"]).status_code == 409
    assert [answer["student_answer"] for answer in school.results(address, teacher)] == ["first"]


def test_after_handing_in_a_student_cannot_get_the_questions_again(school, client):
    address, _ = school.create()
    session = school.start(address)
    page = f"/api/student/session/{session['session_token']}"
    assert client.get(page).json()["questions"] == session["questions"]  # a refresh during the exam
    school.hand_in(session, ["60 km/h"])
    after = client.get(page).json()
    assert after["questions"] == []
    assert (after["is_completed"], after["student_name"], after["exam_title"]) == (True, "Asha", "Test")  # what the page "submitted" needs


def test_late_answers_are_kept_and_marked_as_late(school):
    address, teacher = school.create()
    session = school.start(address)
    with SessionLocal() as db:
        db.query(StudentSession).filter_by(session_token=session["session_token"]).update({"ends_at": datetime.utcnow() - timedelta(minutes=5)})
        db.commit()
    assert school.hand_in(session, ["60 km/h"]).json()["minutes_late"] >= 5
    assert school.results(address, teacher)[0]["student_answer"] == "60 km/h"


def test_nobody_can_start_a_closed_exam_but_everyone_can_finish_it(school, client):
    address, teacher = school.create()
    session = school.start(address)
    client.post(f"{address}/close", headers=teacher)
    assert client.post(address.replace("/exam/", "/student/join/"), json={"student_name": "Ravi"}).status_code == 403
    assert school.hand_in(session, ["60 km/h"]).status_code == 200


def test_the_ai_writes_a_missing_marking_scheme_once_for_everybody(school, client, ai):
    exam = client.post("/api/exam/create", json={"title": "Test", "questions": [QUESTION]}).json()
    address, teacher = f"/api/exam/{exam['link_uuid']}", {"X-Teacher-Key": exam["teacher_key"]}
    assert client.post(f"{address}/publish", headers=teacher).status_code == 400  # no student may start without a scheme
    for _ in range(2):
        question = client.post(f"{address}/draft-schemes", headers=teacher).json()["questions"][0]
        assert question["scheme_by_ai"] is True
        assert [point["marks_allocated"] for point in question["rubric_items"]] == [5]
    assert len(ai.requests) == 1


@pytest.mark.parametrize("exam", [
    {"title": "   ", "questions": [QUESTION]},
    {"title": "Test", "questions": []},
    {"title": "Test", "questions": [{"question_text": " ", "total_marks": 5}]},
    {"title": "Test", "questions": [{**QUESTION, "total_marks": 0}]},
    {"title": "Test", "questions": [QUESTION], "notes": "x" * 1001},
])
def test_an_incomplete_exam_is_refused(client, exam):
    assert client.post("/api/exam/create", json=exam).status_code == 422


def test_characters_that_cannot_be_saved_are_taken_out(school):
    [answer] = school.grade("60\u0000 km/h \U000e0041")
    assert answer["student_answer"] == "60 km/h "


def test_deeply_nested_data_gets_a_short_answer_and_does_not_crash_the_server(client):
    nested = "[" * 200 + "]" * 200
    reply = client.post("/api/exam/create", content=f'{{"title": {nested}}}', headers={"Content-Type": "application/json"})
    assert reply.status_code == 422
    assert "nested too deeply" in reply.text and len(reply.text) < 300


def test_a_visitor_can_use_the_ai_50_times_a_day(school, client):
    address, teacher = school.create()
    school.hand_in(school.start(address), ["60 km/h"])
    grade = f"/api/evaluate/batch/{client.get(f'{address}/results', headers=teacher).json()[0]['session_id']}"
    online = {**teacher, "X-Forwarded-For": "203.0.113.1"}  # on your own laptop, there is no such header and no limit
    assert {client.post(grade, headers=online).status_code for _ in range(50)} == {200}
    assert client.post(grade, headers=online).status_code == 429
    assert client.post(grade, headers={**online, "X-Forwarded-For": "203.0.113.2"}).status_code == 200


@pytest.mark.parametrize("number, route", enumerate(["/api/evaluate/{answer}", "/api/evaluate/batch/{student}", "{exam}/draft-schemes"]))
def test_only_the_teacher_can_use_up_the_50_times(school, client, number, route):
    """A student in the same Wi-Fi counts as the same visitor. So a wrong key or a wrong address must not count."""
    address, teacher = school.create()
    school.hand_in(school.start(address), ["60 km/h"])
    student = client.get(f"{address}/results", headers=teacher).json()[0]
    right = route.format(answer=student["submissions"][0]["id"], student=student["session_id"], exam=address)
    online = {"X-Forwarded-For": f"203.0.113.{10 + number}"}
    for wrong in ["999999", "no-number"]:
        unknown = route.format(answer=wrong, student=wrong, exam=f"/api/exam/{wrong}")
        assert {client.post(unknown, headers={**online, **teacher}).status_code for _ in range(50)} <= {404, 422}
    assert {client.post(right, headers={**online, "X-Teacher-Key": "wrong"}).status_code for _ in range(50)} == {403}
    assert client.post(right, headers={**online, **teacher}).status_code == 200


def test_the_demo_shows_results_without_the_ai(client, ai):
    demo = client.post("/api/demo").json()
    results = client.get(f"/api/exam/{demo['link_uuid']}/results", headers={"X-Teacher-Key": demo["teacher_key"]}).json()
    assert len(results) == 3
    assert any(answer["marks"] is not None for student in results for answer in student["submissions"])
    assert ai.requests == []


def test_an_exam_from_an_older_version_still_works(school, client):
    address, teacher = school.create()
    school.hand_in(school.start(address), ["60 km/h"])
    with engine.begin() as connection:  # the database as it was before the two new features
        connection.execute(text("ALTER TABLE exams DROP COLUMN spelling_counts"))
        connection.execute(text("ALTER TABLE exams DROP COLUMN notes"))
    upgrade_old_database()
    exam = client.get(address, headers=teacher).json()
    assert (exam["spelling_counts"], exam["notes"]) == (False, "")
    school.press_grade(address, teacher)
    assert school.results(address, teacher)[0]["marks"] == 5

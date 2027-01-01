"""The switch "Spelling counts". The AI only lists the misspelled words. The server counts them and cuts the marks."""

import pytest

from conftest import load, photo
from spelling import real_mistakes


@pytest.mark.parametrize("total", [5, 10])
@pytest.mark.parametrize("given", load("spelling.json")["mistakes"], ids=lambda given: f"{given['mistakes']} mistakes")
def test_marks_are_cut_for_many_mistakes(school, ai, given, total):
    ai.misspelled = given["words"]
    [answer] = school.grade(given["answer"], points=(total,), spelling_counts=True)
    cut = total * (0 if given["mistakes"] < 5 else 10 if given["mistakes"] < 10 else 20) // 100
    assert len(answer["spelling"]["mistakes"]) == given["mistakes"]
    assert answer["spelling"]["marks_cut"] == cut
    assert answer["marks"] == total - cut


@pytest.mark.parametrize("wrong, right", [
    ("libary", "library"),  # not in the answer
    ("kumar", "Kumar"),
    ("dont", "don't"),
    ("class room", "classroom"),
    ("well known", "well-known"),
    ("sch", "school"),  # only a part of a word that the AI could not read fully
    ("स्कूल", "school"),
])
def test_what_is_not_a_spelling_mistake(wrong, right):
    assert real_mistakes([{"wrong": wrong, "right": right}], "kumar dont like the well known class room in sch[unclear], स्कूल") == []


def test_a_word_counts_only_once():
    mistakes = [{"wrong": "scool", "right": "school"}, {"wrong": "Scool", "right": "School"}, {"wrong": "skool", "right": "school"}]
    assert len(real_mistakes(mistakes, "My scool is big. Scool is fun. I like skool.")) == 1


FIVE_MISTAKES = {"scool": "school", "libary": "library", "techer": "teacher", "becaus": "because", "lern": "learn"}
TEXT = "My scool has a libary. I like my techer becaus we lern a lot."


def test_spelling_does_not_change_the_marks_for_the_content(school, ai):
    ai.misspelled = FIVE_MISTAKES
    [off] = school.grade(TEXT, points=(10,))
    [on] = school.grade(TEXT, points=(10,), spelling_counts=True)
    first, second = [request for request in ai.requests if request.kind == "answers"]
    assert first.instructions == second.instructions
    assert off["breakdown"] == on["breakdown"]
    assert (off["marks"], on["marks"]) == (10, 9)
    assert off["spelling"] is None


def test_bad_handwriting_does_not_cost_marks(school, ai):
    ai.misspelled = FIVE_MISTAKES
    ai.photo_text = TEXT + " And [unclear] too."
    [answer] = school.grade(photo(), points=(10,), spelling_counts=True)
    assert answer["marks"] is None
    assert "may be reading mistakes" in answer["review_reason"]


@pytest.mark.parametrize("own_rule", ["scheme", "notes"])
def test_nothing_is_cut_twice_if_the_teacher_has_an_own_rule(school, client, ai, own_rule):
    ai.misspelled = FIVE_MISTAKES
    address, teacher = school.create(points=(10,), spelling_counts=True, notes="Cut 1 mark for bad spelling" if own_rule == "notes" else "")
    if own_rule == "scheme":
        question = client.get(address, headers=teacher).json()["questions"][0]
        client.put(f"/api/question/{question['id']}/scheme", headers=teacher, json=[{"criteria_description": "Correct spelling", "marks_allocated": 10}])
    school.hand_in(school.start(address), [TEXT])
    school.press_grade(address, teacher)
    [answer] = school.results(address, teacher)
    assert answer["marks"] == 10
    assert answer["spelling"]["mistakes"] is None


def test_without_a_spelling_check_there_is_no_mark(school, ai):
    ai.change = lambda answer, reply: reply.pop("mistakes", None)
    address, teacher = school.create(spelling_counts=True)
    school.hand_in(school.start(address), [TEXT])
    [problem] = school.press_grade(address, teacher)
    assert "spelling check" in problem["error"]
    assert school.results(address, teacher)[0]["marks"] is None


def test_students_are_told_and_then_the_switch_is_locked(school, client):
    address, teacher = school.create()
    assert client.put(f"{address}/spelling", headers=teacher, json={"spelling_counts": True}).status_code == 200
    assert client.get(address.replace("/exam/", "/student/exam/")).json()["spelling_counts"] is True
    assert school.start(address)["spelling_counts"] is True
    assert client.put(f"{address}/spelling", headers=teacher, json={"spelling_counts": False}).status_code == 409

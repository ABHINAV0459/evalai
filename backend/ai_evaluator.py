import asyncio
import json
import logging
import os
from pathlib import Path

import httpx
from dotenv import load_dotenv
from typing import Any, Dict, List

logger = logging.getLogger(__name__)

# The key lives in backend/.env, which Git ignores. It must never be written in code.
load_dotenv(Path(__file__).with_name(".env"))

SYSTEM_PROMPT = (
    "You are an expert AI educational grader (ZERO-SHOT mode) with vision/OCR. "
    "Given a Question, Total Marks, and Student Answer (text/images), you must: "
    "1. Read all text and images; transcribe handwriting accurately. "
    "2. Create a strict rubric totalling exactly the Total Marks. "
    "3. For EACH rubric criterion, set max_marks (the marks available for that criterion) so they sum to Total Marks. "
    "4. Evaluate the answer against each criterion; award partial credit only for criteria met. "
    "5. Return ONLY valid JSON."
)

OUTPUT_SCHEMA = {
    "type": "object",
    "properties": {
        "total_score": {"type": "integer"},
        "breakdown": {
            "type": "array",
            "items": {
                "type": "object",
                "properties": {
                    "criteria": {"type": "string"},
                    "max_marks": {"type": "integer", "description": "Maximum marks allocated to this criterion"},
                    "marks_awarded": {"type": "integer"},
                    "reasoning": {"type": "string"},
                },
                "required": ["criteria", "max_marks", "marks_awarded", "reasoning"],
            },
        },
    },
    "required": ["total_score", "breakdown"],
}

# gemini-3-flash-preview natively supports interleaved text and images via the REST API.
MODEL_NAME = "gemini-3-flash-preview"

# The key is sent in a header, never in this address, because addresses show up in error messages.
GEMINI_URL = f"https://generativelanguage.googleapis.com/v1beta/models/{MODEL_NAME}:generateContent"

def _get_inline_data(b64_string: str) -> Dict[str, str]:
    """Helper to cleanly extract the mime type and raw base64 data from a Data URI."""
    if not b64_string:
        return None
    try:
        header, data = b64_string.split(",", 1)
        mime_type = header.split(":")[1].split(";")[0]
        return {"mimeType": mime_type, "data": data}
    except Exception:
        return {"mimeType": "image/jpeg", "data": b64_string}

def _get_api_key() -> str:
    """Read the Gemini API key from the environment (loaded from backend/.env)."""
    return os.environ.get("GEMINI_API_KEY", "").strip()


def _build_payload(question_text: str, total_marks: int, student_answer: str, question_image: str = None, student_image: str = None) -> Dict[str, Any]:
    """Build the Gemini API request payload."""
    user_parts = []
    user_parts.append({"text": f"Question: \"{question_text}\"\nTotal Marks: {total_marks}\n"})
    if question_image:
        user_parts.append({"text": "(Reference image for the question):"})
        user_parts.append({"inlineData": _get_inline_data(question_image)})
    user_parts.append({"text": f"\nStudent Answer: \"{student_answer}\"\n"})
    if student_image:
        user_parts.append({"text": "(Student's handwritten/drawn answer):"})
        user_parts.append({"inlineData": _get_inline_data(student_image)})
    user_parts.append({"text": f"\nRespond ONLY with valid JSON matching this schema:\n{json.dumps(OUTPUT_SCHEMA)}"})

    return {
        "system_instruction": {"parts": [{"text": SYSTEM_PROMPT}]},
        "contents": [{"parts": user_parts}],
        "generationConfig": {
            "responseMimeType": "application/json",
            "responseSchema": OUTPUT_SCHEMA,
            "temperature": 0.1,
            "maxOutputTokens": 1024,
        },
    }


def _parse_response(data: Dict, total_marks: int) -> Dict[str, Any]:
    """Parse the Gemini API response into our result format."""
    candidates = data.get("candidates") or []
    if not candidates:
        return {"total_score": 0, "breakdown": [], "error": "No candidates returned."}

    candidate = candidates[0]
    finish_reason = candidate.get("finishReason")
    if finish_reason not in (None, "STOP", "MAX_TOKENS"):
        return {"total_score": 0, "breakdown": [], "error": f"Generation stopped early: {finish_reason}"}

    parts = candidate.get("content", {}).get("parts", [])
    if not parts or "text" not in parts[0]:
        return {"total_score": 0, "breakdown": [], "error": "Empty response from model."}

    try:
        result = json.loads(parts[0]["text"])
    except json.JSONDecodeError:
        logger.error("Failed to parse model JSON: %s", parts[0]["text"][:500])
        return {"total_score": 0, "breakdown": [], "error": "Model returned malformed JSON."}

    total = sum(item.get("marks_awarded", 0) for item in result.get("breakdown", []))
    result["total_score"] = max(0, min(total_marks, total))
    result["error"] = None
    return result


def evaluate_answer(question_text: str, total_marks: int, student_answer: str, question_image: str = None, student_image: str = None) -> Dict[str, Any]:
    """Synchronous single-answer evaluation (legacy compatibility)."""
    if not student_answer.strip() and not student_image:
        return {"total_score": 0, "breakdown": [{"criteria": "Answer", "max_marks": total_marks, "marks_awarded": 0, "reasoning": "Blank answer provided."}], "error": None}

    api_key = _get_api_key()
    if not api_key:
        return {"total_score": 0, "breakdown": [], "error": "Missing API key. Add GEMINI_API_KEY to backend/.env"}

    payload = _build_payload(question_text, total_marks, student_answer, question_image, student_image)

    try:
        import requests
        response = requests.post(GEMINI_URL, headers={"x-goog-api-key": api_key}, json=payload, timeout=30)
        if not response.ok:
            logger.error("Gemini API error %s: %s", response.status_code, response.text[:500])
            return {"total_score": 0, "breakdown": [], "error": f"Google API Error: {response.status_code} — {response.text[:200]}"}
        return _parse_response(response.json(), total_marks)
    except requests.exceptions.Timeout:
        return {"total_score": 0, "breakdown": [], "error": "Google took too long (Timeout)."}
    except Exception as e:
        logger.error("AI Error: %s", str(e))
        return {"total_score": 0, "breakdown": [], "error": f"Backend Error: {str(e)}"}


async def evaluate_answer_async(question_text: str, total_marks: int, student_answer: str, question_image: str = None, student_image: str = None) -> Dict[str, Any]:
    """Async single-answer evaluation using httpx."""
    if not student_answer.strip() and not student_image:
        return {"total_score": 0, "breakdown": [{"criteria": "Answer", "max_marks": total_marks, "marks_awarded": 0, "reasoning": "Blank answer provided."}], "error": None}

    api_key = _get_api_key()
    if not api_key:
        return {"total_score": 0, "breakdown": [], "error": "Missing API Key."}

    payload = _build_payload(question_text, total_marks, student_answer, question_image, student_image)

    try:
        async with httpx.AsyncClient(timeout=30.0) as client:
            response = await client.post(GEMINI_URL, headers={"x-goog-api-key": api_key}, json=payload)
        if response.status_code != 200:
            logger.error("Gemini API error %s: %s", response.status_code, response.text[:500])
            return {"total_score": 0, "breakdown": [], "error": f"Google API Error: {response.status_code}"}
        return _parse_response(response.json(), total_marks)
    except httpx.TimeoutException:
        return {"total_score": 0, "breakdown": [], "error": "Google took too long (Timeout)."}
    except Exception as e:
        logger.error("AI Error: %s", str(e))
        return {"total_score": 0, "breakdown": [], "error": f"Backend Error: {str(e)}"}


async def evaluate_batch_async(items: List[Dict]) -> List[Dict[str, Any]]:
    """Evaluate multiple submissions concurrently for speed."""
    tasks = [
        evaluate_answer_async(
            question_text=item["question_text"],
            total_marks=item["total_marks"],
            student_answer=item["student_answer"],
            question_image=item.get("question_image"),
            student_image=item.get("student_image"),
        )
        for item in items
    ]
    return await asyncio.gather(*tasks)

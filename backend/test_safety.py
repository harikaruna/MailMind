"""Run: pytest test_safety.py   (no models or network needed)"""
import os

os.environ.update(MAILMIND_SECRET="test-secret", DB_PATH="test_cache.db", EXTENSION_ORIGIN="")

import pytest
from fastapi.testclient import TestClient

import ai
import main

client = TestClient(main.app, base_url="http://127.0.0.1")
H = {"X-MailMind-Secret": "test-secret"}


@pytest.fixture
def calls(monkeypatch):
    seen = []
    monkeypatch.setattr(ai, "gemini_enabled", lambda: True)
    monkeypatch.setattr(ai, "ask_gemini", lambda p: seen.append("gemini") or "ok")
    monkeypatch.setattr(ai, "ask_ollama", lambda p, max_tokens, json_mode=False: seen.append("ollama")
                        or '{"category":"work","sentiment":"angry","summary":"s","reply_needed":"false"}')
    client.delete("/cache", headers=H)
    return seen


@pytest.mark.parametrize("path,payload", [
    ("/draft", {"subject": "Your OTP", "body": "482913"}),
    ("/draft", {"body": "hi\nOn Monday Sam wrote:\nmy password is abc"}),
    ("/rewrite", {"text": "Thanks, noted.", "context": "Your bank statement"}),
    ("/analyze", {"body": "Your code is 482913"}),
])
def test_sensitive_never_reaches_gemini(calls, path, payload):
    assert client.post(path, json=payload, headers=H).status_code == 200
    assert calls == ["ollama"]


def test_ordinary_draft_can_use_gemini(calls):
    client.post("/draft", json={"body": "Lunch on Friday?"}, headers=H)
    assert calls == ["gemini"]


def test_parsing_and_cache(calls):
    for _ in range(2):
        r = client.post("/analyze", json={"body": "This is late again"}, headers=H).json()
    assert (r["sentiment"], r["reply_needed"], calls) == ("negative", False, ["ollama"])
    assert client.delete("/cache", headers=H).json() == {"cleared": 1}


def test_secret_host_and_validation():
    assert client.get("/health").status_code == 401
    assert client.get("/health", headers={**H, "host": "evil.example"}).status_code == 400
    assert client.post("/analyze", json={}, headers=H).json()["error"]["code"] == "INVALID_INPUT"


def test_word_boundaries():
    assert not ai.is_sensitive("carbon footprint, classname, embankment, shopping")
    assert ai.is_sensitive("OTPs")


def test_sensitive_note_stays_local(calls):
    client.post("/draft", json={"body": "Lunch?", "note": "my bank is closed", "decision": "Yes"}, headers=H)
    assert calls == ["ollama"]


def test_meeting_validation():
    good = {"title": "Sync", "date": "2027-01-05", "time": "15:00"}
    assert main.parse_meeting(good)["date"] == "2027-01-05"
    assert main.parse_meeting({"title": "x", "date": "Friday", "time": "soon"}) is None

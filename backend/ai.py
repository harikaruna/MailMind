"""
ai.py - AI layer for MailMind
- classify / priority -> local Ollama
- summarize / draft   -> Gemini, with fallback to Ollama if Gemini fails
- Results cached in SQLite so the same email is never processed twice
"""
import hashlib
import os
import random
import sqlite3
import threading
import time
from pathlib import Path

from dotenv import load_dotenv

BASE_DIR = Path(__file__).resolve().parent
load_dotenv(BASE_DIR / ".env")

GEMINI_MODEL = os.getenv("GEMINI_MODEL", "gemini-2.5-flash").strip()
OLLAMA_MODEL = os.getenv("OLLAMA_MODEL", "llama3.2:3b").strip()
DB_PATH = Path(os.getenv("DB_PATH", str(BASE_DIR / "mailmind.db")))
if not DB_PATH.is_absolute():
    DB_PATH = BASE_DIR / DB_PATH

LOCAL_TASKS = {"classify", "priority"}

# Emails containing these words stay on your laptop (local model only)
SENSITIVE_WORDS = [
    "password",
    "otp",
    "one-time",
    "bank",
    "account number",
    "ssn",
    "aadhaar",
    "aadhar",
    "pan card",
    "credit card",
    "cvv",
]

# ---------- Cache ----------
_db_lock = threading.Lock()
_db = sqlite3.connect(str(DB_PATH), check_same_thread=False, timeout=30.0)
_db.execute("PRAGMA journal_mode=WAL;")
_db.execute("CREATE TABLE IF NOT EXISTS cache (key TEXT PRIMARY KEY, result TEXT)")
_db.commit()


def _cache_get(key: str):
    with _db_lock:
        row = _db.execute("SELECT result FROM cache WHERE key=?", (key,)).fetchone()
        return row[0] if row else None


def _cache_set(key: str, result: str) -> None:
    with _db_lock:
        _db.execute("INSERT OR REPLACE INTO cache VALUES (?, ?)", (key, result))
        _db.commit()


# ---------- Gemini ----------
_gemini_client = None
_gemini_lock = threading.Lock()


def _get_gemini():
    global _gemini_client
    api_key = os.getenv("GEMINI_API_KEY", "").strip()
    if not api_key:
        raise RuntimeError("GEMINI_API_KEY is not configured")
    with _gemini_lock:
        if _gemini_client is None:
            from google import genai
            _gemini_client = genai.Client(api_key=api_key)
    return _gemini_client


def ask_gemini(prompt: str, max_tokens: int = 300, tries: int = 4) -> str:
    from google.genai import types

    client = _get_gemini()
    for i in range(tries):
        try:
            r = client.models.generate_content(
                model=GEMINI_MODEL,
                contents=prompt,
                config=types.GenerateContentConfig(max_output_tokens=max_tokens),
            )
            return (r.text or "").strip()
        except Exception as e:
            if "429" in str(e) and i < tries - 1:
                time.sleep(2**i + random.random())
                continue
            raise


# ---------- Ollama (local) ----------
def ask_ollama(prompt: str, max_tokens: int = 300) -> str:
    import ollama

    r = ollama.chat(
        model=OLLAMA_MODEL,
        messages=[{"role": "user", "content": prompt}],
        options={"num_predict": max_tokens},
    )
    return (r["message"]["content"] or "").strip()


# ---------- Router ----------
def is_sensitive(text: str) -> bool:
    t = (text or "").lower()
    return any(w in t for w in SENSITIVE_WORDS)


def ask(task: str, prompt: str, max_tokens: int = 300) -> str:
    """task: 'classify' | 'priority' | 'summarize' | 'draft'"""
    key = hashlib.sha256(f"{task}|{prompt}".encode("utf-8")).hexdigest()
    cached = _cache_get(key)
    if cached is not None:
        return cached

    if task in LOCAL_TASKS or is_sensitive(prompt):
        result = ask_ollama(prompt, max_tokens)
    else:
        try:
            result = ask_gemini(prompt, max_tokens)
        except Exception as e:
            print(f"[warn] Gemini failed ({str(e)[:80]}); using local model")
            result = ask_ollama(prompt, max_tokens)

    _cache_set(key, result)
    return result
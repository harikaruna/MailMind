"""All model calls go through generate(), so the privacy rule lives in one place."""
import os
import re
from pathlib import Path

from dotenv import load_dotenv

load_dotenv(Path(__file__).resolve().parent / ".env")

OLLAMA_MODEL = os.getenv("OLLAMA_MODEL", "qwen2.5:1.5b").strip()
OLLAMA_TIMEOUT = float(os.getenv("OLLAMA_TIMEOUT", "120"))
GEMINI_MODEL = os.getenv("GEMINI_MODEL", "gemini-3.5-flash-lite").strip()
ALLOW_GEMINI = os.getenv("ALLOW_GEMINI", "false").strip().lower() == "true"

# A keyword filter cannot catch everything. ALLOW_GEMINI=false is the only full guarantee.
_SENSITIVE = re.compile(
    r"\b(?:passwords?|passcodes?|otps?|one[- ]time|verification code|security code|login code|"
    r"bank|banking|account (?:number|no)|a/c|ifsc|upi|ssn|aadhaa?r|pan (?:card|number)|passport|"
    r"(?:credit|debit) card|cvv|pin|salary|payslips?|medical|diagnosis|confidential)\b"
    r"|\bcode\b\W{0,5}(?:is\W+)?\d{4,8}\b",
    re.IGNORECASE,
)


def is_sensitive(*parts: str) -> bool:
    return bool(_SENSITIVE.search(" ".join(p or "" for p in parts)))


def gemini_enabled() -> bool:
    return ALLOW_GEMINI and bool(os.getenv("GEMINI_API_KEY", "").strip())


def ask_ollama(prompt: str, max_tokens: int, json_mode: bool = False) -> str:
    import ollama

    kwargs = {
        "model": OLLAMA_MODEL,
        "messages": [{"role": "user", "content": prompt}],
        "keep_alive": "30m",
        "options": {"num_predict": max_tokens, "num_ctx": 4096, "temperature": 0.1},
    }
    if json_mode:
        kwargs["format"] = "json"
    reply = ollama.Client(timeout=OLLAMA_TIMEOUT).chat(**kwargs)
    text = (reply["message"]["content"] or "").strip()
    if not text:
        raise RuntimeError("Local model returned an empty answer")
    return text


def ask_gemini(prompt: str) -> str:
    from google import genai
    from google.genai import types

    client = genai.Client(
        api_key=os.getenv("GEMINI_API_KEY", "").strip(),
        http_options=types.HttpOptions(timeout=30_000),
    )
    # Generous cap: thinking tokens count against it. Length is controlled by the prompt.
    r = client.models.generate_content(
        model=GEMINI_MODEL,
        contents=prompt,
        config=types.GenerateContentConfig(max_output_tokens=2048),
    )
    text = (r.text or "").strip()
    finish = str(r.candidates[0].finish_reason) if r.candidates else ""
    if not text or "MAX_TOKENS" in finish:
        raise RuntimeError("Gemini returned an empty or cut-off answer")
    return text


def generate(prompt: str, *, sensitive: bool, max_tokens: int) -> tuple[str, str]:
    """Returns (text, engine). Sensitive content never reaches Gemini."""
    if not sensitive and gemini_enabled():
        try:
            return ask_gemini(prompt), "gemini"
        except Exception as exc:
            print(f"[warn] Gemini failed ({type(exc).__name__}); using local model")
    return ask_ollama(prompt, max_tokens), "ollama"


def ollama_reachable() -> bool:
    try:
        import ollama

        ollama.Client(timeout=5).list()
        return True
    except Exception:
        return False

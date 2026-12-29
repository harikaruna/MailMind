# MailMind — AI Email Assistant (Chrome Extension)

**MailMind** is a lightweight, **100% client-side Chrome Extension** that lives in your browser's side panel. It summarizes unread Gmail threads, detects sentiment/intent/meetings, drafts and rewrites replies, and syncs directly with **Google Tasks** and **Google Calendar**—with **no backend server required**.

Switch seamlessly between **Google Gemini (Cloud)** and **Ollama (Local)** right from the extension's Settings page.

---

## Features

- **Unread Mail Summary & Daily Briefing:** Fetches unread Gmail messages, categorizes them dynamically, flags urgency/reply-needed status, and generates a grouped briefing (`Action needed`, `Deadlines & recruiting`, `FYI`).
- **One-Click Reply Drafting & Rewriting:** Pick a decision chip or add a quick note, choose a tone (`friendly`, `formal`, `short`, `firm`), rewrite drafts in place, copy, or insert directly into Gmail.
- **Two-Way Google Tasks Sync:** Extract action items from emails, set due dates/times with quick presets (`Today`, `Tomorrow`, `+3d`), and deduplicate synced tasks so they never appear twice.
- **Meetings & Google Calendar Sync:** Automatically detect meetings from emails, adjust date/time, and push events directly to your primary Google Calendar with local timezone accuracy.
- **Configurable AI Provider:** Switch between **Gemini** (API key + model name) and **Ollama** (local URL + model name) directly in **Settings**.
- **Dark & Light Themes:** Built-in theme toggle with accessible date/time picker icons.
- **Local Caching:** Caches non-sensitive analysis results in `chrome.storage.local` (7-day TTL) to save API calls and speed up repeat views.

---

## Advantages of the Client-Side Architecture

- **Zero Backend Setup:** No Python, FastAPI, Docker, or background servers to start and maintain—everything runs inside Chrome.
- **Privacy Flexibility:** Run **Ollama locally** on your machine so sensitive emails never leave your device, or use **Gemini** for fast cloud inference.
- **Direct Google Integration:** Uses `chrome.identity` OAuth directly against Gmail, Calendar, and Tasks APIs.
- **Portable & Lightweight:** Plain HTML, CSS, and ES modules—no bundler or `npm install` step required.

---

## Tech Stack

- **Platform:** Chrome Extensions **Manifest V3** (Side Panel API, Service Worker, Content Script)
- **Frontend:** Vanilla JavaScript (ES Modules), HTML5, CSS3 (CSS custom properties for Dark/Light themes)
- **Google APIs:**
  - `chrome.identity` (OAuth 2.0)
  - Gmail API v1
  - Google Calendar API v3
  - Google Tasks API v1
- **AI Providers:**
  - **Google Gemini** (`generativelanguage.googleapis.com` REST API, JSON mode)
  - **Ollama** (`http://127.0.0.1:11434/api/generate` local REST API)
- **Storage:** `chrome.storage.local` (settings, tasks, meetings, AI cache) & `chrome.storage.session` (active summary state)

---

## Project Structure

```text
MailMind Extension/
├── extension/
│   ├── icons/            # Extension icons
│   ├── api.js            # Direct Gemini / Ollama REST calls & local caching
│   ├── app.js            # Side panel UI, state management & screens
│   ├── background.js     # Service worker
│   ├── content.js        # Gmail DOM reader & reply inserter
│   ├── google.js         # OAuth, Gmail, Calendar & Tasks API helpers
│   ├── manifest.json     # Manifest V3 config & permissions
│   ├── sidepanel.css     # Dark/Light theme styling
│   ├── sidepanel.html    # Side panel entry point
│   └── sidepanel.js      # Side panel bootstrap
├── .gitignore
└── README.md
# MailMind Setup Guide

Follow this step-by-step guide to run **MailMind** in Chrome directly from your own GitHub fork—with **no backend server required**.

---

## Prerequisites

- **Google Chrome** (or a Chromium-based browser that supports the Side Panel API)
- A **Google account** (for Gmail, Calendar, and Tasks)
- **Git** installed on your computer (optional—you can also download the ZIP from GitHub)
- **One AI provider:**
  - **Gemini (Cloud):** A free API key from [Google AI Studio](https://aistudio.google.com/), **or**
  - **Ollama (Local):** [Ollama](https://ollama.com/) installed locally

---

## Step 1: Fork & Clone the Repository

1. Open the MailMind repository on GitHub and click **Fork** in the top-right corner to create your own copy.
2. Clone **your fork** locally:
   ```bash
   git clone https://github.com/<your-username>/MailMind-Extension.git
   cd MailMind-Extension
   ```
   *(If you don't use Git, click **Code → Download ZIP** on your fork and extract it.)*

---

## Step 2: Load the Extension in Chrome

1. Open Chrome and navigate to:
   ```text
   chrome://extensions
   ```
2. Toggle **Developer mode** ON (top-right corner).
3. Click **Load unpacked**.
4. Select the **`extension/`** folder inside your cloned repository (do **not** select the root folder).
5. Copy the generated **Extension ID** shown on the MailMind card (you will need this if configuring your own Google OAuth client).
6. Click the puzzle-piece icon in the Chrome toolbar and **pin MailMind** for quick access.

---

## Step 3: Configure Google OAuth (Gmail, Calendar & Tasks)

### Option A: Use the existing OAuth client
1. Click the **MailMind** icon to open the side panel.
2. Click the **Settings** gear icon → **Google account** → **Connect**.
3. Sign in and grant permissions for Gmail, Calendar, and Tasks.

### Option B: Use your own Google Cloud OAuth Client ID (Recommended for forks)
Because Chrome assigns a unique Extension ID to unpacked extensions loaded from different folders, forks typically need their own OAuth client:

1. Go to the [Google Cloud Console](https://console.cloud.google.com/) and create (or select) a project.
2. Enable the following APIs under **APIs & Services → Library**:
   - **Gmail API**
   - **Google Calendar API**
   - **Google Tasks API**
3. Configure the **OAuth consent screen** (set as **External**, add your Gmail address as a **Test user**).
4. Go to **APIs & Services → Credentials → Create Credentials → OAuth client ID**:
   - **Application type:** `Chrome Extension`
   - **Item ID:** Paste your Extension ID from `chrome://extensions`
5. Copy the generated **Client ID**.
6. Open `extension/manifest.json` and replace `oauth2.client_id` with your Client ID.
7. Go back to `chrome://extensions` and click **↻ Reload** on **MailMind**.
8. Open **MailMind → Settings → Google account → Connect**.

---

## Step 4: Configure Your AI Provider

Open **MailMind → Settings → AI provider** and choose either **Gemini** or **Ollama**.

### Option A: Gemini (Cloud — Zero local apps)
1. Get an API key from [Google AI Studio](https://aistudio.google.com/).
2. Select **Gemini** in **Settings**.
3. Paste your **Gemini API key**.
4. Set the **Gemini model** (default: `gemini-2.5-flash`).
5. Click **Save AI settings**, then **Check setup**.

### Option B: Ollama (Local — Offline & private)
1. Install [Ollama](https://ollama.com/) and pull a model:
   ```bash
   ollama pull qwen2.5:1.5b
   ```
   *(Tip: `qwen2.5:1.5b` is fast and lightweight for quick summaries. Larger or reasoning models like `llama3.2:3b` or `qwen3.5:4b` also work—MailMind automatically disables extended thinking via `think: false` where supported—though larger models take longer per email.)*
2. Allow Chrome extensions to access Ollama (prevents `403 Forbidden` errors):
   - **Windows:**
     1. Open **Start** → **Edit the system environment variables** → **Environment Variables**.
     2. Under **User variables**, click **New**:
        - **Variable name:** `OLLAMA_ORIGINS`
        - **Variable value:** `chrome-extension://*`
          *(For stricter security, use `chrome-extension://<YOUR_EXTENSION_ID>` from `chrome://extensions`.)*
     3. Click **OK** to save.
     4. Right-click **Ollama** in the system tray → **Quit Ollama**, then reopen Ollama.
   - **macOS / Linux:**
     ```bash
     OLLAMA_ORIGINS="chrome-extension://*" ollama serve
     ```
3. In **MailMind → Settings**, select **Ollama**.
4. Enter:
   - **Ollama URL:** `http://127.0.0.1:11434`
   - **Ollama model:** `qwen2.5:1.5b` (or whichever model you pulled)
5. Click **Check setup** to verify Ollama is reachable and the model is pulled, then click **Save AI settings**. *(**Check setup** tests the values currently shown in the form; remember to click **Save AI settings** to persist them.)*

---

## Troubleshooting

| Issue | Fix |
| :--- | :--- |
| **Ollama blocked the request (403)** | Confirm `OLLAMA_ORIGINS=chrome-extension://*` (or your exact `chrome-extension://<ID>`) is set, then **fully quit and restart** Ollama (or run `Get-Process ollama \| Stop-Process -Force` in PowerShell before relaunching). |
| **Ollama unreachable** | Make sure Ollama is running and the URL in Settings is `http://127.0.0.1:11434`. |
| **"model is not pulled" / 404 model not found** | Run `ollama pull <model-name>` in your terminal (for example `ollama pull qwen2.5:1.5b`), then click **Check setup** again. |
| **Request timed out / slow summary** | Local requests time out after 120s. Try a smaller model like `qwen2.5:1.5b` for batch unread summaries. |
| **Google sign-in fails / OAuth mismatch** | Make sure your Extension ID in `chrome://extensions` matches the Item ID in your Google Cloud OAuth client (`extension/manifest.json`). |
| **UI or code changes not showing** | Click **↻ Reload** on MailMind in `chrome://extensions`, then refresh your Gmail tab. |
| **No open email found** | Reload your Gmail tab after loading or reloading the extension. |

---

## Security & Privacy Notes

- Your **Gemini API key** is stored locally inside `chrome.storage.local` in your Chrome profile. Never commit API keys to Git.
- Emails containing sensitive patterns (OTPs, verification codes, PINs, CVVs, passcodes) are excluded from both the persistent analysis cache (`chrome.storage.local`) and the active session cache (`chrome.storage.session`), and matched codes are redacted from stored summaries.
- You can clear cached summaries or local tasks/meetings anytime from **Settings → Your data**.
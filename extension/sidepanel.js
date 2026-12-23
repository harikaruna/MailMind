const API = "http://127.0.0.1:8000";
const $ = (id) => document.getElementById(id);

let email = { subject: "", sender: "", url: "" };
let sentiment = "neutral";
let version = 0;      // bumps when the email changes, so late answers are dropped
let draftUrl = "";    // which Gmail thread the draft belongs to

function setStatus(message, isError = false) {
  $("status").textContent = message;
  $("status").className = isError ? "error" : "";
  $("status").hidden = !message;
}

function resetAnalysis() {
  version++;
  sentiment = "neutral";
  $("result").hidden = true;
}

function showEmail(next) {
  if (next && next.url === email.url && next.body === $("body").value) return;
  resetAnalysis();
  email = next || { subject: "", sender: "", url: "" };
  $("body").value = next?.body || "";
  $("draft").value = "";
  draftUrl = "";
  $("meta").textContent = next ? [next.subject, next.sender, next.date].filter(Boolean).join(" · ") : "No email open.";
  setStatus("");
}

async function gmailTab() {
  const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
  return tab?.url?.startsWith("https://mail.google.com/") ? tab : null;
}

async function readGmail() {
  const tab = await gmailTab();
  if (!tab) return setStatus("Open an email in Gmail first.", true);
  try {
    const res = await chrome.tabs.sendMessage(tab.id, { type: "GET_EMAIL" });
    showEmail(res.email);
    if (!res.email) setStatus("No open email found.", true);
  } catch {
    setStatus("Reload the Gmail tab and try again.", true);
  }
}

async function api(path, method = "GET", body) {
  const { secret } = await chrome.storage.local.get("secret");
  if (!secret) throw new Error("Save your secret under Settings first.");
  let res;
  try {
    res = await fetch(API + path, {
      method,
      headers: { "Content-Type": "application/json", "X-MailMind-Secret": secret },
      body: body && JSON.stringify(body),
      signal: AbortSignal.timeout(180000)
    });
  } catch (err) {
    throw new Error(err.name === "TimeoutError" ? "Model took too long, try again." : "Start the backend.");
  }
  const data = await res.json().catch(() => null);
  if (!res.ok || !data) throw new Error(data?.error?.message || `Bad response (HTTP ${res.status}).`);
  return data;
}

async function run(label, task) {
  const buttons = document.querySelectorAll("button");
  buttons.forEach((b) => (b.disabled = true));
  setStatus(label);
  const started = version;
  try {
    const done = await task(() => started === version);
    setStatus(started === version ? done || "" : "Email changed, result discarded.");
  } catch (err) {
    setStatus(err.message, true);
  } finally {
    buttons.forEach((b) => (b.disabled = false));
  }
}

const emailPayload = () => ({ subject: email.subject, sender: email.sender, body: $("body").value.trim() });

$("analyzeBtn").onclick = () => {
  if (!$("body").value.trim()) return setStatus("Open or paste an email first.", true);
  run("Analyzing...", async (current) => {
    const r = await api("/analyze", "POST", emailPayload());
    if (!current()) return;
    sentiment = r.sentiment;
    $("badge").textContent = r.sentiment;
    $("badge").className = `badge ${r.sentiment}`;
    $("category").textContent = r.category;
    $("summary").textContent = r.summary;
    $("replyFlag").textContent = `Reply needed: ${r.reply_needed ? "yes" : "no"}`;
    $("actions").replaceChildren(...r.action_items.map((text) => {
      const li = document.createElement("li");
      li.textContent = text;
      return li;
    }));
    $("result").hidden = false;
  });
};

$("draftBtn").onclick = () => {
  if (!$("body").value.trim()) return setStatus("Open or paste an email first.", true);
  run("Writing reply...", async (current) => {
    const r = await api("/draft", "POST", { ...emailPayload(), sentiment, style: $("style").value });
    if (!current()) return;
    $("draft").value = r.reply_text;
    draftUrl = email.url;
    return `Draft ready (${r.engine}). Check it before inserting.`;
  });
};

$("rewriteBtn").onclick = () => {
  const text = $("draft").value.trim();
  if (!text) return setStatus("Type text in the draft box first.", true);
  run("Rewriting...", async (current) => {
    const context = `${email.subject}\n${email.sender}\n${$("body").value}`;
    const r = await api("/rewrite", "POST", { text, context, target_tone: $("style").value });
    if (!current()) return;
    $("draft").value = r.rewritten_text;
    return `Rewritten (${r.engine}).`;
  });
};

$("insertBtn").onclick = async () => {
  const text = $("draft").value.trim();
  const tab = await gmailTab();
  if (!text || !tab) return setStatus("Need a draft and an open Gmail email.", true);
  try {
    const res = await chrome.tabs.sendMessage(tab.id, { type: "INSERT_REPLY", text, url: draftUrl || email.url });
    setStatus(res.ok ? "Inserted. Review it, then send it yourself." : res.error, !res.ok);
  } catch {
    setStatus("Reload the Gmail tab and try again.", true);
  }
};

$("pullBtn").onclick = readGmail;

// Pasted or edited text is no longer tied to the old sender or sentiment
$("body").oninput = () => {
  resetAnalysis();
  email = { subject: "", sender: "", url: email.url };
  $("meta").textContent = "Edited or pasted text";
};

chrome.runtime.onMessage.addListener((message, sender) => {
  if (message?.type === "EMAIL_CHANGED" && sender.tab?.active) {
    chrome.windows.getCurrent().then((w) => w.id === sender.tab.windowId && showEmail(message.email));
  }
});

$("saveBtn").onclick = async () => {
  await chrome.storage.local.set({ secret: $("secret").value.trim() });
  setStatus("Secret saved.");
};

$("healthBtn").onclick = () => run("Checking...", async () => {
  const r = await api("/health");
  return `Backend OK. Ollama: ${r.ollama_reachable ? "up" : "DOWN"}. Gemini: ${r.gemini_enabled ? "on" : "off"}.`;
});

$("clearBtn").onclick = () => run("Clearing...", async () => {
  const r = await api("/cache", "DELETE");
  $("result").hidden = true;
  $("draft").value = "";
  return `Cleared ${r.cleared} cached result(s).`;
});

chrome.storage.local.get("secret").then(({ secret }) => {
  $("secret").value = secret || "";
  $("settings").open = !secret;
});
gmailTab().then((tab) => tab && readGmail());

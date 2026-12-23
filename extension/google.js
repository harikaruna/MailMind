// Read-only Gmail and Calendar access. Reading a message here does not mark it as read.
const GMAIL = "https://gmail.googleapis.com/gmail/v1/users/me";

async function token(interactive) {
  try {
    const result = await chrome.identity.getAuthToken({ interactive });
    return result?.token || result;
  } catch (err) {
    throw new Error(`Connect your Google account in Settings. (${err.message})`);
  }
}

async function get(url, retry = true) {
  const t = await token(false);
  const res = await fetch(url, { headers: { Authorization: `Bearer ${t}` } });
  if (res.status === 401 && retry) {
    await chrome.identity.removeCachedAuthToken({ token: t });
    return get(url, false);
  }
  const data = await res.json().catch(() => null);
  if (!res.ok) throw new Error(data?.error?.message || `Google error ${res.status}`);
  return data;
}

export async function connect() {
  await token(true);
  const email = (await get(`${GMAIL}/profile`)).emailAddress;
  const user = await get("https://www.googleapis.com/oauth2/v3/userinfo").catch(() => ({}));
  return { email, name: user.given_name || user.name || "" };
}

export async function disconnect() {
  const t = await token(false).catch(() => null);
  if (!t) return;
  await fetch(`https://oauth2.googleapis.com/revoke?token=${encodeURIComponent(t)}`, { method: "POST" });
  await chrome.identity.removeCachedAuthToken({ token: t });
}

function decode(data) {
  const bytes = atob(data.replace(/-/g, "+").replace(/_/g, "/"));
  return new TextDecoder().decode(Uint8Array.from(bytes, (c) => c.charCodeAt(0)));
}

function findPart(part, type) {
  if (part.mimeType === type && part.body?.data) return decode(part.body.data);
  for (const child of part.parts || []) {
    const found = findPart(child, type);
    if (found) return found;
  }
  return "";
}

function bodyText(payload) {
  const plain = findPart(payload, "text/plain");
  if (plain.trim()) return plain;
  // DOMParser runs no scripts and loads no images
  const doc = new DOMParser().parseFromString(findPart(payload, "text/html"), "text/html");
  doc.querySelectorAll("style, script").forEach((n) => n.remove());
  doc.querySelectorAll("br, p, div, tr, li").forEach((n) => n.append("\n"));
  return (doc.body?.textContent || "").replace(/[ \t]+/g, " ").replace(/\n\s*\n+/g, "\n");
}

export async function listUnread(max) {
  const q = encodeURIComponent("is:unread in:inbox");
  const data = await get(`${GMAIL}/messages?q=${q}&maxResults=${max}`);
  return data.messages || [];
}

export async function getMessage(id) {
  const m = await get(`${GMAIL}/messages/${id}?format=full`);
  const header = (name) => m.payload.headers.find((h) => h.name.toLowerCase() === name)?.value || "";
  return {
    id,
    threadId: m.threadId,
    subject: header("subject") || "(no subject)",
    sender: header("from"),
    date: header("date"),
    body: (bodyText(m.payload).trim() || m.snippet || "(empty email)").slice(0, 20000)
  };
}

export async function upcomingEvents(days = 14) {
  const params = new URLSearchParams({
    timeMin: new Date().toISOString(),
    timeMax: new Date(Date.now() + days * 86400000).toISOString(),
    singleEvents: "true", orderBy: "startTime", maxResults: "50"
  });
  const data = await get(`https://www.googleapis.com/calendar/v3/calendars/primary/events?${params}`);
  return data.items || [];
}

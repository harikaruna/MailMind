const getAuthToken = (interactive) =>
  new Promise((resolve, reject) => {
    chrome.identity.getAuthToken({ interactive }, (token) => {
      if (chrome.runtime.lastError || !token) {
        reject(new Error(chrome.runtime.lastError?.message || "Google sign-in failed."));
      } else {
        resolve(token);
      }
    });
  });

export async function getToken(interactive = false) {
  try {
    return await getAuthToken(false);
  } catch {
    if (!interactive) return "";
    return getAuthToken(true);
  }
}

async function gfetch(url, init = {}) {
  const token = await getToken(false);
  if (!token) throw new Error("Connect your Google account in Settings first.");
  const res = await fetch(url, {
    ...init,
    headers: { Authorization: `Bearer ${token}`, ...(init.headers || {}) }
  });
  if (!res.ok) {
    const err = await res.json().catch(() => null);
    throw new Error(err?.error?.message || `Google API error (${res.status})`);
  }
  return res.status === 204 ? null : res.json();
}

export async function connect() {
  await getAuthToken(true);
  const info = await gfetch("https://www.googleapis.com/oauth2/v3/userinfo");
  return { email: info.email || "", name: info.name || "" };
}

export async function disconnect() {
  const token = await getToken(false);
  if (!token) return;
  await fetch(`https://oauth2.revoke?token=${encodeURIComponent(token)}`, { method: "POST" }).catch(() => null);
  await new Promise((resolve) => chrome.identity.removeCachedAuthToken({ token }, resolve));
}

export async function listUnread(maxResults = 15) {
  const data = await gfetch(
    `https://gmail.googleapis.com/gmail/v1/users/me/messages?q=${encodeURIComponent("is:unread")}&maxResults=${maxResults}`
  );
  return data.messages || [];
}

const header = (headers, name) => headers?.find((h) => h.name.toLowerCase() === name.toLowerCase())?.value || "";

function decodeBody(payload) {
  const part = payload?.parts?.find((p) => p.mimeType === "text/plain" && p.body?.data)
    || payload?.parts?.find((p) => p.mimeType === "text/html" && p.body?.data)
    || payload;
  const raw = part?.body?.data;
  if (!raw) return "";
  const b64 = raw.replace(/-/g, "+").replace(/_/g, "/");
  const bytes = Uint8Array.from(atob(b64), (c) => c.charCodeAt(0));
  const text = new TextDecoder("utf-8").decode(bytes);
  return text.replace(/<[^>]+>/g, " ").replace(/\s+/g, " ").trim();
}

export async function getMessage(id) {
  const msg = await gfetch(`https://gmail.googleapis.com/gmail/v1/users/me/messages/${encodeURIComponent(id)}?format=full`);
  const headers = msg.payload?.headers || [];
  const labels = msg.labelIds || [];
  const subject = header(headers, "Subject") || "(no subject)";
  const sender = header(headers, "From");
  const date = header(headers, "Date");
  const body = decodeBody(msg.payload) || msg.snippet || "";
  return {
    id: msg.id,
    threadId: msg.threadId,
    subject,
    sender,
    date,
    body,
    starred: labels.includes("STARRED"),
    unread: labels.includes("UNREAD"),
    archived: !labels.includes("INBOX")
  };
}

export async function modifyLabels(id, { addLabelIds = [], removeLabelIds = [] }) {
  return gfetch(`https://gmail.googleapis.com/gmail/v1/users/me/messages/${encodeURIComponent(id)}/modify`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ addLabelIds, removeLabelIds })
  });
}

export async function upcomingEvents() {
  const now = new Date().toISOString();
  const max = new Date(Date.now() + 14 * 86400000).toISOString();
  const params = new URLSearchParams({
    timeMin: now,
    timeMax: max,
    singleEvents: "true",
    orderBy: "startTime",
    maxResults: "20"
  });
  const data = await gfetch(`https://www.googleapis.com/calendar/v3/calendars/primary/events?${params}`);
  return data.items || [];
}

function formatLocalDateTime(dateStr, timeStr, addMinutes = 0) {
  const [y, m, d] = dateStr.split("-").map(Number);
  const [hh, mm] = (timeStr || "09:00").split(":").map(Number);
  const dt = new Date(y, (m || 1) - 1, d || 1, hh || 0, mm || 0, 0);
  if (addMinutes) dt.setMinutes(dt.getMinutes() + addMinutes);
  const pad = (n) => String(n).padStart(2, "0");
  return `${dt.getFullYear()}-${pad(dt.getMonth() + 1)}-${pad(dt.getDate())}T${pad(dt.getHours())}:${pad(dt.getMinutes())}:${pad(dt.getSeconds())}`;
}

export async function createCalendarEvent(meeting) {
  const tz = Intl.DateTimeFormat().resolvedOptions().timeZone || "UTC";
  const durationMins = Number(meeting.duration) || 60;
  const payload = meeting.time
    ? {
        summary: meeting.title,
        location: meeting.location || undefined,
        description: meeting.source ? `From MailMind: ${meeting.source}` : undefined,
        start: { dateTime: formatLocalDateTime(meeting.date, meeting.time, 0), timeZone: tz },
        end: { dateTime: formatLocalDateTime(meeting.date, meeting.time, durationMins), timeZone: tz }
      }
    : {
        summary: meeting.title,
        location: meeting.location || undefined,
        description: meeting.source ? `From MailMind: ${meeting.source}` : undefined,
        start: { date: meeting.date },
        end: { date: meeting.date }
      };
  return gfetch("https://www.googleapis.com/calendar/v3/calendars/primary/events", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(payload)
  });
}

export async function listGoogleTasks() {
  const data = await gfetch(
    "https://tasks.googleapis.com/tasks/v1/lists/@default/tasks?showCompleted=false&maxResults=50"
  );
  return data.items || [];
}

export async function createGoogleTask(task) {
  const noteParts = [
    task.time ? `Time: ${task.time}` : "",
    task.source ? `From email: ${task.source}` : ""
  ].filter(Boolean);
  const payload = {
    title: task.title,
    notes: noteParts.join(" · ") || undefined,
    due: task.date ? `${task.date}T00:00:00.000Z` : undefined
  };
  return gfetch("https://tasks.googleapis.com/tasks/v1/lists/@default/tasks", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(payload)
  });
}

export async function updateGoogleTask(taskId, patch) {
  return gfetch(`https://tasks.googleapis.com/tasks/v1/lists/@default/tasks/${encodeURIComponent(taskId)}`, {
    method: "PATCH",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(patch)
  });
}

export async function deleteGoogleTask(taskId) {
  return gfetch(`https://tasks.googleapis.com/tasks/v1/lists/@default/tasks/${encodeURIComponent(taskId)}`, {
    method: "DELETE"
  });
}
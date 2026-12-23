import { api } from "./api.js";
import * as google from "./google.js";

const view = document.getElementById("view");
const toastEl = document.getElementById("toast");

// ---------- helpers ----------
// Every dynamic value goes in as text, never as HTML.
function h(tag, props = {}, ...children) {
  const el = document.createElement(tag);
  for (const [key, value] of Object.entries(props)) {
    if (key.startsWith("on")) el.addEventListener(key.slice(2), value);
    else if (key in el) el[key] = value;
    else el.setAttribute(key, value);
  }
  el.append(...children.flat().filter((c) => c !== null && c !== undefined && c !== false));
  return el;
}

const ICONS = {
  tasks: "M9 6h11M9 12h11M9 18h11M4 6l1 1 2-2M4 12l1 1 2-2M4 18l1 1 2-2",
  summary: "M4 6h16v12H4zM4 7l8 6 8-6",
  meetings: "M4 6h16v14H4zM4 10h16M8 3v4M16 3v4"
};
function icon(name) {
  const ns = "http://www.w3.org/2000/svg";
  const svg = document.createElementNS(ns, "svg");
  svg.setAttribute("viewBox", "0 0 24 24");
  const path = document.createElementNS(ns, "path");
  path.setAttribute("d", ICONS[name]);
  svg.append(path);
  return svg;
}

let toastTimer;
function toast(message, isError = false) {
  clearTimeout(toastTimer);
  toastEl.textContent = message;
  toastEl.className = isError ? "error" : "";
  toastEl.hidden = false;
  toastTimer = setTimeout(() => (toastEl.hidden = true), isError ? 7000 : 3000);
}

async function guard(button, task) {
  if (button) button.disabled = true;
  try { await task(); }
  catch (err) { toast(err.message, true); }
  finally { if (button) button.disabled = false; }
}

const button = (label, onclick, cls = "") =>
  h("button", { className: cls, onclick: (e) => guard(e.currentTarget, onclick) }, label);

const load = async (key, fallback = []) => (await chrome.storage.local.get(key))[key] ?? fallback;
const save = (key, value) => chrome.storage.local.set({ [key]: value });

async function addItem(key, item) {
  const list = await load(key);
  const same = (x) => x.title === item.title && x.source === item.source && x.date === item.date;
  if (list.some(same)) return toast("Already added.");
  await save(key, [...list, { id: crypto.randomUUID(), ...item }]);
  toast(key === "tasks" ? "Added to Tasks." : "Added to Meetings.");
}

async function updateItem(key, id, change) {
  const list = await load(key);
  await save(key, change ? list.map((x) => (x.id === id ? { ...x, ...change } : x)) : list.filter((x) => x.id !== id));
}

// ---------- state ----------
const state = { items: [], index: 0, filter: "all", loading: false, total: 0, run: 0 };
let screen = "home";

function show(name, ...args) {
  screen = name;
  view.replaceChildren();
  window.scrollTo(0, 0);
  guard(null, () => SCREENS[name](...args));
}

// ---------- home ----------
async function home() {
  const hour = new Date().getHours();
  const greeting = hour < 12 ? "Good morning" : hour < 17 ? "Good afternoon" : "Good evening";
  const name = await load("name", "");
  const open = (await load("tasks")).filter((t) => !t.done).length;
  if (screen !== "home") return;
  const tile = (key, label) => h("button", { className: "tile", onclick: () => show(key) }, icon(key), label);
  view.append(
    h("section", { className: "hero" },
      h("h1", {}, name ? `${greeting}, ${name}` : greeting),
      h("p", { className: "muted" }, new Date().toLocaleDateString(undefined, { weekday: "long", day: "numeric", month: "long" })),
      h("p", {}, open ? `You have ${open} open task${open > 1 ? "s" : ""}.` : "No open tasks.")),
    h("div", { className: "tiles" }, tile("tasks", "Tasks"), tile("summary", "Summary"), tile("meetings", "Meetings")),
    h("div", { className: "card" },
      h("h3", {}, "Email open in Gmail"),
      h("p", { className: "muted" }, "Summarize it and reply."),
      button("Use open email", openEmail, "primary")));
}

async function gmailTab() {
  const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
  return tab?.url?.startsWith("https://mail.google.com/") ? tab : null;
}

async function analyze(mail) {
  const { subject, sender, body, date } = mail;
  return api("/analyze", "POST", { subject, sender, body, date });
}

async function openEmail() {
  const tab = await gmailTab();
  if (!tab) throw new Error("Open an email in Gmail first.");
  const res = await chrome.tabs.sendMessage(tab.id, { type: "GET_EMAIL" }).catch(() => null);
  if (!res?.email) throw new Error("No open email found. Reload Gmail and try again.");
  toast("Summarizing...");
  const mail = { ...res.email, id: res.email.url };
  show("reply", { mail, result: await analyze(mail) });
}

// ---------- summary ----------
async function refresh() {
  const run = ++state.run;
  Object.assign(state, { items: [], index: 0, loading: true, total: 0 });
  redraw();
  try {
    const list = await google.listUnread(await load("max", 15));
    state.total = list.length;
    const { results = {} } = await chrome.storage.session.get("results");
    for (const { id } of list) {   // one at a time: kinder to a laptop CPU
      if (run !== state.run) return;
      const mail = await google.getMessage(id);
      const result = results[id] || (await analyze(mail));
      if (run !== state.run) return;
      if (result.engine !== "fallback") results[id] = result;
      await chrome.storage.session.set({ results });   // memory only, gone when the browser closes
      state.items.push({ mail, result });
      redraw();
    }
  } finally {
    if (run === state.run) { state.loading = false; redraw(); }
  }
}

const redraw = () => { if (screen === "summary") { view.replaceChildren(); summary(); } };

const FILTERS = {
  all: ["All", () => true],
  urgent: ["Urgent", (x) => x.result.sentiment === "urgent"],
  reply: ["Needs reply", (x) => x.result.reply_needed]
};

function summary() {
  const list = state.items.filter(FILTERS[state.filter][1]);
  state.index = Math.max(0, Math.min(state.index, list.length - 1));
  view.append(
    h("div", { className: "row spread" }, h("h2", {}, "Unread mail"),
      h("button", { onclick: () => guard(null, refresh) }, state.items.length ? "Refresh" : "Summarize unread")),
    h("div", { className: "row" }, Object.entries(FILTERS).map(([key, [label]]) =>
      h("button", { className: `chip ${state.filter === key ? "on" : ""}`, onclick: () => { state.filter = key; state.index = 0; redraw(); } }, label))));
  if (state.loading) {
    view.append(
      h("p", { className: "muted" }, state.total ? `Summarized ${state.items.length} of ${state.total}...` : "Fetching unread mail..."),
      h("div", { className: "bar" }, h("i", { style: `width:${state.total ? (100 * state.items.length) / state.total : 5}%` })));
  }
  if (!list.length) {
    if (!state.loading) view.append(h("div", { className: "card muted" }, state.items.length ? "Nothing matches this filter." : "Press “Summarize unread” to start."));
    return;
  }
  const item = list[state.index];
  const step = (d) => () => { state.index += d; redraw(); };
  view.append(
    h("div", { className: "row spread" },
      h("button", { onclick: step(-1), disabled: state.index === 0 }, "← Previous"),
      h("span", { className: "muted" }, `${state.index + 1} of ${list.length}`),
      h("button", { onclick: step(1), disabled: state.index === list.length - 1 }, "Next →")),
    h("p"),
    mailCard(item),
    button("Reply to this mail", async () => show("reply", item), "primary"));
}

function mailCard({ mail, result }) {
  const source = mail.subject;
  return h("div", { className: "card" },
    h("div", { className: "row" },
      h("span", { className: `badge ${result.sentiment}` }, result.sentiment),
      h("span", { className: "badge" }, result.category),
      result.sensitive && h("span", { className: "badge" }, "kept local")),
    h("h3", {}, mail.subject),
    h("div", { className: "muted" }, mail.sender),
    h("p", {}, result.summary),
    result.action_items.map((title) => h("div", { className: "row" },
      h("span", { className: "grow" }, title),
      button("+ Task", () => addItem("tasks", { title, source, done: false }), "chip"))),
    h("div", { className: "row" },
      button("+ Custom task", async () => show("tasks", source), "chip"),
      result.meeting && button("+ Meeting", async () => show("meetings", { ...result.meeting, source }), "chip")));
}

// ---------- tasks ----------
async function tasks(source = "") {
  const list = await load("tasks");
  if (screen !== "tasks") return;
  const title = h("input", { placeholder: "What do you need to do?", value: source ? `Follow up: ${source}` : "" });
  const due = h("input", { type: "date" });
  const add = async () => {
    if (!title.value.trim()) throw new Error("Type a task first.");
    await addItem("tasks", { title: title.value.trim(), date: due.value, source, done: false });
    show("tasks");
  };
  list.sort((a, b) => a.done - b.done || (a.date || "9999").localeCompare(b.date || "9999"));
  view.append(
    h("h2", {}, "Tasks"),
    h("div", { className: "card" }, title, h("label", {}, "Due date (optional)"), due, h("div", { className: "row" }, button("Add task", add, "primary"))),
    ...list.map((t) => h("div", { className: `card row ${t.done ? "done" : ""}` },
      h("input", { type: "checkbox", checked: t.done, "aria-label": "Done", onchange: (e) => guard(null, async () => { await updateItem("tasks", t.id, { done: e.target.checked }); show("tasks"); }) }),
      h("div", { className: "grow" }, h("div", { className: "title" }, t.title),
        h("div", { className: "muted" }, [t.date && `Due ${t.date}`, t.source].filter(Boolean).join(" · "))),
      button("✕", async () => { await updateItem("tasks", t.id, null); show("tasks"); }, "chip"))),
    list.length ? "" : h("p", { className: "muted" }, "No tasks yet. Add one here or from a summary."));
}

// ---------- meetings ----------
function calendarLink(m) {
  const params = new URLSearchParams({ action: "TEMPLATE", text: m.title, location: m.location || "" });
  if (m.date) {
    const stamp = (d) => `${d.getFullYear()}${String(d.getMonth() + 1).padStart(2, "0")}${String(d.getDate()).padStart(2, "0")}T${String(d.getHours()).padStart(2, "0")}${String(d.getMinutes()).padStart(2, "0")}00`;
    const start = new Date(`${m.date}T${m.time || "09:00"}`);
    params.set("dates", `${stamp(start)}/${stamp(new Date(start.getTime() + 3600000))}`);
  }
  return `https://calendar.google.com/calendar/render?${params}`;
}

const link = (label, url) => button(label, () => chrome.tabs.create({ url }), "chip");

async function meetings(draft) {
  const saved = await load("meetings");
  if (screen !== "meetings") return;
  const field = (type, value, placeholder) => h("input", { type, value: value || "", placeholder });
  const title = field("text", draft?.title, "Meeting title");
  const date = field("date", draft?.date);
  const time = field("time", draft?.time);
  const place = field("text", draft?.location, "Place or link");
  const add = async () => {
    if (!title.value.trim() || !date.value) throw new Error("A title and date are needed.");
    await addItem("meetings", { title: title.value.trim(), date: date.value, time: time.value, location: place.value, source: draft?.source || "" });
    show("meetings");
  };
  const today = new Date().toLocaleDateString("en-CA");
  const upcoming = saved.filter((m) => m.date >= today).sort((a, b) => `${a.date}${a.time}`.localeCompare(`${b.date}${b.time}`));
  const calendar = h("div", {}, h("p", { className: "muted" }, "Loading calendar..."));
  view.append(
    h("h2", {}, "Meetings"),
    h("div", { className: "card" },
      draft && h("p", { className: "muted" }, "Check these details against the email before saving."),
      title, h("div", { className: "row" }, h("div", { className: "grow" }, date), h("div", { className: "grow" }, time)),
      h("p"), place, h("div", { className: "row" }, button("Save meeting", add, "primary"))),
    h("h3", {}, "From your mail"),
    ...upcoming.map((m) => h("div", { className: "card" },
      h("div", { className: "title" }, m.title),
      h("div", { className: "muted" }, [m.date, m.time, m.location].filter(Boolean).join(" · ")),
      h("div", { className: "row" }, link("Add to Google Calendar", calendarLink(m)),
        button("Remove", async () => { await updateItem("meetings", m.id, null); show("meetings"); }, "chip")))),
    upcoming.length ? "" : h("p", { className: "muted" }, "No upcoming meetings saved."),
    h("h3", {}, "Google Calendar, next 14 days"), calendar);
  try {
    const events = await google.upcomingEvents();
    calendar.replaceChildren(...events.map((e) => h("div", { className: "card" },
      h("div", { className: "title" }, e.summary || "(no title)"),
      h("div", { className: "muted" }, e.start.dateTime ? new Date(e.start.dateTime).toLocaleString(undefined, { dateStyle: "medium", timeStyle: "short" }) : `${e.start.date} (all day)`),
      e.hangoutLink && h("div", { className: "row" }, link("Join call", e.hangoutLink)))));
    if (!events.length) calendar.append(h("p", { className: "muted" }, "Nothing scheduled."));
  } catch (err) {
    calendar.replaceChildren(h("p", { className: "muted" }, err.message));
  }
}

// ---------- reply ----------
const CHOICES = {
  invitation: ["Yes, I'll be there", "No, I can't make it", "Maybe, I'll confirm later", "Ask for details", "Arriving late"],
  meeting: ["Accept the time", "Decline", "Suggest another time", "Ask for agenda", "Ask for online link"],
  question: ["Yes", "No", "Not sure, will check", "Ask to clarify"],
  request: ["I'll do it", "I can't do it", "Need more time", "Already done", "Ask for details"],
  complaint: ["Apologize", "Explain the situation", "Offer a fix", "Ask for details", "Politely disagree"],
  thanks: ["You're welcome", "Thank them back", "Offer more help"],
  application: ["Confirm interest", "Accept", "Decline politely", "Ask for another slot", "Ask about next steps"],
  info: ["Acknowledge", "Thank them", "Ask a question"],
  other: ["Yes", "No", "Acknowledge", "Ask for details"]
};
const QUESTIONS = { invitation: "Will you attend?", meeting: "Does this meeting work?", question: "What is your answer?", request: "Can you do it?", complaint: "How do you want to respond?" };

async function reply(item) {
  const { mail, result } = item;
  const name = await load("name", "");
  if (screen !== "reply") return;
  let decision = "";
  let style = "friendly";

  const group = (values, pick, initial) => {
    const row = h("div", { className: "row" });
    for (const value of values) {
      const chip = h("button", { className: `chip ${value === initial ? "on" : ""}`, "aria-pressed": String(value === initial), onclick: () => {
        row.querySelectorAll("button").forEach((b) => { b.classList.toggle("on", b === chip); b.setAttribute("aria-pressed", String(b === chip)); });
        pick(value);
      } }, value);
      row.append(chip);
    }
    return row;
  };

  const choices = [...new Set([...(CHOICES[result.intent] || CHOICES.other), ...result.choices])];
  const note = h("textarea", { rows: 2, placeholder: "Anything to add, or your own answer (optional)" });
  const draft = h("textarea", { rows: 9, placeholder: "Your draft appears here" });
  const payload = () => ({ subject: mail.subject, sender: mail.sender, body: mail.body, date: mail.date });

  const write = async () => {
    if (!decision && !note.value.trim()) throw new Error("Pick a reply type or write your answer.");
    toast("Writing your reply...");
    const r = await api("/draft", "POST", { ...payload(), sentiment: result.sentiment, style, decision, note: note.value.trim(), name });
    draft.value = r.reply_text;
    toast("Draft ready. Read it before using it.");
  };
  const rewrite = async () => {
    if (!draft.value.trim()) throw new Error("There is no draft yet.");
    const context = `${mail.subject}\n${mail.sender}\n${mail.body}\n${note.value}`;
    const r = await api("/rewrite", "POST", { text: draft.value.trim(), context, target_tone: style });
    draft.value = r.rewritten_text;
  };
  const insert = async () => {
    if (!draft.value.trim()) throw new Error("There is no draft yet.");
    let tab = await gmailTab();
    if (!tab) throw new Error("Switch to your Gmail tab first.");
    if (mail.threadId) {   // opening the thread marks it as read
      const account = await load("account", "");
      await chrome.tabs.update(tab.id, { url: `https://mail.google.com/mail/?authuser=${encodeURIComponent(account)}#all/${mail.threadId}` });
      await new Promise((r) => setTimeout(r, 2500));
    }
    const res = await chrome.tabs.sendMessage(tab.id, { type: "INSERT_REPLY", text: draft.value.trim(), subject: mail.subject }).catch(() => null);
    if (!res?.ok) throw new Error(res?.error || "Could not insert. Use Copy instead.");
    toast("Inserted. Review it, then press Send yourself.");
  };

  view.append(
    h("button", { className: "chip", onclick: () => show("summary") }, "← Back"),
    h("p"),
    mailCard(item),
    h("div", { className: "card" },
      h("h3", {}, QUESTIONS[result.intent] || "How do you want to reply?"),
      group(choices, (v) => (decision = v)),
      h("p"), note,
      h("label", {}, "Tone"),
      group(["friendly", "formal", "short", "firm"], (v) => (style = v), style),
      h("div", { className: "row" }, button("Write reply", write, "primary"))),
    h("div", { className: "card" }, draft,
      h("div", { className: "row" },
        button("Rewrite in tone", rewrite),
        button("Copy", async () => { await navigator.clipboard.writeText(draft.value); toast("Copied."); }),
        button("Insert into Gmail", insert, "primary"))));
}

// ---------- settings ----------
async function settings() {
  const [secret, name, max, account] = await Promise.all([load("secret", ""), load("name", ""), load("max", 15), load("account", "")]);
  if (screen !== "settings") return;
  const secretInput = h("input", { type: "password", value: secret });
  const nameInput = h("input", { value: name });
  const maxInput = h("select", {}, [5, 15, 30, 50].map((n) => h("option", { value: n, selected: n === max }, `${n} mails`)));
  view.append(
    h("h2", {}, "Settings"),
    h("div", { className: "card" },
      h("label", {}, "Your name"), nameInput,
      h("label", {}, "Backend secret"), secretInput,
      h("label", {}, "Unread mails per summary"), maxInput,
      h("div", { className: "row" },
        button("Save", async () => { await chrome.storage.local.set({ name: nameInput.value.trim(), secret: secretInput.value.trim(), max: Number(maxInput.value) }); toast("Saved."); }, "primary"),
        button("Check backend", async () => { const r = await api("/health"); toast(`Backend OK. Ollama: ${r.ollama_reachable ? "up" : "DOWN"}. Gemini: ${r.gemini_enabled ? "on" : "off"}.`); }))),
    h("div", { className: "card" },
      h("h3", {}, "Google account"),
      h("p", { className: "muted" }, account || "Not connected. Access is read-only."),
      h("div", { className: "row" },
        button("Connect", async () => { const user = await google.connect();
          await save("account", user.email);
          if (user.name) await save("name", user.name);
          show("settings"); }, "primary"),
        button("Disconnect", async () => { await google.disconnect(); await save("account", ""); await save("name", ""); await clearSummaries(); show("settings"); }))),
    h("div", { className: "card" },
      h("h3", {}, "Your data"),
      h("div", { className: "row" },
        button("Clear summaries", async () => { await api("/cache", "DELETE"); await clearSummaries(); toast("Summaries cleared."); }),
        button("Delete tasks and meetings", async () => {
          if (!confirm("Delete all tasks and meetings?")) return;
          await chrome.storage.local.remove(["tasks", "meetings"]);
          toast("Deleted.");
        }))));
}

async function clearSummaries() {
  state.run++;
  Object.assign(state, { items: [], index: 0, loading: false, total: 0 });
  await chrome.storage.session.remove("results");
}

const SCREENS = { home, summary, tasks, meetings, reply, settings };
document.getElementById("homeBtn").onclick = () => show("home");
document.getElementById("gearBtn").onclick = () => show("settings");
show("home");

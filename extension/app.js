import { api } from "./api.js";
import * as google from "./google.js";

const view = document.getElementById("view");
const toastEl = document.getElementById("toast");
const DEFAULT_MAX_UNREAD = 15;

// ---------- helpers ----------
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

const backHomeBtn = () => h("button", { className: "chip", onclick: () => show("home") }, "← Home");

const pageTop = (title, ...right) =>
  h("div", { className: "topbar" },
    h("div", { className: "row", style: "margin-top:0" }, backHomeBtn(), h("h2", {}, title)),
    ...right);

const load = async (key, fallback = []) => (await chrome.storage.local.get(key))[key] ?? fallback;
const save = (key, value) => chrome.storage.local.set({ [key]: value });

function applyTheme(theme) {
  const mode = theme === "light" ? "light" : "dark";
  document.documentElement.setAttribute("data-theme", mode);
}

async function initTheme() {
  applyTheme(await load("theme", "dark"));
}

async function addItem(key, item) {
  const list = await load(key);
  const dateKey = item.date || "";
  const same = (x) => x.title === item.title && x.source === item.source && (x.date || "") === dateKey;
  const existing = list.find(same);
  if (existing) {
    toast("Already added.");
    return existing;
  }
  const entry = { id: crypto.randomUUID(), ...item, date: dateKey };
  await save(key, [...list, entry]);
  toast(key === "tasks" ? "Added to Tasks." : "Added to Meetings.");
  return entry;
}

async function updateItem(key, id, change) {
  const list = await load(key);
  await save(key, change ? list.map((x) => (x.id === id ? { ...x, ...change } : x)) : list.filter((x) => x.id !== id));
}

// ---------- state ----------
const state = { items: [], filter: "all", loading: false, total: 0, run: 0, digest: null };
let screen = "home";
let taskFilter = "open";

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
  const existing_categories = await load("categories", []);
  const res = await api("/analyze", "POST", { subject, sender, body, date, existing_categories });
  if (res.category && res.category !== "other" && !existing_categories.includes(res.category)) {
    await save("categories", [...existing_categories, res.category].slice(-25));
  }
  return res;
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

// ---------- summary & digest ----------
async function refresh() {
  const run = ++state.run;
  Object.assign(state, { items: [], loading: true, total: 0, digest: null });
  redraw();
  try {
    const list = await google.listUnread(DEFAULT_MAX_UNREAD);
    state.total = list.length;
    const { results = {} } = await chrome.storage.session.get("results");
    for (const { id } of list) {
      if (run !== state.run) return;
      const mail = await google.getMessage(id);
      const result = results[id] || (await analyze(mail));
      if (run !== state.run) return;
      if (result.engine !== "fallback" && !result.sensitive) {
        results[id] = result;
        await chrome.storage.session.set({ results });
      }
      state.items.push({ mail, result });
      redraw();
    }
    if (run === state.run && state.items.length) {
      const payload = state.items.map(({ mail, result }) => ({
        id: mail.id || "",
        subject: mail.subject || "",
        sender: mail.sender || "",
        snippet: (mail.body || "").slice(0, 300),
        date: mail.date || "",
        category: result.category,
        sentiment: result.sentiment,
        intent: result.intent,
        reply_needed: result.reply_needed,
        summary: result.summary
      }));
      state.digest = await api("/digest", "POST", { items: payload }).catch(() => null);
      redraw();
    }
  } finally {
    if (run === state.run) { state.loading = false; redraw(); }
  }
}

const redraw = () => { if (screen === "summary") { view.replaceChildren(); summary(); } };

function digestCard(d) {
  const buckets = d.buckets || {};
  const section = (label, items) => items?.length
    ? h("div", {}, h("h3", {}, label), ...items.map((line) => h("p", { className: "muted" }, `• ${line}`)))
    : null;
  return h("div", { className: "card" },
    h("h3", {}, "Unread briefing"),
    h("p", {}, d.overview),
    section("Action needed", buckets.action_needed),
    section("Deadlines & recruiting", buckets.deadlines_and_recruiting),
    section("FYI", buckets.fyi));
}

async function toggleStar(item) {
  const next = !item.mail.starred;
  await google.modifyLabels(item.mail.id, next ? { addLabelIds: ["STARRED"] } : { removeLabelIds: ["STARRED"] });
  item.mail.starred = next;
  toast(next ? "Starred in Gmail." : "Removed star.");
  redraw();
}

async function markRead(item, archive = false) {
  const removeLabelIds = archive ? ["UNREAD", "INBOX"] : ["UNREAD"];
  await google.modifyLabels(item.mail.id, { removeLabelIds });
  item.mail.unread = false;
  if (archive) item.mail.archived = true;
  toast(archive ? "Marked as read & archived." : "Marked as read.");
  redraw();
}

async function markAllVisibleRead(list) {
  const targets = list.filter((x) => x.mail.unread !== false);
  if (!targets.length) return toast("All shown emails are already read.");
  if (!confirm(`Mark ${targets.length} email${targets.length > 1 ? "s" : ""} as read in Gmail?`)) return;
  for (const item of targets) {
    await google.modifyLabels(item.mail.id, { removeLabelIds: ["UNREAD"] });
    item.mail.unread = false;
  }
  toast(`Marked ${targets.length} as read.`);
  redraw();
}

function summary() {
  const dynamicCats = [...new Set(state.items.map((x) => x.result.category).filter((c) => c && c !== "other"))];
  const chips = [
    ["all", "All"],
    ["urgent", "Urgent"],
    ["reply", "Needs reply"],
    ["starred", "Starred"],
    ...dynamicCats.map((c) => [c, c.charAt(0).toUpperCase() + c.slice(1)])
  ];
  const matches = (x) => {
    if (state.filter === "all") return true;
    if (state.filter === "urgent") return x.result.sentiment === "urgent";
    if (state.filter === "reply") return x.result.reply_needed;
    if (state.filter === "starred") return Boolean(x.mail.starred);
    return x.result.category === state.filter;
  };
  const list = state.items.filter(matches);
  const unreadCount = list.filter((x) => x.mail.unread !== false).length;

  view.append(
    pageTop("Unread mail",
      h("button", { onclick: () => guard(null, refresh) }, state.items.length ? "Refresh" : "Summarize unread")),
    h("div", { className: "filters" }, chips.map(([key, label]) =>
      h("button", {
        className: `chip ${state.filter === key ? "on" : ""}`,
        onclick: () => { state.filter = key; redraw(); }
      }, label))));

  if (state.loading) {
    view.append(
      h("p", { className: "muted" }, state.total ? `Summarized ${state.items.length} of ${state.total}...` : "Fetching unread mail..."),
      h("div", { className: "bar" }, h("i", { style: `width:${state.total ? (100 * state.items.length) / state.total : 5}%` })));
  }
  if (state.digest && state.filter === "all") view.append(digestCard(state.digest));
  if (unreadCount > 1) {
    view.append(
      h("div", { className: "row spread", style: "margin:0 0 10px" },
        h("span", { className: "muted" }, `${unreadCount} unread in this view`),
        button(state.filter === "all" ? "Mark all read" : `Mark all ${state.filter} read`, () => markAllVisibleRead(list), "chip")));
  }
  if (!list.length) {
    if (!state.loading) {
      const isFiltered = state.items.length > 0 && state.filter !== "all";
      view.append(h("div", { className: "card empty muted" },
        h("p", {}, state.items.length ? "Nothing matches this filter." : "Press “Summarize unread” to start."),
        isFiltered && h("div", { className: "row", style: "justify-content:center" },
          h("button", { className: "chip", onclick: () => { state.filter = "all"; redraw(); } }, "Show all unread"))));
    }
    return;
  }

  for (const item of list) {
    const isLowPriority = !item.result.reply_needed && item.result.sentiment !== "urgent";
    view.append(
      mailCard(item),
      h("div", { className: "row", style: "margin:-4px 0 16px" },
        button(item.mail.starred ? "★ Starred" : "☆ Star", () => toggleStar(item), "chip"),
        item.mail.unread !== false && button("Mark as read", () => markRead(item, false), "chip"),
        item.mail.unread !== false && isLowPriority && button("Read & archive", () => markRead(item, true), "chip"),
        button("Reply", async () => show("reply", item), "primary")));
  }
}

function mailCard({ mail, result }) {
  const source = mail.subject;
  return h("div", { className: "card" },
    h("div", { className: "row" },
      h("span", { className: `badge ${result.sentiment}` }, result.sentiment),
      h("span", { className: "badge" }, result.category),
      mail.unread === false && h("span", { className: "badge" }, "read"),
      mail.archived && h("span", { className: "badge" }, "archived"),
      result.sensitive && h("span", { className: "badge" }, "kept local")),
    h("h3", {}, mail.subject),
    h("div", { className: "muted" }, mail.sender),
    h("p", {}, result.summary),
    result.action_items.map((title) => h("div", { className: "row" },
      h("span", { className: "grow" }, title),
      button("+ Task", async () => {
        const entry = await addItem("tasks", { title, source, done: false });
        const created = await google.createGoogleTask({ title, source }).catch(() => null);
        if (created?.id && entry?.id) await updateItem("tasks", entry.id, { gtaskId: created.id });
      }, "chip"))),
    h("div", { className: "row" },
      button("+ Custom task", async () => show("tasks", source), "chip"),
      result.meeting && button("+ Meeting", async () => show("meetings", { ...result.meeting, location: "", source }), "chip")));
}

// ---------- tasks (local + deduplicated two-way Google Tasks) ----------
function isoOffset(days) {
  const d = new Date();
  d.setDate(d.getDate() + days);
  return d.toLocaleDateString("en-CA");
}

const normTitle = (s) => (s || "").trim().toLowerCase();

async function tasks(source = "") {
  const list = await load("tasks");
  if (screen !== "tasks") return;

  const title = h("input", { placeholder: "What do you need to do?", value: source ? `Follow up: ${source}` : "" });
  const due = h("input", { type: "date" });
  const dueTime = h("input", { type: "time" });
  const syncGoogle = h("input", { type: "checkbox", checked: true });

  const preset = (label, days) => h("button", {
    type: "button",
    className: "chip",
    onclick: () => { due.value = days === null ? "" : isoOffset(days); }
  }, label);

  const add = async () => {
    if (!title.value.trim()) throw new Error("Type a task first.");
    const item = {
      title: title.value.trim(),
      date: due.value,
      time: dueTime.value,
      source,
      done: false
    };
    const savedEntry = await addItem("tasks", item);
    if (syncGoogle.checked) {
      try {
        const created = await google.createGoogleTask(item);
        if (created?.id && savedEntry?.id) await updateItem("tasks", savedEntry.id, { gtaskId: created.id });
        toast("Saved locally & added to Google Tasks.");
      } catch (e) {
        toast(`Saved locally (${e.message})`, true);
      }
    }
    show("tasks");
  };

  const openCount = list.filter((t) => !t.done).length;
  const doneCount = list.filter((t) => t.done).length;
  const filtered = list
    .filter((t) => taskFilter === "all" ? true : taskFilter === "done" ? t.done : !t.done)
    .sort((a, b) => a.done - b.done || `${a.date || "9999"}T${a.time || "99:99"}`.localeCompare(`${b.date || "9999"}T${b.time || "99:99"}`));

  const gTasksContainer = h("div", {}, h("p", { className: "muted" }, "Loading Google Tasks..."));

  const loadGoogle = async () => {
    gTasksContainer.replaceChildren(h("p", { className: "muted" }, "Loading Google Tasks..."));
    try {
      const currentLocal = await load("tasks");
      const localKeys = new Set(
        currentLocal.flatMap((t) => [
          t.gtaskId ? `id:${t.gtaskId}` : null,
          `td:${normTitle(t.title)}|${t.date || ""}`
        ].filter(Boolean))
      );
      const gTasks = (await google.listGoogleTasks()).filter((gt) => {
        const dueDate = (gt.due || "").slice(0, 10);
        return !localKeys.has(`id:${gt.id}`) && !localKeys.has(`td:${normTitle(gt.title)}|${dueDate}`);
      });
      if (screen !== "tasks") return;
      if (!gTasks.length) {
        gTasksContainer.replaceChildren(h("div", { className: "card empty muted" }, "No additional Google Tasks."));
        return;
      }
      gTasksContainer.replaceChildren(...gTasks.map((gt) => h("div", { className: "card row" },
        h("input", {
          type: "checkbox",
          checked: gt.status === "completed",
          "aria-label": "Complete Google Task",
          onchange: (e) => guard(null, async () => {
            const checked = e.target.checked;
            await google.updateGoogleTask(gt.id, { status: checked ? "completed" : "needsAction" });
            toast(checked ? "Completed in Google Tasks." : "Reopened in Google Tasks.");
            await loadGoogle();
          })
        }),
        h("div", { className: "grow" },
          h("div", { className: "title" }, gt.title || "(untitled)"),
          h("div", { className: "muted" }, [gt.due && `Due ${gt.due.slice(0, 10)}`, gt.notes].filter(Boolean).join(" · "))),
        button("✕", async () => {
          await google.deleteGoogleTask(gt.id);
          toast("Deleted from Google Tasks.");
          await loadGoogle();
        }, "chip"))));
    } catch (err) {
      gTasksContainer.replaceChildren(h("div", { className: "card empty muted" }, err.message));
    }
  };

  view.append(
    pageTop("Tasks", button("Sync", loadGoogle, "chip")),
    h("div", { className: "card" },
      title,
      h("div", { className: "row" },
        h("div", { className: "grow" }, h("label", {}, "Due date (optional)"), due),
        h("div", { className: "grow" }, h("label", {}, "Time (optional)"), dueTime)),
      h("div", { className: "row" },
        preset("Today", 0), preset("Tomorrow", 1), preset("+3d", 3), preset("Clear", null)),
      h("div", { className: "row" }, syncGoogle, h("span", { className: "muted" }, "Also add to Google Tasks")),
      h("div", { className: "row" }, button("Add task", add, "primary"))),
    h("div", { className: "row spread", style: "margin:4px 0 8px" },
      h("h3", { style: "margin:0" }, "Saved in MailMind"),
      h("div", { className: "filters", style: "margin:0" },
        ...[["open", `Open (${openCount})`], ["done", `Done (${doneCount})`], ["all", "All"]].map(([k, lbl]) =>
          h("button", { className: `chip ${taskFilter === k ? "on" : ""}`, onclick: () => { taskFilter = k; show("tasks"); } }, lbl)))),
    ...filtered.map((t) => h("div", { className: `card row ${t.done ? "done" : ""}` },
      h("input", {
        type: "checkbox",
        checked: t.done,
        "aria-label": "Done",
        onchange: (e) => guard(null, async () => {
          const checked = e.target.checked;
          await updateItem("tasks", t.id, { done: checked });
          if (t.gtaskId) {
            await google.updateGoogleTask(t.gtaskId, { status: checked ? "completed" : "needsAction" }).catch(() => null);
          }
          show("tasks");
        })
      }),
      h("div", { className: "grow" },
        h("div", { className: "title" }, t.title),
        h("div", { className: "row", style: "margin-top:4px" },
          t.date && h("span", { className: "pill" }, t.time ? `${t.date} · ${t.time}` : t.date),
          t.gtaskId && h("span", { className: "pill" }, "Synced"),
          t.source && h("span", { className: "muted" }, t.source))),
      button("✕", async () => {
        await updateItem("tasks", t.id, null);
        if (t.gtaskId) await google.deleteGoogleTask(t.gtaskId).catch(() => null);
        show("tasks");
      }, "chip"))),
    filtered.length ? "" : h("div", { className: "card empty muted" }, "No tasks in this view."),
    h("h3", {}, "Google Tasks"),
    gTasksContainer);

  await loadGoogle();
}

// ---------- meetings ----------
function calendarLink(m, durationMins = 60) {
  const params = new URLSearchParams({ action: "TEMPLATE", text: m.title, location: m.location || "" });
  if (m.date) {
    const start = new Date(`${m.date}T${m.time || "09:00"}`);
    if (!Number.isNaN(start.getTime())) {
      const stamp = (d) => `${d.getFullYear()}${String(d.getMonth() + 1).padStart(2, "0")}${String(d.getDate()).padStart(2, "0")}T${String(d.getHours()).padStart(2, "0")}${String(d.getMinutes()).padStart(2, "0")}00`;
      params.set("dates", `${stamp(start)}/${stamp(new Date(start.getTime() + durationMins * 60000))}`);
    }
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
  const place = field("text", "", "Place or link");
  const syncCal = h("input", { type: "checkbox", checked: true });

  const add = async () => {
    if (!title.value.trim() || !date.value) throw new Error("A title and date are needed.");
    const item = { title: title.value.trim(), date: date.value, time: time.value, duration: 60, location: place.value.trim(), source: draft?.source || "" };
    await addItem("meetings", item);
    if (syncCal.checked) {
      await google.createCalendarEvent(item).then(() => toast("Saved & added to Google Calendar.")).catch((e) => toast(`Saved locally (${e.message})`, true));
    }
    show("meetings");
  };

  const today = new Date().toLocaleDateString("en-CA");
  const upcoming = saved.filter((m) => m.date >= today).sort((a, b) => `${a.date}${a.time}`.localeCompare(`${b.date}${b.time}`));
  const search = h("input", { placeholder: "Filter meetings by title or link..." });
  const savedList = h("div");
  const calendar = h("div", {}, h("p", { className: "muted" }, "Loading calendar..."));

  const renderSaved = () => {
    const q = search.value.trim().toLowerCase();
    const rows = upcoming.filter((m) => !q || `${m.title} ${m.location || ""} ${m.source || ""}`.toLowerCase().includes(q));
    if (!rows.length) {
      savedList.replaceChildren(h("div", { className: "card empty muted" }, "No upcoming meetings saved."));
      return;
    }
    savedList.replaceChildren(...rows.map((m) => h("div", { className: "card" },
      h("div", { className: "title" }, m.title),
      h("div", { className: "row", style: "margin-top:4px" },
        h("span", { className: "pill" }, [m.date, m.time].filter(Boolean).join(" · ")),
        m.location && h("span", { className: "muted" }, m.location)),
      h("div", { className: "row" },
        button("Push to Calendar", async () => { await google.createCalendarEvent(m); toast("Added to Google Calendar."); }, "chip"),
        m.location?.startsWith("http") && button("Copy link", async () => { await navigator.clipboard.writeText(m.location); toast("Link copied."); }, "chip"),
        link("Template", calendarLink(m, m.duration || 60)),
        button("Remove", async () => { await updateItem("meetings", m.id, null); show("meetings"); }, "chip")))));
  };

  search.oninput = renderSaved;
  renderSaved();

  view.append(
    pageTop("Meetings"),
    h("div", { className: "card" },
      draft && h("p", { className: "muted" }, "Check these details against the email before saving."),
      title,
      h("div", { className: "row" },
        h("div", { className: "grow", style: "min-width:130px" }, h("label", {}, "Date"), date),
        h("div", { className: "grow", style: "min-width:110px" }, h("label", {}, "Time"), time)),
      h("label", {}, "Place or link"), place,
      h("div", { className: "row" }, syncCal, h("span", { className: "muted" }, "Also add to Google Calendar")),
      h("div", { className: "row" }, button("Save meeting", add, "primary"))),
    h("h3", {}, "From your mail"),
    search,
    h("p"),
    savedList,
    h("h3", {}, "Google Calendar, next 14 days"),
    calendar);

  try {
    const events = await google.upcomingEvents();
    calendar.replaceChildren(...events.map((e) => h("div", { className: "card" },
      h("div", { className: "title" }, e.summary || "(no title)"),
      h("div", { className: "muted" }, e.start.dateTime ? new Date(e.start.dateTime).toLocaleString(undefined, { dateStyle: "medium", timeStyle: "short" }) : `${e.start.date} (all day)`),
      e.hangoutLink && h("div", { className: "row" },
        link("Join call", e.hangoutLink),
        button("Copy link", async () => { await navigator.clipboard.writeText(e.hangoutLink); toast("Link copied."); }, "chip")))));
    if (!events.length) calendar.append(h("div", { className: "card empty muted" }, "Nothing scheduled."));
  } catch (err) {
    calendar.replaceChildren(h("div", { className: "card empty muted" }, err.message));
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
    if (mail.threadId) {
      const account = await load("account", "");
      await chrome.tabs.update(tab.id, { url: `https://mail.google.com/mail/?authuser=${encodeURIComponent(account)}#all/${mail.threadId}` });
      await new Promise((r) => setTimeout(r, 2500));
    }
    const res = await chrome.tabs.sendMessage(tab.id, { type: "INSERT_REPLY", text: draft.value.trim(), subject: mail.subject }).catch(() => null);
    if (!res?.ok) throw new Error(res?.error || "Could not insert. Use Copy instead.");
    toast("Inserted. Review it, then press Send yourself.");
  };

  view.append(
    h("div", { className: "topbar" },
      h("div", { className: "row", style: "margin-top:0" },
        h("button", { className: "chip", onclick: () => show("summary") }, "← Summary"),
        backHomeBtn())),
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
  const [account, name, categories, theme, aiProvider, geminiApiKey, geminiModel, ollamaUrl, ollamaModel] = await Promise.all([
    load("account", ""),
    load("name", ""),
    load("categories", []),
    load("theme", "dark"),
    load("aiProvider", "gemini"),
    load("geminiApiKey", ""),
    load("geminiModel", "gemini-2.5-flash"),
    load("ollamaUrl", "http://127.0.0.1:11434"),
    load("ollamaModel", "qwen2.5:1.5b")
  ]);
  if (screen !== "settings") return;

  let currentProvider = aiProvider === "ollama" ? "ollama" : "gemini";

  const keyInput = h("input", { type: "password", value: geminiApiKey, placeholder: "AIza..." });
  const geminiModelInput = h("input", { type: "text", value: geminiModel, placeholder: "gemini-2.5-flash" });
  const ollamaUrlInput = h("input", { type: "url", value: ollamaUrl, placeholder: "http://127.0.0.1:11434" });
  const ollamaModelInput = h("input", { type: "text", value: ollamaModel, placeholder: "qwen2.5:1.5b" });
  const catsInput = h("input", { type: "text", value: categories.join(", "), placeholder: "recruiting, college, bills, work" });

  const geminiSection = h("div", { hidden: currentProvider !== "gemini" },
    h("label", {}, "Gemini API key"), keyInput,
    h("label", {}, "Gemini model"), geminiModelInput);

  const ollamaSection = h("div", { hidden: currentProvider !== "ollama" },
    h("label", {}, "Ollama URL"), ollamaUrlInput,
    h("label", {}, "Ollama model"), ollamaModelInput);

  const providerRow = h("div", { className: "row" });
  const renderProviderButtons = () => {
    providerRow.replaceChildren(
      h("button", {
        className: `chip ${currentProvider === "gemini" ? "on" : ""}`,
        onclick: () => {
          currentProvider = "gemini";
          geminiSection.hidden = false;
          ollamaSection.hidden = true;
          renderProviderButtons();
        }
      }, "Gemini"),
      h("button", {
        className: `chip ${currentProvider === "ollama" ? "on" : ""}`,
        onclick: () => {
          currentProvider = "ollama";
          geminiSection.hidden = true;
          ollamaSection.hidden = false;
          renderProviderButtons();
        }
      }, "Ollama")
    );
  };
  renderProviderButtons();

  const doConnect = async () => {
    const user = await google.connect();
    await save("account", user.email || "");
    if (user.name) await save("name", user.name);
    show("settings");
  };
  const setTheme = async (mode) => {
    await save("theme", mode);
    applyTheme(mode);
    toast(`Switched to ${mode} theme.`);
    show("settings");
  };

  view.append(
    pageTop("Settings"),
    h("div", { className: "card" },
      h("h3", {}, "Appearance"),
      h("div", { className: "row" },
        button("Dark", () => setTheme("dark"), `chip ${theme !== "light" ? "on" : ""}`),
        button("Light", () => setTheme("light"), `chip ${theme === "light" ? "on" : ""}`))),
    h("div", { className: "card" },
      h("h3", {}, "AI provider"),
      providerRow,
      geminiSection,
      ollamaSection,
      h("div", { className: "row" },
        button("Save AI settings", async () => {
          await chrome.storage.local.set({
            aiProvider: currentProvider,
            geminiApiKey: keyInput.value.trim(),
            geminiModel: geminiModelInput.value.trim() || "gemini-2.5-flash",
            ollamaUrl: ollamaUrlInput.value.trim() || "http://127.0.0.1:11434",
            ollamaModel: ollamaModelInput.value.trim()
          });
          toast(`Saved (${currentProvider === "ollama" ? `Ollama · ${ollamaModelInput.value.trim() || "no model"}` : "Gemini"}).`);
        }, "primary"),
        button("Check setup", async () => {
          const r = await api("/health", "GET", {
            provider: currentProvider,
            geminiApiKey: keyInput.value.trim(),
            geminiModel: geminiModelInput.value.trim() || "gemini-2.5-flash",
            ollamaUrl: ollamaUrlInput.value.trim() || "http://127.0.0.1:11434",
            ollamaModel: ollamaModelInput.value.trim()
          });
          if (r.provider === "ollama") {
            if (!r.ollama_reachable) {
              toast(`Ollama: ${r.ollama_error || "unreachable"}`, true);
            } else if (!r.ollama_model) {
              toast("Ollama: up (enter a model name)", true);
            } else if (r.ollama_models.length && !r.ollama_models.includes(r.ollama_model)) {
              toast(`Ollama: up, but "${r.ollama_model}" is not pulled`, true);
            } else {
              toast(`Ollama: up (${r.ollama_model})`);
            }
          } else {
            toast(`Gemini: ${r.gemini_enabled ? r.gemini_model : "missing API key"}`, !r.gemini_enabled);
          }
        }))),
    h("div", { className: "card" },
      h("label", {}, "AI categories (comma-separated)"), catsInput,
      h("div", { className: "row" },
        button("Save categories", async () => {
          const parsedCats = [...new Set(catsInput.value.split(",").map((s) => s.trim().toLowerCase()).filter(Boolean))].slice(-25);
          await chrome.storage.local.set({ categories: parsedCats });
          toast("Saved.");
        }, "primary"))),
    h("div", { className: "card" },
      h("h3", {}, "Google account"),
      h("p", { className: "muted" }, account ? `Connected as ${name ? `${name} · ` : ""}${account}` : "Not connected. Gmail, Calendar & Tasks access enabled on connect."),
      h("div", { className: "row" },
        account
          ? button("Switch account", doConnect, "chip")
          : button("Connect", doConnect, "primary"),
        account && button("Disconnect", async () => {
          await google.disconnect();
          await chrome.storage.local.remove(["account", "name"]);
          await clearSummaries();
          show("settings");
        }))),
    h("div", { className: "card" },
      h("h3", {}, "Your data"),
      h("div", { className: "row" },
        button("Clear summaries", async () => { await api("/cache", "DELETE"); await clearSummaries(); toast("Summaries cleared."); }),
        button("Delete tasks and meetings", async () => {
          if (!confirm("Delete all local tasks and meetings? (Google Calendar & Tasks are not affected.)")) return;
          await chrome.storage.local.remove(["tasks", "meetings"]);
          toast("Local data deleted.");
        }))));
}

async function clearSummaries() {
  state.run++;
  Object.assign(state, { items: [], filter: "all", loading: false, total: 0, digest: null });
  await chrome.storage.session.remove("results");
}

const SCREENS = { home, summary, tasks, meetings, reply, settings };
document.getElementById("homeBtn").onclick = () => show("home");
document.getElementById("gearBtn").onclick = () => show("settings");
initTheme().then(() => show("home"));
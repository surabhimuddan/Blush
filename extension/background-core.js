// KoiPilot background service worker: the only place that talks to the backend.
// Routes panel ↔ content messages (contract §7), keeps per-tab task state in
// chrome.storage.session (the worker can be suspended at any time), and guards every
// async continuation against stale runs/requests.
import { API_BASE, DEBUG } from "./config.js";
import "./pond-worker.js";

const TIMEOUT_MS = 30000;
const MAX_STEPS = 20;
const MAX_CONTROLS = 150;
const COMPLETE_RETRIES = 2;
const GREETING = "Hi, I'm Blush! Tell me what you want to do, or paste instructions.";
const DEMO_SHOP = "127.0.0.1:8787";
const GENERIC_CHECKS = ["page_changed", "text_visible", "element_visible", "menu_open", "field_filled"];
const ALLOWED_CHECKS = {
  find_returns: ["policy_visible"],
  github_create_repo: ["menu_open", "name_field_visible", "name_available", "repo_created"],
  custom: GENERIC_CHECKS,
  tutorial: GENERIC_CHECKS
};
const IMAGE_DATA_URL = /^data:image\/(png|jpeg|webp);base64,[A-Za-z0-9+/=]+$/;
const MAX_IMAGE_BYTES = 4 * 1024 * 1024;

const CONTENT_TYPES = new Set(["BLUSH_VOICE", "BLUSH_GUIDE_START", "BLUSH_GUIDE_STOP", "CONTENT_READY", "PAGE_SCAN", "STEP_COMPLETED", "STEP_NOT_FOUND", "STEP_OFF_ROUTE", "TASK_COMPLETED", "TASK_STATUS", "TASK_ERROR"]);
const PANEL_TYPES = new Set(["PANEL_SET_VISION", "PANEL_RESUME", "PANEL_START", "PANEL_STOP", "PANEL_REPEAT", "PANEL_SET_MUTE", "PANEL_GET_STATE", "PANEL_MIC_SETUP", "PANEL_PLAY_AUDIO", "PANEL_ASK", "PANEL_TUTORIAL", "PANEL_OPENED"]);

const log = (...a) => { if (DEBUG) console.log("KoiPilot bg:", ...a); };

// ---------- small helpers ----------

const str = (v, max) => (typeof v === "string" ? v.replace(/\s+/g, " ").trim().slice(0, max) : "");
const isObj = (v) => !!v && typeof v === "object" && !Array.isArray(v);
const norm = (t) => String(t || "").toLowerCase().replace(/\s+/g, " ").trim();

// Model answers can contain markdown; the panel and Blush's bubble show plain text.
function plainAnswer(text) {
  return typeof text === "string"
    ? text.replace(/```[a-z]*\n?/gi, "").replace(/\*\*(.+?)\*\*/g, "$1").replace(/__(.+?)__/g, "$1")
        .replace(/`([^`]+)`/g, "$1").replace(/^#{1,6}\s+/gm, "").replace(/^\s*[-*]\s+/gm, "• ")
    : "";
}

function goalKeyOf(goal) {
  return goal.toLowerCase().replace(/[^\p{L}\p{N}\s]/gu, "").replace(/\s+/g, " ").trim();
}

function cleanTarget(t) {
  if (!isObj(t)) return null;
  const role = str(t.role, 40), label = str(t.label, 80);
  if (!role || !label) return null;
  return { role, label, nearbyHeading: str(t.nearbyHeading, 60), context: str(t.context, 60) };
}

function cleanRect(r) {
  if (!isObj(r)) return null;
  const n = (v) => (Number.isFinite(v) ? Math.round(v) : NaN);
  const rect = { x: n(r.x), y: n(r.y), w: n(r.w), h: n(r.h) };
  return Object.values(rect).every((v) => Number.isFinite(v) && Math.abs(v) < 20000) && rect.w > 0 && rect.h > 0 ? rect : null;
}

function cleanPage(p) {
  if (!isObj(p)) return null;
  return {
    title: str(p.title, 80), path: str(p.path, 120), dialog: str(p.dialog, 60),
    headings: Array.isArray(p.headings) ? p.headings.slice(0, 6).map((h) => str(h, 60)).filter(Boolean) : [],
    viewport: isObj(p.viewport) ? { w: Number(p.viewport.w) || 0, h: Number(p.viewport.h) || 0 } : null,
    sensitive: Array.isArray(p.sensitive) ? p.sensitive.slice(0, 60).map(cleanRect).filter(Boolean) : [],
  };
}

// ---------- the screenshot: Blush sees the page like the user does ----------
// The visible tab is captured, typed fields are painted over, and every clickable control gets
// its number (c12 → 12) so the planner can point at exactly what it sees.
async function markedScreenshot(tabId, controls, page) {
  try {
    const ready = (await readMeta()).ready[tabId];
    const windowId = ready ? ready.windowId : undefined;
    const dataUrl = await chrome.tabs.captureVisibleTab(windowId, { format: "jpeg", quality: 70 });
    const bitmap = await createImageBitmap(await (await fetch(dataUrl)).blob());
    const cssW = page && page.viewport && page.viewport.w ? page.viewport.w : bitmap.width;
    const width = Math.min(1100, bitmap.width);
    const scale = width / bitmap.width;
    const toCanvas = (bitmap.width / cssW) * scale; // CSS px → canvas px
    const canvas = new OffscreenCanvas(width, Math.round(bitmap.height * scale));
    const ctx = canvas.getContext("2d");
    ctx.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
    ctx.fillStyle = "#9aa0a6";
    for (const r of (page && page.sensitive) || []) ctx.fillRect(r.x * toCanvas, r.y * toCanvas, r.w * toCanvas, r.h * toCanvas);
    ctx.lineWidth = 2;
    ctx.font = "bold 13px sans-serif";
    for (const c of controls) {
      if (!c.rect) continue;
      const x = c.rect.x * toCanvas, y = c.rect.y * toCanvas, w = c.rect.w * toCanvas, h = c.rect.h * toCanvas;
      const label = c.id.slice(1);
      ctx.strokeStyle = "#e0007a";
      ctx.strokeRect(x, y, w, h);
      const tw = ctx.measureText(label).width + 6;
      ctx.fillStyle = "#e0007a";
      ctx.fillRect(x, Math.max(0, y - 15), tw, 15);
      ctx.fillStyle = "#ffffff";
      ctx.fillText(label, x + 3, Math.max(11, y - 3));
    }
    const blob = await canvas.convertToBlob({ type: "image/jpeg", quality: 0.7 });
    const bytes = new Uint8Array(await blob.arrayBuffer());
    let binary = "";
    for (let i = 0; i < bytes.length; i += 0x8000) binary += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
    return `data:image/jpeg;base64,${btoa(binary)}`;
  } catch (e) {
    log("screenshot skipped", e);
    return null; // no screenshot: the planner still has the control list
  }
}

// What changed since the last step, in words the planner can use.
function pageChange(before, after, beforeControls, afterControls) {
  if (!after) return null;
  if (!before) return { first: true };
  const old = new Set((beforeControls || []).map((c) => c.label));
  return {
    newPage: before.path !== after.path || before.title !== after.title,
    dialogOpened: !before.dialog && after.dialog ? after.dialog : "",
    dialogClosed: before.dialog && !after.dialog ? before.dialog : "",
    newControls: (afterControls || []).map((c) => c.label).filter((l) => !old.has(l)).slice(0, 12),
  };
}

function cleanControls(list, goal = "") {
  if (!Array.isArray(list)) return [];
  const out = [];
  for (const c of list.slice(0, 300)) {
    const t = cleanTarget(c);
    const id = str(c && c.id, 10);
    if (t && /^c\d+$/.test(id)) out.push({ id, ...t, href: str(c.href, 80), hint: str(c.hint, 60), rect: cleanRect(c.rect) });
  }
  // goal === null: keep everything for now; planStep picks per goal before calling the backend.
  return goal !== null && out.length > MAX_CONTROLS ? pickForGoal(out, goal) : out;
}

// Pages with more controls than the backend accepts: keep the ones that look related to the goal,
// plus menus and navigation, in their original page order.
const STOP = new Set(["the", "a", "an", "to", "my", "in", "on", "of", "for", "and", "how", "do", "i", "go", "open", "find", "page", "please", "want", "can", "you", "me"]);
function goalWords(goal) {
  return norm(goal).split(/[^a-z0-9]+/).filter((w) => w.length > 1 && !STOP.has(w));
}
function pickForGoal(controls, goal) {
  const words = goalWords(goal);
  const scored = controls.map((c, i) => {
    const hay = norm(`${c.label} ${c.href} ${c.nearbyHeading} ${c.context}`);
    let s = 0;
    for (const w of words) if (hay.includes(w)) s += norm(c.label).includes(w) ? 3 : 2;
    if (/menu|dialog|panel|avatar/.test(c.hint)) s += 1;
    if (/nav|banner|header|navigation/.test(norm(c.context))) s += 0.5;
    return { c, i, s };
  });
  const keep = scored.slice().sort((a, b) => b.s - a.s || a.i - b.i).slice(0, MAX_CONTROLS);
  return keep.sort((a, b) => a.i - b.i).map((x) => x.c);
}

function cleanStart(s) {
  if (!isObj(s)) return { state: "", urlPattern: "", pageTitle: "", heading: "" };
  return { state: str(s.state, 200), urlPattern: str(s.urlPattern, 200), pageTitle: str(s.pageTitle, 80), heading: str(s.heading, 80) };
}

function cleanArgs(a) {
  if (!isObj(a)) return {};
  try { return JSON.stringify(a).length <= 300 ? JSON.parse(JSON.stringify(a)) : {}; } catch { return {}; }
}

function cleanStep(s, allowed, order) {
  const target = cleanTarget(s && s.target);
  if (!target || !allowed.includes(s.check)) return null;
  const step = { order, target, hint: str(s.hint, 160), check: s.check, checkArgs: cleanArgs(s.checkArgs) };
  if (typeof s.isFinal === "boolean") step.isFinal = s.isFinal;
  return step;
}

function cleanRoute(route, task) {
  if (!isObj(route) || !Array.isArray(route.steps)) return null;
  const allowed = ALLOWED_CHECKS[task] || [];
  const steps = [];
  for (const s of route.steps.slice(0, MAX_STEPS)) {
    const c = cleanStep(s, allowed, steps.length + 1);
    if (!c) return null; // a route with a bad step is not replayed
    steps.push(c);
  }
  return steps.length ? { version: route.version, site: route.site, task: route.task, start: route.start, steps, verifiedRuns: route.verifiedRuns } : null;
}

// ---------- state (chrome.storage.session, serialized per key) ----------

const S = chrome.storage.session;
const locks = new Map();

function locked(key, fn) {
  const prev = locks.get(key) || Promise.resolve();
  const next = prev.then(fn, fn);
  locks.set(key, next.catch(() => {}));
  return next;
}

const tabKey = (id) => `tab:${id}`;

// fn(box): box.st is the tab's state (or null). Set box.st = null to delete it.
function withTab(tabId, fn) {
  return locked(tabKey(tabId), async () => {
    const box = { st: (await S.get(tabKey(tabId)))[tabKey(tabId)] || null };
    const out = await fn(box);
    if (box.st) await S.set({ [tabKey(tabId)]: box.st });
    else await S.remove(tabKey(tabId));
    return out;
  });
}

async function readTab(tabId) {
  return (await S.get(tabKey(tabId)))[tabKey(tabId)] || null;
}

const META_DEFAULT = { ready: {}, activeTabId: null, greeted: false, muted: false, journey: null, vision: true, queue: null };

function withMeta(fn) {
  return locked("meta", async () => {
    const box = { meta: { ...META_DEFAULT, ...((await S.get("meta")).meta || {}) } };
    const out = await fn(box.meta);
    await S.set({ meta: box.meta });
    return out;
  });
}

async function readMeta() {
  return { ...META_DEFAULT, ...((await S.get("meta")).meta || {}) };
}

// ---------- talking to the panel and tabs ----------

function toPanel(type, payload) {
  try { chrome.runtime.sendMessage({ type, payload }).catch(() => {}); } catch { /* panel closed */ }
}

async function toTab(tabId, type, payload = {}) {
  try { return await chrome.tabs.sendMessage(tabId, { type, payload }); } catch { return null; }
}

function panelPayload(st, muted) {
  return {
    status: st ? st.status : "idle",
    goal: st ? st.goal : "",
    task: st ? st.task : "",
    currentStep: st ? Math.min(st.stepIndex + 1, st.totalSteps || MAX_STEPS) : 0,
    totalSteps: st && st.totalSteps ? st.totalSteps : null,
    muted: !!muted,
    verifiedRuns: st ? st.verifiedRuns : 0,
    planningCalls: st ? st.planningCalls : 0,
    currentHint: st ? st.currentHint : "",
    tutorialSteps: st && st.tutorial ? st.tutorial.steps : null,
    plan: st && Array.isArray(st.plan) ? st.plan : null,
    planIndex: st ? st.completedSteps.filter(Boolean).length : 0,
    journey: null
  };
}

async function pushState(tabId) {
  const [st, meta] = await Promise.all([tabId == null ? null : readTab(tabId), readMeta()]);
  const payload = panelPayload(st, meta.muted);
  payload.journey = journeyView(meta.journey);
  payload.vision = meta.vision !== false;
  payload.queue = queueView(meta.queue);
  toPanel("PANEL_STATE", payload);
  toPanel("PANEL_COUNTERS", { verifiedRuns: payload.verifiedRuns, planningCalls: payload.planningCalls });
  return payload;
}

let lastStatusMessage = "";
function panelStatus(status, message) {
  lastStatusMessage = message || "";
  toPanel("PANEL_STATUS", { status, message: message || "" });
}

// ---------- backend ----------

// ---------- Pond Pulse telemetry ----------
// Each user action gets one id; every backend request it causes carries that id,
// so one click that makes two requests counts as one action on the dashboard.
// The install id is random and never leaves the browser raw: the server hashes it.
const POND_PULSE = "https://47rzukjprsvm4quofxtg5bfooe0enspa.lambda-url.ap-southeast-2.on.aws";
let installId = null;
async function deviceId() {
  if (installId) return installId;
  try {
    const { blushInstallId } = await chrome.storage.local.get("blushInstallId");
    installId = typeof blushInstallId === "string" && blushInstallId ? blushInstallId : crypto.randomUUID();
    if (installId !== blushInstallId) await chrome.storage.local.set({ blushInstallId: installId });
  } catch { installId = installId || crypto.randomUUID(); }
  return installId;
}

let startAction = null;
const completeActions = new Map();
function actionFor(path, body) {
  const fresh = (name) => ({ id: crypto.randomUUID(), name });
  if (path === "/path") return (startAction = { ...fresh("start_guide"), at: Date.now() });
  if (path === "/next") {
    const first = isObj(body) && Array.isArray(body.previousSteps) && body.previousSteps.length === 0;
    if (first && startAction && Date.now() - startAction.at < 60000) return startAction;
    return fresh("next_step");
  }
  if (path === "/complete") {
    const key = isObj(body) ? body.runId : null;
    if (key && completeActions.has(key)) return completeActions.get(key); // retries are the same action
    const a = fresh("save_route");
    if (key) { completeActions.set(key, a); if (completeActions.size > 20) completeActions.delete(completeActions.keys().next().value); }
    return a;
  }
  if (path === "/ask") return fresh("ask");
  if (path === "/voice") return fresh("voice");
  return fresh("other");
}

// An action that happens entirely inside the extension (no backend request).
async function extensionEvent(action, outcome) {
  try {
    await fetch(POND_PULSE + "/telemetry", {
      method: "POST",
      headers: { "Content-Type": "application/json", "X-Blush-Device": await deviceId() },
      body: JSON.stringify({ actionId: crypto.randomUUID(), action, outcome }),
    });
  } catch { /* telemetry never interrupts Blush */ }
}

async function api(path, body) {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), TIMEOUT_MS);
  try {
    const headers = { "Content-Type": "application/json" };
    // Session storage first; local storage keeps the token across Chrome restarts.
    let { demoToken } = await S.get("demoToken");
    if (!demoToken) ({ demoToken } = await chrome.storage.local.get("demoToken"));
    if (typeof demoToken === "string" && demoToken) headers.Authorization = `Bearer ${demoToken}`;
    try {
      const action = actionFor(path, body);
      headers["X-Blush-Device"] = await deviceId();
      headers["X-Blush-Action"] = action.id;
      headers["X-Blush-Action-Name"] = action.name;
    } catch { /* telemetry headers are optional */ }
    const res = await fetch(API_BASE + path, {
      method: body === undefined ? "GET" : "POST",
      headers,
      body: body === undefined ? undefined : JSON.stringify(body),
      signal: ctrl.signal
    });
    let data = null;
    try { data = await res.json(); } catch { /* not JSON */ }
    if (!res.ok) {
      const e = new Error(data && typeof data.error === "string" ? data.error.slice(0, 120) : `HTTP ${res.status}`);
      e.status = res.status;
      throw e;
    }
    return isObj(data) ? data : {};
  } catch (e) {
    if (e.name === "AbortError") { const t = new Error("The backend took too long (30 s)."); t.network = true; throw t; }
    if (!e.status) e.network = true;
    throw e;
  } finally {
    clearTimeout(timer);
  }
}

function guideError(error, fallback) {
  if (error?.status === 401 || error?.status === 403) return "token_rejected";
  if (error?.status === 429) return "guide_limit";
  return fallback;
}

function errorText(e) {
  if (e && e.status === 401) return "This device has no valid demo token. Open Settings at the bottom of the panel and paste it.";
  if (e && e.network) return "Can't reach the KoiPilot backend. Press Repeat to try again.";
  return `Backend error: ${str(e && e.message, 120)}. Press Repeat to try again.`;
}

// ---------- which tab ----------

const isExtensionPage = (url) => typeof url === "string" && url.startsWith(chrome.runtime.getURL(""));

// The panel's tab: the active page in the panel's window if it has our content script.
// If the panel is itself a tab (dev panel), the most recent page that sent CONTENT_READY.
async function resolveTab(sender, panelWindowId = null) {
  const meta = await readMeta();
  let windowId = sender.tab ? sender.tab.windowId : (Number.isInteger(panelWindowId) ? panelWindowId : null);
  if (windowId == null) {
    try { windowId = (await chrome.windows.getLastFocused({ windowTypes: ["normal"] })).id; } catch { windowId = null; }
  }
  const [active] = await chrome.tabs.query(windowId != null ? { active: true, windowId } : { active: true, lastFocusedWindow: true });
  if (active && !(sender.tab && sender.tab.id === active.id)) {
    // Let the caller ping it: a tab can have the content script even if its CONTENT_READY was missed.
    return active.id;
  }
  const candidates = Object.entries(meta.ready)
    .filter(([, r]) => windowId == null || r.windowId === windowId)
    .sort((a, b) => b[1].at - a[1].at);
  return candidates.length ? Number(candidates[0][0]) : null;
}

// Prefer the tab with a running task (Stop, Repeat, Ask…), else resolve as above.
async function runTab(sender, panelWindowId = null) {
  const meta = await readMeta();
  if (meta.activeTabId != null) {
    const st = await readTab(meta.activeTabId);
    if (st && st.active) return meta.activeTabId;
  }
  return resolveTab(sender, panelWindowId);
}

async function forgetReady(tabId) {
  await withMeta((m) => { delete m.ready[tabId]; });
}

// ---------- the journey: one goal across many tabs and sites ----------
// A tab is temporary; the user's goal is not. The journey keeps the goal, every site visited and
// every verified step, and moves with the user when they switch tabs or the page moves to another site.

function journeyView(j) {
  if (!j) return null;
  return {
    goal: j.goal, status: j.status, steps: j.steps.slice(-20),
    sites: j.sites, current: j.currentSite || "", handoffs: j.handoffs || 0,
    offer: j.offerTabId != null
  };
}

function journeyContext(j) {
  if (!j) return null;
  return {
    sitesVisited: j.sites.slice(-8),
    stepsDone: j.steps.slice(-12).map((s) => ({ site: s.site, clicked: s.label }))
  };
}

async function beginJourney(goal, tabId, site) {
  await withMeta((m) => {
    m.journey = { id: crypto.randomUUID(), goal, status: "active", sites: [site], steps: [], tabId, currentSite: site, handoffs: 0, pendingTabId: null, childTabs: [], offerTabId: null };
  });
}

async function recordJourneyStep(site, step) {
  await withMeta((m) => {
    const j = m.journey;
    if (!j || j.status !== "active") return;
    j.steps.push({ site, label: str(step.target && step.target.label, 80), check: step.check, final: !!step.isFinal });
    if (!j.sites.includes(site)) j.sites.push(site);
  });
}

let handoffBusy = false;
// Continue the active journey in another tab (or the same tab on a new site).
async function handoff(tabId, reason) {
  const meta = await readMeta();
  const j = meta.journey;
  if (!j || j.status !== "active" || handoffBusy) return { ok: false };
  const current = tabId === j.tabId ? await readTab(tabId) : null;
  handoffBusy = true;
  try {
    const ping = await pingTab(tabId);
    if (!ping) {
      // A chrome:// page or a tab still loading: wait for it to report CONTENT_READY.
      await withMeta((m) => { if (m.journey) m.journey.pendingTabId = tabId; });
      panelStatus("journey_wait", `Your task “${j.goal}” is paused. Open a normal web page to continue.`);
      await pushState(null);
      return { ok: false, error: "unsupported_page" };
    }
    const site = hostOf(ping.url);
    if (current && current.active && current.site === site) return { ok: true }; // nothing changed
    if (j.tabId != null && j.tabId !== tabId) await stopTab(j.tabId, false, true);
    await withMeta((m) => {
      if (!m.journey) return;
      m.journey.tabId = tabId;
      m.journey.currentSite = site;
      m.journey.pendingTabId = null;
      m.journey.offerTabId = null;
      m.journey.handoffs = (m.journey.handoffs || 0) + 1;
      m.journey.awaitTab = null;
      if (!m.journey.sites.includes(site)) m.journey.sites.push(site);
    });
    panelStatus("journey", `Continuing “${j.goal}” on ${site}${j.steps.length ? ` after ${j.steps.length} verified step${j.steps.length === 1 ? "" : "s"}` : ""}.`);
    await toTab(tabId, "BLUSH_SAY", { text: `Picking up “${j.goal}” here.`, mode: "info" });
    log("journey handoff", reason, site);
    return startRun(tabId, { task: "custom", goal: j.goal, goalKey: goalKeyOf(j.goal), site }, crypto.randomUUID(), true);
  } finally {
    handoffBusy = false;
  }
}

// ---------- starting a run ----------

function mapGoal(goal, host) {
  if (host === DEMO_SHOP && /return|refund/i.test(goal)) return { task: "find_returns" };
  if (host === "github.com" && /\b(create|new|make|start)\b/i.test(goal) && /\brepo(sitory)?\b/i.test(goal) && !/\b(issue|branch|file|key|token|team|project|org)\b/i.test(goal)) return { task: "github_create_repo" };
  return { task: "custom", goal, goalKey: goalKeyOf(goal) };
}

// Several goals typed at once ("open settings, then open notifications")
// run one after another, each starting where the last one finished.
const MAX_GOALS = 8;
function splitGoals(text) {
  const parts = String(text || "")
    .replace(/\r/g, "")
    .split(/\n+|;|\.\s+(?=[A-Za-z])|,?\s*\b(?:and then|then|after that|afterwards|finally)\b\s*,?|,\s*(?:and\s+)?|\s+\d+[.)]\s+|^\s*\d+[.)]\s+/i)
    .map((g) => (g || "").replace(/^\s*(?:\d+[.)]|[-*•])\s*/, "").replace(/^(?:and|also|please)\s+/i, "").trim())
    .filter((g) => g.length >= 3);
  // "create a repo, make it private" is one goal: a part that points back
  // at the previous one ("it", "that") stays joined to it.
  const merged = [];
  for (const g of parts) {
    if (merged.length && /^(?:make|set|name|call|give|turn|change|rename|add|save)?\s*\b(?:it|its|that|this|them|there)\b/i.test(g)) merged[merged.length - 1] += " and " + g;
    else merged.push(g);
  }
  return merged.slice(0, MAX_GOALS).map((g) => g.slice(0, 200));
}

function queueView(q) {
  if (!q || !Array.isArray(q.goals) || q.goals.length < 2) return null;
  return { goals: q.goals, index: q.index };
}

async function startNextGoal(tabId) {
  const next = await withMeta((m) => {
    const q = m.queue;
    if (!q || q.index + 1 >= q.goals.length) { m.queue = null; return null; }
    q.index += 1;
    return { goal: q.goals[q.index], n: q.index + 1, total: q.goals.length, qid: q.id };
  });
  if (!next) return false;
  panelStatus("starting", `Goal ${next.n - 1} of ${next.total} done. Next: ${next.goal}`);
  // Give the page a moment to finish loading after the last click.
  let ping = null;
  for (let i = 0; i < 12 && !ping; i++) {
    await new Promise((r) => setTimeout(r, i === 0 ? 1500 : 700));
    const live = await readMeta();
    if (!live.queue || live.queue.id !== next.qid) return false; // stopped meanwhile
    ping = await pingTab(tabId);
  }
  if (!ping) {
    await withMeta((m) => { m.queue = null; });
    panelStatus("unsupported_page", `Couldn't continue with "${next.goal}" on this page.`);
    return false;
  }
  const site = hostOf(ping.url);
  await beginJourney(next.goal, tabId, site);
  await startRun(tabId, { ...mapGoal(next.goal, site), goal: next.goal, site });
  return true;
}

async function injectPageScripts(tabId) {
  try {
    const tab = await chrome.tabs.get(tabId);
    if (!/^https?:\/\//i.test(tab.url || "")) return false;
    await chrome.scripting.executeScript({ target: { tabId }, files: ["page-reader.js", "verifiers.js", "overlay.js", "content.js"] });
    await new Promise((r) => setTimeout(r, 300));
    return true;
  } catch (e) {
    log("inject failed", e);
    return false;
  }
}

async function stopTab(tabId, notify = true, keepJourney = false) {
  await toTab(tabId, "TASK_STOP");
  await withTab(tabId, (box) => { box.st = null; }); // drops every late response for this run
  await withMeta((m) => {
    if (m.activeTabId === tabId) m.activeTabId = null;
    if (!keepJourney && m.journey && m.journey.status === "active") m.journey.status = "stopped";
    if (!keepJourney) m.queue = null;
  });
  if (notify) { panelStatus("stopped", "Stopped. Blush is resting. Type a goal and press Start to begin again."); await pushState(null); }
}

const launches = new Map();

async function startRun(tabId, info, runId = crypto.randomUUID(), fromJourney = false, cancelled = () => false) {
  const meta = await readMeta();
  if (meta.activeTabId != null && meta.activeTabId !== tabId) await stopTab(meta.activeTabId, false, fromJourney);

  const st = {
    active: true, runId, tabId,
    goal: info.goal || "", goalKey: info.goalKey || "", task: info.task, site: info.site,
    start: null, stepIndex: 0, pendingCheck: null, route: null, completedSteps: [],
    planningCalls: 0, verifiedRuns: 0, muted: meta.muted, status: "starting", requestId: 1,
    currentHint: "", tutorial: info.tutorial || null,
    totalSteps: info.tutorial ? info.tutorial.steps.length : null,
    planned: null, retry: null
  };
  await withTab(tabId, (box) => { if (!cancelled()) box.st = st; });
  if (cancelled()) return { ok: false, error: "stale" };
  await withMeta((m) => { if (!cancelled()) m.activeTabId = tabId; });
  await pushState(tabId);
  if (cancelled()) return { ok: false, error: "stale" };

  // This ends passive mode in the tab; the reply carries its start state and control scan.
  const startMsg = { runId, goal: st.goal, goalKey: st.goalKey, task: st.task, site: st.site };
  let reply = await toTab(tabId, "TASK_START", startMsg);
  if (!reply || !reply.ok) {
    // After an extension reload, already-open tabs lose Blush's page script. Put it back and retry.
    if (await injectPageScripts(tabId)) reply = await toTab(tabId, "TASK_START", startMsg);
  }
  if (!reply || !reply.ok) {
    await withTab(tabId, (box) => { box.st = null; });
    panelStatus("unsupported_page", "KoiPilot can't run on this page.");
    return { ok: false, error: "unsupported_page" };
  }
  const start = cleanStart(reply.start);
  const controls = cleanControls(reply.controls, null);
  const ids = await withTab(tabId, (box) => {
    if (!box.st || box.st.runId !== runId) return null;
    box.st.start = start;
    return { runId, requestId: box.st.requestId };
  });
  if (!ids) return { ok: false, error: "stale" };

  // Already on the return policy: nothing to guide, and never look up a route from here.
  if (st.task === "find_returns" && start.state === "store_policy") {
    await toTab(tabId, "TASK_STOP");
    await withTab(tabId, (box) => { if (box.st) { box.st.active = false; box.st.status = "completed"; } });
    await toTab(tabId, "BLUSH_SAY", { text: "The return policy is already open on this page!", mode: "info" });
    panelStatus("completed", "The return policy is already open on this page.");
    await pushState(tabId);
    return { ok: true, complete: true };
  }
  return lookUpRoute(tabId, ids, controls, reply.url, reply.page);
}

function pathBody(st) {
  const body = { site: st.site, task: st.task, start: st.start };
  if (st.task === "custom") { body.goal = st.goal; body.goalKey = st.goalKey; }
  if (st.task === "tutorial" && st.tutorial) body.tutorialKey = st.tutorial.tutorialKey;
  return body;
}

// POST /path: a saved route → replay with no planning; none → plan the first step.
async function lookUpRoute(tabId, ids, controls, url, page = null) {
  const st0 = await readTab(tabId);
  if (!st0 || st0.runId !== ids.runId) return { ok: false, error: "stale" };
  let res;
  try {
    res = await api("/path", pathBody(st0));
  } catch (e) {
    await withTab(tabId, (box) => {
      if (box.st && box.st.runId === ids.runId) { box.st.status = "error"; box.st.retry = { kind: "path", controls, url, page }; }
    });
    panelStatus("error", errorText(e));
    await pushState(tabId);
    return { ok: false, error: guideError(e, "path_failed") };
  }
  const go = await withTab(tabId, (box) => {
    const st = box.st;
    if (!st || st.runId !== ids.runId || st.requestId !== ids.requestId) return null;
    st.retry = null;
    if (typeof res.verifiedRuns === "number") st.verifiedRuns = res.verifiedRuns;
    const route = cleanRoute(res.route, st.task);
    if (route) {
      st.route = route;
      st.totalSteps = st.tutorial ? st.totalSteps : route.steps.length;
      st.status = "guiding";
      return { route };
    }
    return { plan: true };
  });
  if (!go) return { ok: false, error: "stale" };
  await pushState(tabId);
  if (go.route) {
    if (res.repaired || res.routeVersion > 1) panelStatus("info", "Using the updated route for this page.");
    await toTab(tabId, "ROUTE_REPLAY", { route: go.route });
    return { ok: true, route: true };
  }
  return planStep(tabId, { controls, state: (await readTab(tabId)).start.state, url, page, reason: "new_route" });
}

// ---------- planning ----------

function currentInstruction(st) {
  if (!st.tutorial) return null;
  const s = st.tutorial.steps[st.tutorial.index];
  return s ? s.instruction : null;
}

function nextGuidable(tutorial, from) {
  for (let i = from; i < tutorial.steps.length; i++) if (!tutorial.steps[i].blocked) return i;
  return -1;
}

// POST /next with the page's controls → STEP_RESULT to the tab.
async function planStep(tabId, req) {
  const goalNow = await readTab(tabId).then((s) => (s ? s.goal || currentInstruction(s) || "" : ""));
  const journeyCtx = journeyContext((await readMeta()).journey);
  const controls = cleanControls(req.controls, goalNow);
  const prep = await withTab(tabId, (box) => {
    const st = box.st;
    if (!st || !st.active) return null;
    if (st.stepIndex >= MAX_STEPS) return { tooMany: true };
    st.requestId++;
    st.status = "planning";
    st.retry = { kind: "next", controls, state: req.state, url: req.url, reason: req.reason || null, page: req.page || null };
    const page = cleanPage(req.page);
    const change = pageChange(st.lastPage, page, st.lastControls, controls);
    st.lastPage = page;
    st.lastControls = controls.slice(0, 150).map((c) => ({ label: c.label }));
    const body = {
      runId: st.runId, site: st.site, task: st.task, start: st.start, state: str(req.state, 200), controls,
      pagePath: (() => { try { return str(new URL(req.url).pathname, 200); } catch { return ""; } })(),
      journey: journeyCtx,
      allowedChecks: ALLOWED_CHECKS[st.task] || [], previousSteps: st.completedSteps.filter(Boolean),
      page: page ? { title: page.title, path: page.path, headings: page.headings, dialog: page.dialog } : undefined,
      change: change || undefined,
      plan: Array.isArray(st.plan) ? st.plan : undefined,
      planIndex: st.completedSteps.filter(Boolean).length
    };
    body.controls = controls.map(({ rect, ...c }) => c);
    if (req.reason) body.reason = req.reason;
    if (st.task === "custom") { body.goal = st.goal; body.goalKey = st.goalKey; }
    if (st.task === "tutorial") body.instruction = str(currentInstruction(st), 300);
    return { body, runId: st.runId, requestId: st.requestId };
  });
  if (!prep) return { ok: false, error: "no_active_task" };
  if (!prep.tooMany && (await readMeta()).vision !== false && req.page) {
    prep.body.screenshot = await markedScreenshot(tabId, controls, cleanPage(req.page)) || undefined;
  }
  if (prep.tooMany) {
    panelStatus("error", "That took more than 20 steps, so I stopped.");
    return { ok: false, error: "too_many_steps" };
  }
  if (req.reason === "no_saved_target_match" || req.reason === "ambiguous_saved_target") {
    panelStatus("repairing", "This page changed. Finding the new way…");
  }
  await pushState(tabId);

  let res;
  try {
    res = await api("/next", prep.body);
  } catch (e) {
    await withTab(tabId, (box) => {
      if (box.st && box.st.runId === prep.runId && box.st.requestId === prep.requestId) box.st.status = "error";
    });
    panelStatus("error", errorText(e)); // the current step stays visible; Repeat retries
    await pushState(tabId);
    return { ok: false, error: guideError(e, "next_failed") };
  }

  const out = await withTab(tabId, (box) => {
    const st = box.st;
    if (!st || st.runId !== prep.runId || st.requestId !== prep.requestId) return null; // stale
    if (typeof res.planningCalls === "number") st.planningCalls = res.planningCalls; // backend is the truth
    if (Array.isArray(res.plan) && res.plan.length && !st.plan) st.plan = res.plan.slice(0, 8).map((s) => str(s, 120)).filter(Boolean);
    const hint = str(res.hint, 160) || "I couldn't find that here.";
    const openSite = typeof res.openSite === "string" && /^(?:[a-z0-9-]+\.)+[a-z]{2,}$/i.test(res.openSite) ? res.openSite.toLowerCase() : null;
    if (openSite && res.targetId == null) {
      st.planned = null;
      st.pendingCheck = null;
      st.currentHint = hint;
      st.retry = null;
      return { openSite, hint };
    }
    if (res.done === true) {
      st.planned = null;
      st.pendingCheck = null;
      st.currentHint = hint;
      st.retry = null;
      return { done: true, hint, hadSteps: st.completedSteps.some(Boolean), runId: st.runId };
    }
    if (res.targetId == null) {
      st.planned = null;
      st.pendingCheck = null;
      st.currentHint = hint;
      st.status = "waiting_for_user";
      st.retry = null;
      return { msg: { targetId: null, hint, check: null, checkArgs: {}, isFinal: false, source: str(res.source, 20) || "planner" } };
    }
    const c = controls.find((x) => x.id === res.targetId);
    if (!c || !prep.body.allowedChecks.includes(res.check)) { st.status = "error"; return { invalid: true }; }

    // Tutorial: only the last guidable instruction's final step ends the run.
    let isFinal = !!res.isFinal, instructionDone = false;
    if (st.task === "tutorial" && st.tutorial) {
      instructionDone = isFinal;
      isFinal = isFinal && nextGuidable(st.tutorial, st.tutorial.index + 1) === -1;
    }
    const step = {
      stepIndex: st.stepIndex,
      target: { role: c.role, label: c.label, nearbyHeading: c.nearbyHeading, context: c.context },
      hint, check: res.check, checkArgs: cleanArgs(res.checkArgs), isFinal,
      source: str(res.source, 20) || "planner"
    };
    st.planned = { ...step, instructionDone };
    st.pendingCheck = { ...step, startUrl: str(req.url, 2000) };
    st.currentHint = hint;
    st.status = "guiding";
    st.retry = null;
    return { msg: { targetId: c.id, hint, check: step.check, checkArgs: step.checkArgs, isFinal, source: step.source } };
  });
  if (!out) return { ok: false, error: "stale" };
  if (out.done) return finishAlreadyDone(tabId, out);
  if (out.openSite) return openSiteTab(tabId, out.openSite, out.hint);
  if (out.invalid) {
    panelStatus("error", "The planner returned an unusable step. Press Repeat to try again.");
    await pushState(tabId);
    return { ok: false, error: "bad_step" };
  }
  await toTab(tabId, "STEP_RESULT", out.msg);
  await pushState(tabId);
  return { ok: true };
}

// The goal needs another website. Blush swims up toward Chrome's tab bar and asks
// the person to open a new tab there; the next tab they open joins the task and
// Blush is waiting in it. Typing the address in this tab works too.
async function openSiteTab(tabId, site, hint) {
  const text = `${hint && !/^Opening /i.test(hint) ? hint + " " : ""}Open a new tab with the + at the top and go to ${site}. I'll be waiting for you there!`;
  await withMeta((m) => { if (m.journey && m.journey.status === "active") m.journey.awaitTab = { site, from: tabId, at: Date.now() }; });
  await withTab(tabId, (box) => { if (box.st) { box.st.active = false; box.st.status = "waiting_for_tab"; box.st.currentHint = text; } });
  await toTab(tabId, "BLUSH_POINT_UP", { text });
  panelStatus("journey_wait", text);
  await pushState(tabId);
  return { ok: true, waitingForTab: site };
}

// The goal is already shown on this page: say so, save any steps taken, and go on.
async function finishAlreadyDone(tabId, out) {
  if (out.hadSteps) { await toTab(tabId, "BLUSH_SAY", { text: out.hint, mode: "info" }); return completeRun(tabId, out.runId); }
  await toTab(tabId, "TASK_STOP");
  await toTab(tabId, "BLUSH_SAY", { text: out.hint, mode: "info" });
  await withTab(tabId, (box) => { if (box.st && box.st.runId === out.runId) { box.st.active = false; box.st.status = "completed"; } });
  await withMeta((m) => { if (m.activeTabId === tabId) m.activeTabId = null; });
  panelStatus("completed", out.hint);
  await pushState(tabId);
  const q = (await readMeta()).queue;
  if (q && q.index + 1 < q.goals.length) startNextGoal(tabId).catch(() => {});
  else if (q) { await withMeta((m) => { m.queue = null; }); panelStatus("completed", `All ${q.goals.length} goals done.`); await pushState(tabId); }
  return { ok: true, complete: true };
}

function reasonForMissing(semanticTarget, controls) {
  const t = cleanTarget(semanticTarget);
  if (!t) return "no_saved_target_match";
  const n = controls.filter((c) => norm(c.role) === norm(t.role) && norm(c.label) === norm(t.label)).length;
  return n > 1 ? "ambiguous_saved_target" : "no_saved_target_match";
}

// ---------- completing ----------

async function completeRun(tabId, runId) {
  const prep = await withTab(tabId, (box) => {
    const st = box.st;
    if (!st || st.runId !== runId) return null;
    st.active = false;
    st.status = "completing";
    const steps = st.completedSteps.filter(Boolean).map((s, i) => ({ ...s, order: i + 1 }));
    const body = { runId: st.runId, site: st.site, task: st.task, start: st.start, steps };
    if (st.task === "custom") { body.goal = st.goal; body.goalKey = st.goalKey; }
    if (st.task === "tutorial" && st.tutorial) body.tutorialKey = st.tutorial.tutorialKey;
    return { body };
  });
  if (!prep) return { ok: false, error: "stale" };
  await withMeta((m) => { if (m.activeTabId === tabId) m.activeTabId = null; });
  await pushState(tabId);

  let res = null, lastErr = null;
  for (let attempt = 0; attempt <= COMPLETE_RETRIES && !res; attempt++) {
    try { res = await api("/complete", prep.body); } // same runId on every retry
    catch (e) { lastErr = e; if (!e.network) break; }
  }
  await withTab(tabId, (box) => {
    const st = box.st;
    if (!st || st.runId !== runId) return;
    if (res) {
      if (typeof res.verifiedRuns === "number") st.verifiedRuns = res.verifiedRuns;
      st.status = "completed";
      st.retry = null;
    } else {
      st.status = "error";
      st.retry = { kind: "complete" };
    }
  });
  const finished = await withMeta((m) => {
    const j = m.journey;
    if (!j || j.status !== "active") return null;
    j.status = "completed";
    return { sites: j.sites.length, steps: j.steps.length };
  });
  if (res) {
    const journeyNote = finished && finished.sites > 1 ? ` Journey complete: ${finished.steps} verified steps across ${finished.sites} sites.` : "";
    panelStatus("completed", `${res.repaired ? "Route updated for the new page layout." : "Route saved."}${journeyNote}`);
  } else {
    panelStatus("error", `Couldn't save the route. ${errorText(lastErr)}`);
  }
  await pushState(tabId);
  const q = (await readMeta()).queue;
  if (q && q.index + 1 < q.goals.length) {
    startNextGoal(tabId).catch(() => {});
  } else if (q) {
    await withMeta((m) => { m.queue = null; });
    if (res) panelStatus("completed", `All ${q.goals.length} goals done.`);
    await pushState(tabId);
  }
  return { ok: !!res };
}

// ---------- retry (Repeat after a failure) ----------

async function retry(tabId, st) {
  const r = st.retry;
  if (r.kind === "path") return lookUpRoute(tabId, { runId: st.runId, requestId: st.requestId }, r.controls, r.url, r.page);
  if (r.kind === "next") return planStep(tabId, { controls: r.controls, state: r.state, url: r.url, page: r.page, reason: r.reason });
  if (r.kind === "complete") {
    await withTab(tabId, (box) => { if (box.st) box.st.retry = null; });
    return completeRun(tabId, st.runId);
  }
  return { ok: false };
}

// ---------- content → background ----------

async function onContent(type, p, sender) {
  const tabId = sender.tab.id;
  const url = sender.url || "";

  // The pond's voice mode: one step's hint, read by ElevenLabs.
  if (type === "BLUSH_VOICE") {
    if (sender.frameId !== 0) return { ok: false };
    const hint = str(p.hint, 200);
    if (!hint) return { ok: false, error: "bad_payload" };
    try {
      const res = await api("/voice", { hint });
      if (typeof res.audioBase64 !== "string" || !/^audio\//.test(String(res.mime))) throw new Error("bad audio");
      return { ok: true, audioBase64: res.audioBase64, mime: res.mime };
    } catch (e) {
      return { ok: false, error: "voice_failed", reason: str(e && e.message, 100) || "unknown error" };
    }
  }

  if (type === "BLUSH_GUIDE_START" || type === "BLUSH_GUIDE_STOP") {
    if (sender.frameId !== 0 || !/^https?:\/\//i.test(url)) return { ok: false };

    if (type === "BLUSH_GUIDE_STOP") {
      launches.delete(tabId);
      await stopTab(tabId, false);
      return { ok: true };
    }

    const goals = splitGoals(typeof p.goal === "string" ? p.goal.trim() : "");
    if (!goals.length) return { ok: false, error: "invalid_goal" };
    const goal = goals[0];
    await withMeta((m) => { m.queue = goals.length > 1 ? { id: crypto.randomUUID(), goals, index: 0 } : null; });

    const launch = crypto.randomUUID();
    launches.set(tabId, launch);
    const cancelled = () => launches.get(tabId) !== launch;

    try {
      const { demoToken: sessionToken } = await S.get("demoToken");
      const { demoToken: localToken } = await chrome.storage.local.get("demoToken");
      if (cancelled()) return { ok: false, error: "stale" };
      if (!sessionToken && !localToken) return { ok: false, error: "missing_token" };

      const site = hostOf(url);
      await beginJourney(goal, tabId, site);
      const r = await startRun(tabId, { ...mapGoal(goal, site), goal, site }, launch, false, cancelled);
      return r && !r.ok ? { ...r, message: lastStatusMessage } : r;
    } finally {
      if (!cancelled()) launches.delete(tabId);
    }
  }

  if (type === "CONTENT_READY") {
    if (sender.frameId !== 0) return { ok: true };

    const host = hostOf(url);
    await withMeta((meta) => {
      meta.ready[tabId] = {
        windowId: sender.tab.windowId,
        at: Date.now(),
        host
      };
    });

    const metaNow = await readMeta();
    if (metaNow.journey && metaNow.journey.status === "active" && metaNow.journey.pendingTabId === tabId) {
      setTimeout(() => handoff(tabId, "loaded"), 0);
      return { ok: true };
    }
    return withTab(tabId, (box) => {
      const st = box.st;
      if (!st || !st.active) return { ok: true };

      // Results from the previous page cannot update the current run.
      st.requestId++;
      if (!host || host !== st.site) {
        // Same tab, new website: the journey continues here.
        setTimeout(() => handoff(tabId, "navigated"), 0);
        return { ok: true };
      }

      return {
        ok: true,
        type: "TASK_RESUME",
        payload: {
          runId: st.runId,
          task: st.task,
          site: st.site,
          goal: st.goal || "",
          goalKey: st.goalKey || "",
          start: st.start,
          stepIndex: st.stepIndex,
          pendingCheck: st.pendingCheck,
          route: st.route,
          completedSteps: st.completedSteps
        }
      };
    });
  }

  if (type === "PAGE_SCAN") {
    return planStep(tabId, { controls: p.controls, state: p.state, url, page: p.page });
  }

  if (type === "STEP_NOT_FOUND") {
    const controls = cleanControls(p.controls, null);
    return planStep(tabId, { controls, state: p.state, url, page: p.page, reason: reasonForMissing(p.semanticTarget, controls) });
  }

  if (type === "STEP_OFF_ROUTE") {
    return planStep(tabId, { controls: p.controls, state: p.state, url, page: p.page, reason: "off_route" });
  }

  if (type === "STEP_COMPLETED") {
    const said = [];
    const out = await withTab(tabId, (box) => {
      const st = box.st;
      if (!st || !st.active || p.stepIndex !== st.stepIndex) return null;
      const allowed = ALLOWED_CHECKS[st.task] || [];
      const fallback = st.pendingCheck && st.pendingCheck.stepIndex === st.stepIndex ? st.pendingCheck : null;
      const step = cleanStep({ target: p.target || (fallback && fallback.target), hint: p.hint, check: p.check, checkArgs: p.checkArgs, isFinal: !!p.isFinal }, allowed, st.stepIndex + 1);
      if (!step) return null;
      step.isFinal = !!p.isFinal;
      st.completedSteps[st.stepIndex] = step;
      const replayed = !!st.route && !(st.planned && st.planned.stepIndex === st.stepIndex);
      // Tutorial: this instruction is done → move to the next guidable one.
      if (st.tutorial && st.planned && st.planned.stepIndex === st.stepIndex && st.planned.instructionDone) {
        const next = nextGuidable(st.tutorial, st.tutorial.index + 1);
        for (let i = st.tutorial.index + 1; i < (next === -1 ? st.tutorial.steps.length : next); i++) {
          said.push(`I'll skip step ${i + 1} ("${st.tutorial.steps[i].instruction}"): I can't guide passwords, payments or deleting things.`);
        }
        if (next !== -1) st.tutorial.index = next;
      }
      st.stepIndex++;
      st.pendingCheck = null;
      st.planned = null;
      st.status = "step_done";
      return { tutorial: st.tutorial, replayed };
    });
    if (!out) return { ok: false, error: "stale" };
    const done = await readTab(tabId);
    const last = done && done.completedSteps[done.stepIndex - 1];
    if (last) await recordJourneyStep(done.site, last);
    if (out.replayed) void extensionEvent("replay_step", "verified"); // a saved route step: checked locally, no AI call
    for (const text of said) await toTab(tabId, "BLUSH_SAY", { text, mode: "info" });
    if (out.tutorial) toPanel("PANEL_TUTORIAL_STEPS", { steps: out.tutorial.steps, currentStep: out.tutorial.index + 1 });
    await pushState(tabId);
    return { ok: true };
  }

  if (type === "TASK_COMPLETED") {
    if (typeof p.runId !== "string") return { ok: false };
    return completeRun(tabId, p.runId);
  }

  if (type === "TASK_STATUS") {
    const allowed = new Set(["guiding", "waiting_for_user", "step_done", "completed"]);
    if (!allowed.has(p.status)) return { ok: false };
    await withTab(tabId, (box) => {
      const st = box.st;
      if (!st || !st.active) return;
      if (p.status !== "completed") st.status = p.status;
      if (typeof p.hint === "string" && p.hint) st.currentHint = str(p.hint, 160);
      // Remember what's on screen so a page load can verify it (TASK_RESUME.pendingCheck).
      if (p.status === "guiding" && p.stepIndex === st.stepIndex) {
        const planned = st.planned && st.planned.stepIndex === st.stepIndex ? st.planned : null;
        const saved = !planned && st.route ? st.route.steps[st.stepIndex] : null;
        const base = planned || (saved && {
          stepIndex: st.stepIndex, target: saved.target, hint: saved.hint, check: saved.check, checkArgs: saved.checkArgs || {},
          isFinal: typeof saved.isFinal === "boolean" ? saved.isFinal : st.stepIndex === st.route.steps.length - 1, source: "route"
        });
        if (base) {
          const { instructionDone, ...step } = base;
          st.pendingCheck = { ...step, startUrl: str(url, 2000) };
        }
      }
    });
    await pushState(tabId);
    return { ok: true };
  }

  if (type === "TASK_ERROR") {
    panelStatus("error", str(p.message, 160) || "Something went wrong.");
    if (p.recoverable === false) await stopTab(tabId, false);
    await pushState(tabId);
    return { ok: true };
  }
  return { ok: false };
}

// ---------- panel → background ----------

async function pingTab(tabId) {
  if (tabId == null) return null;
  const reply = await toTab(tabId, "TASK_STATE_REQUEST");
  if (!reply || !reply.ok) { await forgetReady(tabId); return null; }
  return reply;
}

function hostOf(url) {
  try { return new URL(url).host; } catch { return ""; }
}

async function onPanel(type, p, sender) {
  if (type === "PANEL_START") {
    const text = typeof p.goal === "string" ? p.goal.trim() : "";
    const goals = splitGoals(text);
    if (!text || text.length > 1200 || !goals.length) {
      panelStatus("invalid_goal", "Type a goal (or a few, separated by commas or \"then\").");
      return { ok: false, error: "invalid_goal" };
    }
    const goal = goals[0];
    await withMeta((m) => { m.queue = goals.length > 1 ? { id: crypto.randomUUID(), goals, index: 0 } : null; });
    const tabId = await resolveTab(sender, p.windowId);
    const ping = await pingTab(tabId);
    if (!ping) { panelStatus("unsupported_page", "KoiPilot can't run on this page."); return { ok: false, error: "unsupported_page" }; }
    const site = hostOf(ping.url);
    await beginJourney(goal.slice(0, 200), tabId, site);
    return startRun(tabId, { ...mapGoal(goal, site), goal: goal.slice(0, 200), site });
  }

  if (type === "PANEL_SET_VISION") {
    await withMeta((m) => { m.vision = p.enabled !== false; });
    return { ok: true, vision: p.enabled !== false };
  }

  if (type === "PANEL_RESUME") {
    const j = (await readMeta()).journey;
    if (!j || j.status !== "active" || j.offerTabId == null) return { ok: false, error: "no_journey" };
    return handoff(j.offerTabId, "resume");
  }

  if (type === "PANEL_STOP") {
    const meta = await readMeta();
    const tabId = meta.journey && meta.journey.tabId != null ? meta.journey.tabId : await runTab(sender, p.windowId);
    if (tabId != null) await stopTab(tabId);
    await withMeta((m) => { m.queue = null; if (m.journey && m.journey.status === "active") m.journey.status = "stopped"; });
    if (tabId == null) { panelStatus("stopped", "Stopped. Blush is resting."); await pushState(null); }
    return { ok: true, stopped: true };
  }

  if (type === "PANEL_REPEAT") {
    const tabId = await runTab(sender, p.windowId);
    if (tabId == null) return { ok: false, error: "no_tab" };
    const st = await readTab(tabId);
    if (st && st.retry) return retry(tabId, st);
    await toTab(tabId, "STEP_REPEAT");
    return { ok: true };
  }

  if (type === "PANEL_SET_MUTE") {
    if (typeof p.muted !== "boolean") return { ok: false, error: "bad_payload" };
    await withMeta((m) => { m.muted = p.muted; });
    const tabId = (await readMeta()).activeTabId;
    if (tabId != null) await withTab(tabId, (box) => { if (box.st) box.st.muted = p.muted; });
    await pushState(tabId);
    return { ok: true };
  }

  if (type === "PANEL_GET_STATE") {
    const tabId = await runTab(sender, p.windowId);
    const payload = await pushState(tabId);
    return { ok: true, type: "PANEL_STATE", payload };
  }

  if (type === "PANEL_MIC_SETUP") {
    await chrome.tabs.create({ url: chrome.runtime.getURL("mic-setup.html") });
    return { ok: true };
  }

  if (type === "PANEL_PLAY_AUDIO") {
    const hint = str(p.hint, 200);
    if (!hint) return { ok: false, error: "bad_payload" };
    if ((await readMeta()).muted) return { ok: true, skipped: "muted" }; // mute skips /voice
    try {
      const res = await api("/voice", { hint });
      if (typeof res.audioBase64 !== "string" || !/^audio\//.test(String(res.mime))) throw new Error("bad audio");
      return { ok: true, audioBase64: res.audioBase64, mime: res.mime };
    } catch (e) {
      // The panel falls back to the browser's own voice and shows this reason.
      return { ok: false, error: "voice_failed", reason: str(e && e.message, 100) || "unknown error" };
    }
  }

  if (type === "PANEL_ASK") {
    const question = typeof p.question === "string" ? p.question.trim() : "";
    if (!question || question.length > 300) {
      panelStatus("invalid_question", "Ask a question of up to 300 characters.");
      return { ok: false, error: "invalid_question" };
    }
    const tabId = await runTab(sender, p.windowId);
    const st = tabId != null ? await readTab(tabId) : null;
    const page = await pingTab(tabId); // controls only if a task is running there (passive otherwise)
    const running = !!(st && st.active && page && page.active);
    let res;
    try {
      res = await api("/ask", {
        runId: running ? st.runId : crypto.randomUUID(),
        question,
        goal: running ? st.goal : "",
        site: page ? hostOf(page.url) : "",
        state: page ? str(page.state, 200) : "",
        currentHint: running ? st.currentHint : "",
        controls: running ? cleanControls(page.controls) : []
      });
    } catch (e) {
      panelStatus("error", errorText(e));
      return { ok: false, error: "ask_failed" };
    }
    const answer = str(plainAnswer(res.answer), 240) || "Hmm, I'm not sure.";
    if (page) await toTab(tabId, "BLUSH_SAY", { text: answer, mode: "answer" });
    toPanel("PANEL_ANSWER", { question, answer });
    return { ok: true };
  }

  if (type === "PANEL_TUTORIAL") {
    const text = typeof p.text === "string" ? p.text.trim() : "";
    const images = Array.isArray(p.images) ? p.images : [];
    const badImage = images.some((d) => typeof d !== "string" || !IMAGE_DATA_URL.test(d) || Math.floor((d.length - d.indexOf(",") - 1) * 3 / 4) > MAX_IMAGE_BYTES);
    if ((!text && !images.length) || text.length > 4000 || images.length > 5 || badImage) {
      panelStatus("invalid_tutorial", "Paste up to 4,000 characters of text and/or up to 5 PNG/JPEG/WebP screenshots (4 MB each).");
      return { ok: false, error: "invalid_tutorial" };
    }
    const tabId = await resolveTab(sender, p.windowId);
    const ping = await pingTab(tabId);
    if (!ping) { panelStatus("unsupported_page", "KoiPilot can't run on this page."); return { ok: false, error: "unsupported_page" }; }
    const site = hostOf(ping.url);
    const runId = crypto.randomUUID();
    const body = { runId, site };
    if (text) body.text = text;
    if (images.length) body.images = images;
    panelStatus("reading_tutorial", "Reading your instructions…");
    let res;
    try { res = await api("/tutorial", body); } catch (e) { panelStatus("error", errorText(e)); return { ok: false, error: "tutorial_failed" }; }

    const steps = (Array.isArray(res.steps) ? res.steps : []).slice(0, MAX_STEPS)
      .map((s, i) => ({ order: i + 1, instruction: str(s && s.instruction, 300), blocked: !!(s && s.blocked) }))
      .filter((s) => s.instruction);
    const tutorialKey = str(res.tutorialKey, 64);
    if (!steps.length || !/^[0-9a-f]{8,64}$/i.test(tutorialKey)) { panelStatus("error", "I couldn't read any steps from that."); return { ok: false, error: "no_steps" }; }
    const warnings = Array.isArray(res.warnings) ? res.warnings.map((w) => str(w, 160)).filter(Boolean) : [];
    if (warnings.length) panelStatus("info", warnings.join(" "));

    const tutorial = { steps, tutorialKey, index: nextGuidable({ steps }, 0) };
    toPanel("PANEL_TUTORIAL_STEPS", { steps, currentStep: tutorial.index + 1 });
    if (tutorial.index === -1) {
      await toTab(tabId, "BLUSH_SAY", { text: "Every step there needs passwords, payments or deleting things, so I can't guide it.", mode: "info" });
      return { ok: false, error: "all_blocked" };
    }
    for (let i = 0; i < tutorial.index; i++) {
      await toTab(tabId, "BLUSH_SAY", { text: `I'll skip step ${i + 1} ("${steps[i].instruction}"): I can't guide passwords, payments or deleting things.`, mode: "info" });
    }
    return startRun(tabId, { task: "tutorial", goal: "Follow the tutorial", goalKey: "", site, tutorial }, runId);
  }

  if (type === "PANEL_OPENED") {
    const tabId = await runTab(sender, p.windowId);
    const meta = await readMeta();
    if (!meta.greeted) {
      const page = await pingTab(tabId);
      if (page) {
        await withMeta((m) => { m.greeted = true; });
        await toTab(tabId, "BLUSH_SAY", { text: GREETING, mode: "greeting" });
      }
    }
    const payload = await pushState(tabId);
    return { ok: true, type: "PANEL_STATE", payload };
  }
  return { ok: false };
}

// ---------- wiring ----------

chrome.runtime.onMessage.addListener((msg, sender, sendResponse) => {
  if (!msg || typeof msg.type !== "string" || sender.id !== chrome.runtime.id) return;
  const p = isObj(msg.payload) ? msg.payload : {};
  let job;
  if (CONTENT_TYPES.has(msg.type)) {
    if (!sender.tab || sender.tab.id == null || isExtensionPage(sender.url)) return; // only content scripts
    job = onContent(msg.type, p, sender);
  } else if (PANEL_TYPES.has(msg.type)) {
    if (sender.tab && !isExtensionPage(sender.url)) return; // never from a web page's content script
    job = onPanel(msg.type, p, sender);
  } else {
    return; // unknown types are ignored
  }
  job.then((r) => sendResponse(r || { ok: true }), (e) => {
    log("handler failed", msg.type, e);
    sendResponse({ ok: false, error: "internal_error" });
  });
  return true; // async reply
});


// Tabs opened from the journey's tab (links, "open in new tab") are part of the journey.
chrome.tabs.onCreated.addListener((tab) => {
  withMeta((m) => {
    const j = m.journey;
    const asked = j && j.status === "active" && j.awaitTab && Date.now() - j.awaitTab.at < 10 * 60 * 1000;
    if (asked || (j && j.status === "active" && tab.openerTabId != null && (tab.openerTabId === j.tabId || (j.childTabs || []).includes(tab.openerTabId)))) {
      (j.childTabs ||= []).push(tab.id);
    }
  });
});

chrome.tabs.onActivated.addListener(async ({ tabId }) => {
  await withMeta((m) => { if (m.ready[tabId]) m.ready[tabId].at = Date.now(); });
  const j = (await readMeta()).journey;
  if (!j || j.status !== "active" || j.tabId === tabId) {
    if (j && j.offerTabId != null && j.tabId === tabId) { await withMeta((m) => { if (m.journey) m.journey.offerTabId = null; }); await pushState(null); }
    return;
  }
  if ((j.childTabs || []).includes(tabId) || j.tabId == null) {
    handoff(tabId, "tab_switch"); // a tab the task opened: continue automatically
  } else {
    // Any other tab (chat, mail…): ask first instead of taking it over.
    await withMeta((m) => { if (m.journey) m.journey.offerTabId = tabId; });
    panelStatus("journey_offer", `Your task “${j.goal}” is on another tab. Press “Continue my task on this tab” to bring Blush here.`);
    await pushState(j.tabId);
  }
});

chrome.tabs.onRemoved.addListener((tabId) => {
  withMeta((m) => {
    delete m.ready[tabId];
    if (m.activeTabId === tabId) m.activeTabId = null;
    if (m.journey && m.journey.tabId === tabId) m.journey.tabId = null; // the journey waits for the next tab
  });
  withTab(tabId, (box) => { box.st = null; });
});

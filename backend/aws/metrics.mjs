// Pond Pulse: live observability for the Blush backend.
// Each real application request is written once, server-side, as a small event in
// a per-minute record in DynamoDB (request id, action id, action, endpoint, status,
// measured duration, hashed device). Actions that happen entirely inside the
// extension arrive through /telemetry and are stored as extension events; they never
// count as application traffic. GET /metrics reads the last 15 minutes and computes
// every number from those events. Nothing is simulated.
import { createHash, randomUUID } from "node:crypto";
import { DynamoDBClient } from "@aws-sdk/client-dynamodb";
import { DynamoDBDocumentClient, GetCommand, UpdateCommand } from "@aws-sdk/lib-dynamodb";

const db = DynamoDBDocumentClient.from(
  new DynamoDBClient({ region: process.env.AWS_REGION || "ap-south-1" }),
  { marshallOptions: { removeUndefinedValues: true } },
);

export const TRACKED = ["/path", "/next", "/complete", "/ask", "/voice"];
const WINDOW = 15;               // heatmap columns and trend, in minutes
const ERROR_WINDOW_MS = 5 * 60000;
const DEVICE_WINDOW_MS = 2 * 60000;
const KEEP_SECONDS = 2 * 24 * 3600;

// Actions that exist in the extension, in heatmap order.
export const ACTIONS = [
  { key: "start_guide", label: "Start guide" },
  { key: "next_step", label: "Next step" },
  { key: "save_route", label: "Save route" },
  { key: "ask", label: "Ask Blush" },
  { key: "voice", label: "Blush voice" },
  { key: "replay_step", label: "Replay step" },
];
const ACTION_KEYS = new Set(ACTIONS.map((a) => a.key));
export const ROWS = [
  { key: "ask", label: "Ask Blush" },
  { key: "start_guide", label: "Start guide" },
  { key: "advance_step", label: "Advance step" },
  { key: "complete_guide", label: "Complete guide" },
  { key: "reuse_route", label: "Reuse route" },
  { key: "voice", label: "Blush voice" },
];
const BY_ENDPOINT = { "/path": "start_guide", "/next": "next_step", "/complete": "save_route", "/ask": "ask", "/voice": "voice" };
const EXT_OUTCOMES = new Set(["verified", "done"]);
const ID = /^[A-Za-z0-9-]{8,64}$/;

const minuteOf = (ms) => Math.floor(ms / 60000) * 60000;
const minuteKey = (ms) => new Date(ms).toISOString().slice(0, 16);

// Anonymous device: a short hash of the extension's random install id (or, for old
// builds without one, of IP and browser). The raw value is never stored.
export function deviceOf(event, headers = {}) {
  const install = headers["x-blush-device"];
  const http = event?.requestContext?.http || {};
  const raw = typeof install === "string" && ID.test(install) ? "install|" + install : `net|${http.sourceIp || ""}|${http.userAgent || ""}`;
  return createHash("sha256").update("blush-pulse|" + raw).digest("hex").slice(0, 10);
}

function lowerHeaders(event) {
  const out = {};
  for (const [k, v] of Object.entries(event?.headers || {})) if (typeof v === "string") out[k.toLowerCase()] = v;
  return out;
}

async function append(at, ev) {
  if (!process.env.ROUTES_TABLE) return;
  try {
    await db.send(new UpdateCommand({
      TableName: process.env.ROUTES_TABLE,
      Key: { PK: "PULSE#" + minuteKey(at), SK: "EVENTS" },
      UpdateExpression: "SET #ev = list_append(if_not_exists(#ev, :none), :one), #exp = :exp",
      ExpressionAttributeNames: { "#ev": "events", "#exp": "expiresAt" },
      ExpressionAttributeValues: { ":none": [], ":one": [ev], ":exp": Math.floor(at / 1000) + KEEP_SECONDS },
    }));
  } catch (error) {
    console.error("pulse write failed", error?.name, error?.message);
  }
}

// One application request, measured on the server.
export async function recordRequest(event, { path, status, ms, at, outcome }) {
  if (!TRACKED.includes(path)) return;
  const h = lowerHeaders(event);
  const name = ACTION_KEYS.has(h["x-blush-action-name"]) ? h["x-blush-action-name"] : BY_ENDPOINT[path];
  const requestId = randomUUID();
  const actionId = ID.test(h["x-blush-action"] || "") ? h["x-blush-action"] : requestId;
  await append(at, {
    k: "req", id: requestId, a: actionId, n: name, p: path, s: status,
    ms: Math.max(0, Math.round(ms)), t: at, d: deviceOf(event, h), o: outcome || undefined,
  });
}

// An action done entirely inside the extension. Validated, then stored as-is.
export async function recordExtensionEvent(event, body, at = Date.now()) {
  const h = lowerHeaders(event);
  const action = body?.action === "replay_step" ? "replay_step" : null;
  if (!action || !ID.test(h["x-blush-device"] || "")) return false;
  const actionId = ID.test(body?.actionId || "") ? body.actionId : randomUUID();
  await append(at, {
    k: "ext", id: randomUUID(), a: actionId, n: action, t: at, d: deviceOf(event, h),
    o: EXT_OUTCOMES.has(body?.outcome) ? body.outcome : "done",
  });
  return true;
}

function percentile(sorted, p) {
  if (!sorted.length) return null;
  return sorted[Math.min(sorted.length - 1, Math.max(0, Math.ceil((p / 100) * sorted.length) - 1))];
}

// Minutes that have finished don't change, so each container keeps them after one read.
const settled = new Map();
let cache = { at: 0, body: null };

async function readMinute(m, now) {
  if (settled.has(m)) return settled.get(m);
  let events = [];
  try {
    const res = await db.send(new GetCommand({
      TableName: process.env.ROUTES_TABLE,
      Key: { PK: "PULSE#" + minuteKey(m), SK: "EVENTS" },
      ProjectionExpression: "#ev",
      ExpressionAttributeNames: { "#ev": "events" },
    }));
    events = Array.isArray(res.Item?.events) ? res.Item.events : [];
  } catch (error) {
    console.error("pulse read failed", error?.name, error?.message);
    return [];
  }
  if (now - m > 90000) {
    settled.set(m, events);
    for (const k of settled.keys()) if (k < now - 40 * 60000) settled.delete(k);
  }
  return events;
}

export async function readMetrics(now = Date.now()) {
  if (cache.body && now - cache.at < 2000) return cache.body;
  const first = minuteOf(now) - (WINDOW - 1) * 60000;
  const minutes = Array.from({ length: WINDOW }, (_, i) => first + i * 60000);
  const lists = await Promise.all(minutes.map((m) => readMinute(m, now)));
  const events = lists.flat().filter((e) => e && typeof e.t === "number" && e.t <= now + 5000).sort((a, b) => a.t - b.t);
  const requests = events.filter((e) => e.k === "req");

  // Surface metrics.
  const rpm = requests.filter((e) => e.t > now - 60000).length;
  const trend = minutes.map((m) => requests.filter((e) => minuteOf(e.t) === m).length);
  const recent = requests.filter((e) => e.t > now - ERROR_WINDOW_MS);
  const failed = recent.filter((e) => e.s >= 400).length;
  const sorted = recent.map((e) => e.ms).sort((a, b) => a - b);
  const devices = [...new Set(events.filter((e) => e.t > now - DEVICE_WINDOW_MS).map((e) => e.d))];

  // Group requests and extension events into actions.
  const byAction = new Map();
  for (const e of events) {
    let a = byAction.get(e.a);
    if (!a) byAction.set(e.a, (a = { id: e.a, name: e.n, t: e.t, kind: e.k === "ext" ? "extension" : "app", requests: [], ext: null }));
    if (e.k === "req") a.requests.push({ id: e.id, endpoint: e.p, status: e.s, ms: e.ms, t: e.t, minute: minuteOf(e.t), outcome: e.o });
    else a.ext = { outcome: e.o };
  }
  const actions = [...byAction.values()].map((a) => {
    const failedReq = a.requests.filter((r) => r.status >= 400).length;
    const savedRoute = a.requests.some((r) => r.endpoint === "/path" && r.outcome === "saved_route");
    const outcome = a.kind === "extension" ? "extension" : failedReq ? "failed" : savedRoute ? "saved_route" : "ok";
    return { ...a, minute: minuteOf(a.t), label: ACTIONS.find((x) => x.key === a.name)?.label || a.name, outcome, failed: failedReq };
  });

  // Heatmap rows, in the order shown on the dashboard. A route lookup that found a
  // saved route is a "Reuse route" request; steps replayed from it are local events.
  const rowOf = (e) => {
    if (e.k === "ext") return "reuse_route";
    if (e.p === "/path" && e.o === "saved_route") return "reuse_route";
    return { ask: "ask", start_guide: "start_guide", next_step: "advance_step", save_route: "complete_guide", voice: "voice" }[e.n] || null;
  };
  const heatmap = ROWS.map(({ key, label }) => ({
    key, label,
    cells: minutes.map((m) => {
      const inCell = events.filter((e) => rowOf(e) === key && minuteOf(e.t) === m);
      const done = inCell.filter((e) => e.k === "req");
      const timed = done.map((r) => r.ms);
      return {
        minute: m,
        requests: done.length,
        failed: done.filter((r) => r.s >= 400).length,
        avgMs: timed.length ? Math.round(timed.reduce((x, y) => x + y, 0) / timed.length) : null,
        samples: timed.length,
        local: inCell.length - done.length,
        endpoints: [...new Set(done.map((r) => "POST " + r.p))],
      };
    }),
  }));

  const body = {
    generatedAt: now,
    minutes,
    empty: events.length === 0,
    rpm,
    trend,
    errors: { failed, total: recent.length, rate: recent.length ? failed / recent.length : 0 },
    latency: { avgMs: sorted.length ? Math.round(sorted.reduce((x, y) => x + y, 0) / sorted.length) : null, p95Ms: percentile(sorted, 95), samples: sorted.length },
    devices: { count: devices.length, ids: devices.slice(0, 24) },
    heatmap,
    actions: actions.sort((x, y) => y.t - x.t).slice(0, 80),
    requests: requests.slice(-80).map((r) => ({ id: r.id, action: r.a, row: rowOf(r), endpoint: r.p, status: r.s, ms: r.ms, t: r.t })),
  };
  cache = { at: now, body };
  return body;
}

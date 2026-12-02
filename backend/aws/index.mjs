
import { readFileSync } from "node:fs";
import { handleRequest } from "./app.mjs";
import { readMetrics, recordExtensionEvent, recordRequest } from "./metrics.mjs";

// Pond Pulse page, with Blush's own koi sprite sheet inlined so it needs no other assets.
const KOI = readFileSync(new URL("./pulse-koi.png", import.meta.url)).toString("base64");
const DASHBOARD = readFileSync(new URL("./dashboard.html", import.meta.url), "utf8").replace("__KOI_SHEET__", "data:image/png;base64," + KOI);

const page = (statusCode, type, body) => ({ statusCode, headers: { "content-type": type, "cache-control": "no-store" }, isBase64Encoded: false, body });

export async function handler(event) {
  const started = Date.now();
  const method = event?.requestContext?.http?.method || "GET";
  const rawPath = event?.rawPath || "/";

  // Pond Pulse routes: read-only pages and telemetry uploads, never counted as app traffic.
  if (method === "GET" && (rawPath === "/dashboard" || rawPath === "/pulse")) return page(200, "text/html; charset=utf-8", DASHBOARD);
  if (method === "GET" && rawPath === "/metrics") {
    try { return page(200, "application/json; charset=utf-8", JSON.stringify(await readMetrics())); }
    catch { return page(503, "application/json; charset=utf-8", JSON.stringify({ error: "Metrics unavailable" })); }
  }
  if (method === "POST" && rawPath === "/telemetry") {
    let body = null;
    try { body = JSON.parse(event.isBase64Encoded ? Buffer.from(event.body || "", "base64").toString() : event.body || "null"); } catch { /* ignored */ }
    const ok = await recordExtensionEvent(event, body, started);
    return page(ok ? 204 : 400, "text/plain", "");
  }

  const result = await appHandler(event);
  if (method === "POST") {
    let outcome;
    if (rawPath === "/path" && result.statusCode === 200) {
      try { outcome = JSON.parse(result.body)?.route ? "saved_route" : "no_saved_route"; } catch { /* not JSON */ }
    }
    await recordRequest(event, { path: rawPath, status: result.statusCode, ms: Date.now() - started, at: started, outcome });
  }
  return result;
}

async function appHandler(event) {
  try {
    const method = event?.requestContext?.http?.method || "GET";
    const path = event?.rawPath || "/";
    const query = event?.rawQueryString
      ? `?${event.rawQueryString}`
      : "";

    const host =
      event?.requestContext?.domainName || "blush.invalid";

    const url = `https://${host}${path}${query}`;

    const headers = new Headers();

    for (const [name, value] of Object.entries(
      event?.headers || {}
    )) {
      if (typeof value === "string") {
        headers.set(name, value);
      }
    }

    let body;

    if (
      event?.body &&
      method !== "GET" &&
      method !== "HEAD"
    ) {
      body = event.isBase64Encoded
        ? Buffer.from(event.body, "base64")
        : event.body;
    }

    const request = new Request(url, {
      method,
      headers,
      body
    });

    const response = await handleRequest(request);

    return {
      statusCode: response.status,
      headers: Object.fromEntries(response.headers.entries()),
      isBase64Encoded: false,
      body: await response.text()
    };
  } catch {
    return {
      statusCode: 500,
      headers: {
        "content-type": "application/json; charset=utf-8"
      },
      isBase64Encoded: false,
      body: JSON.stringify({
        error: "Internal server error"
      })
    };
  }
}

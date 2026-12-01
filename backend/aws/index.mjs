
import { handleRequest } from "./app.mjs";

export async function handler(event) {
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

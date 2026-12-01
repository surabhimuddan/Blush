// Optional model refinement through Groq's OpenAI-compatible API.
// Used only when GROQ_API_KEY (or WHACK_GROQ_KEY) is set. Every caller has an offline fallback.
import { redact } from "./secrets.mjs";

const API_URL = "https://api.groq.com/openai/v1/chat/completions";

export function modelKey() {
  return process.env.WHACK_GROQ_KEY || process.env.GROQ_API_KEY || "";
}

export async function askJson({ system, user, timeoutMs = 8000 }) {
  const key = modelKey();
  if (!key || process.env.WHACK_OFFLINE === "1") return null;
  try {
    const response = await fetch(API_URL, {
      method: "POST",
      headers: { Authorization: `Bearer ${key}`, "Content-Type": "application/json" },
      body: JSON.stringify({
        model: process.env.WHACK_MODEL || "openai/gpt-oss-20b",
        response_format: { type: "json_object" },
        messages: [{ role: "system", content: system }, { role: "user", content: redactBlock(user) }],
      }),
      signal: AbortSignal.timeout(timeoutMs),
    });
    if (!response.ok) return null;
    const data = await response.json();
    return JSON.parse(data?.choices?.[0]?.message?.content || "null");
  } catch {
    return null;
  }
}

function redactBlock(text) {
  return String(text).split("\n").map((line) => redact(line)).join("\n");
}

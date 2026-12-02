import { API_BASE } from "./config.js";

const requests = new Map();
const tokenKey = "demoToken";
const maxQuestionLength = 300;
const historyKey = (tabId) => `blushPondHistory:${tabId}`;

async function readHistory(tabId) {
  const key = historyKey(tabId);
  const stored = (await chrome.storage.session.get(key))[key];
  return Array.isArray(stored) ? stored : [];
}

// Pond Pulse: anonymous install id (hashed on the server) and one id per ask.
async function pulseHeaders() {
  try {
    let { blushInstallId } = await chrome.storage.local.get("blushInstallId");
    if (typeof blushInstallId !== "string" || !blushInstallId) {
      blushInstallId = crypto.randomUUID();
      await chrome.storage.local.set({ blushInstallId });
    }
    return { "X-Blush-Device": blushInstallId, "X-Blush-Action": crypto.randomUUID(), "X-Blush-Action-Name": "ask" };
  } catch {
    return {};
  }
}

async function readToken() {
  const session = await chrome.storage.session.get(tokenKey);
  const sessionToken = String(session[tokenKey] || "").trim();
  if (sessionToken) return sessionToken;

  const local = await chrome.storage.local.get(tokenKey);
  return String(local[tokenKey] || "").trim();
}

function backendQuestion(message) {
  const question = message.question.trim();
  const excerptLabel = "\nPage excerpt (reference only): ";
  const room = maxQuestionLength - question.length - excerptLabel.length;
  const pageText = typeof message.pageText === "string"
    ? message.pageText.slice(0, 9000).replace(/\s+/g, " ").trim()
    : "";

  if (!pageText || room < 40) return question;

  const excerpt = pageText.slice(0, room).trimEnd();
  return question + excerptLabel + excerpt;
}

function requestError(response, data) {
  if (response.status === 401 || response.status === 403) {
    return {
      ok: false,
      error: "The demo token was rejected. Check it in Blush settings.",
      settings: true,
    };
  }

  if (response.status === 429) {
    const limitReached = /demo inference limit/i.test(data?.error || "");
    return {
      ok: false,
      error: limitReached
        ? "This demo has used its AI allowance. Ask the demo owner to check the limit."
        : "The demo backend is busy. Try again shortly.",
    };
  }

  if (response.status >= 500) {
    return {
      ok: false,
      error: "The demo backend couldn’t answer right now. Try again shortly.",
    };
  }

  return {
    ok: false,
    error: `The demo backend rejected the request (HTTP ${response.status}).`,
  };
}

async function answer(tabId, site, message) {
  const question = typeof message.question === "string" ? message.question.trim() : "";
  if (!question || question.length > maxQuestionLength || typeof message.id !== "string") {
    return { ok: false, error: "Enter a question up to 300 characters." };
  }

  requests.get(tabId)?.controller.abort();
  const controller = new AbortController();
  requests.set(tabId, { id: message.id, controller });
  const timer = setTimeout(() => controller.abort("timeout"), 25000);

  try {
    const token = await readToken();
    controller.signal.throwIfAborted();

    if (!token) {
      return { ok: false, error: "Save your demo token to ask Blush.", settings: true };
    }

    const response = await fetch(API_BASE + "/ask", {
      method: "POST",
      signal: controller.signal,
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${token}`,
        ...(await pulseHeaders()),
      },
      body: JSON.stringify({ question: backendQuestion(message), site }),
    });

    const data = await response.json().catch(() => null);
    controller.signal.throwIfAborted();

    if (!response.ok) return requestError(response, data);

    const text = typeof data?.answer === "string" ? data.answer.trim().slice(0, 1200) : "";
    if (!text) {
      return { ok: false, error: "The demo backend returned an empty answer. Try again." };
    }

    try {
      const history = [...await readHistory(tabId), text].slice(-30);
      controller.signal.throwIfAborted();
      await chrome.storage.session.set({ [historyKey(tabId)]: history });
      return { ok: true, text, history };
    } catch (error) {
      if (controller.signal.aborted) throw error;
      return { ok: true, text };
    }
  } catch {
    if (controller.signal.aborted) {
      const timedOut = controller.signal.reason === "timeout";
      return {
        ok: false,
        error: timedOut ? "Blush’s request timed out. Try again." : "Request stopped.",
      };
    }

    return {
      ok: false,
      error: "Blush couldn’t reach the demo backend. Check your connection and try again.",
    };
  } finally {
    clearTimeout(timer);
    if (requests.get(tabId)?.controller === controller) requests.delete(tabId);
  }
}

chrome.runtime.onMessage.addListener((message, sender, reply) => {
  const tabId = sender.tab?.id;
  if (sender.id !== chrome.runtime.id || sender.frameId !== 0 ||
      !Number.isInteger(tabId) || !/^https?:\/\//i.test(sender.url || "")) return;

  switch (message?.type) {
    case "BLUSH_POND_ASK":
      void answer(tabId, new URL(sender.url).hostname, message).then(reply);
      return true;

    case "BLUSH_POND_CANCEL": {
      const request = requests.get(tabId);
      if (request?.id === message.id) request.controller.abort();
      reply({ ok: true });
      return;
    }

    case "BLUSH_POND_HISTORY":
      void readHistory(tabId).then(
        (history) => reply({ ok: true, history }),
        () => reply({ ok: false }),
      );
      return true;

    case "BLUSH_POND_OPTIONS":
      void chrome.runtime.openOptionsPage().then(
        () => reply({ ok: true }),
        () => reply({ ok: false }),
      );
      return true;
  }
});

chrome.tabs.onRemoved.addListener((tabId) => {
  requests.get(tabId)?.controller.abort();
  void chrome.storage.session.remove(historyKey(tabId)).catch(() => {});
});
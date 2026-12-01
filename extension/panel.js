const form = document.querySelector("#goal-form");
const goalInput = document.querySelector("#goal");
const startButton = document.querySelector("#start");
const askButton = document.querySelector("#ask");
const repeatButton = document.querySelector("#repeat");
const listenButton = document.querySelector("#listen");
const stopButton = document.querySelector("#stop");
const hint = document.querySelector("#hint");
const planningCalls = document.querySelector("#planning-calls");
const verifiedRuns = document.querySelector("#verified-runs");

const runtime = globalThis.chrome?.runtime;
let latestSpeech = "";
let audioPlayer = null;
let audioUrl = null;

function setLatestSpeech(text) {
  latestSpeech = typeof text === "string" ? text.trim().slice(0, 200) : "";
  if (listenButton) listenButton.disabled = !latestSpeech;
}

function stopAudio() {
  if (audioPlayer) {
    audioPlayer.pause();
    audioPlayer.src = "";
    audioPlayer = null;
  }
  if (audioUrl) {
    URL.revokeObjectURL(audioUrl);
    audioUrl = null;
  }
}

async function playAudio(payload) {
  if (typeof payload?.audioBase64 !== "string" || payload.mime !== "audio/mpeg") {
    hint.textContent = "Blush couldn't play that audio. The text is still available.";
    return;
  }

  try {
    const raw = atob(payload.audioBase64);
    const bytes = new Uint8Array(raw.length);
    for (let i = 0; i < raw.length; i++) bytes[i] = raw.charCodeAt(i);
    stopAudio();
    audioUrl = URL.createObjectURL(new Blob([bytes], { type: "audio/mpeg" }));
    audioPlayer = new Audio(audioUrl);
    audioPlayer.onended = stopAudio;
    audioPlayer.onerror = () => {
      stopAudio();
      hint.textContent = "Blush couldn't play that audio. The text is still available.";
    };
    await audioPlayer.play();
    hint.textContent = "Playing Blush's voice…";
  } catch {
    stopAudio();
    hint.textContent = "Blush couldn't play that audio. The text is still available.";
  }
}

// Counts status messages so a failed action never hides the real error text.
let statusSeq = 0;

// Model answers can contain markdown; the hint shows plain text.
function plainText(text) {
  return text
    .replace(/```[a-z]*\n?/gi, "")
    .replace(/\*\*(.+?)\*\*/g, "$1")
    .replace(/__(.+?)__/g, "$1")
    .replace(/`([^`]+)`/g, "$1")
    .replace(/^#{1,6}\s+/gm, "")
    .replace(/^\s*[-*]\s+/gm, "• ")
    .trim();
}

const RUNNING = new Set(["starting", "planning", "guiding", "waiting_for_user", "step_done", "completing", "repairing"]);

// Buttons follow the run state, so Start works again after a run ends or fails.
function syncButtons(status) {
  const running = RUNNING.has(status);
  const failed = status === "error";
  startButton.disabled = running;
  repeatButton.disabled = !(running || failed);
  stopButton.disabled = !(running || failed);
}

function showUpdate(message) {
  const { type, payload } = message ?? {};
  if (!payload || typeof payload !== "object") return;

  if (type === "PANEL_STATUS" && typeof payload.message === "string") {
    statusSeq++;
    if (payload.message) hint.textContent = payload.message;
  }

  if (type === "PANEL_ANSWER" && typeof payload.answer === "string") {
    const answer = plainText(payload.answer);
    hint.textContent = answer;
    setLatestSpeech(answer);
  }

  if (type === "PANEL_AUDIO") {
    void playAudio(payload);
  }

  if (type === "PANEL_STATE" || type === "PANEL_COUNTERS") {
    if (type === "PANEL_STATE" && typeof payload.currentHint === "string") {
      setLatestSpeech(payload.currentHint);
    }
    if (type === "PANEL_STATE" && typeof payload.status === "string") {
      syncButtons(payload.status);
    }
    if (Number.isInteger(payload.planningCalls) && payload.planningCalls >= 0) {
      planningCalls.value = String(payload.planningCalls);
    }

    if (Number.isInteger(payload.verifiedRuns) && payload.verifiedRuns >= 0) {
      verifiedRuns.value = String(payload.verifiedRuns);
    }
  }
}

// The side panel's own window, so the extension acts on the tab next to this panel
// and not on whichever Chrome window happened to be focused last.
let panelWindowId = null;
globalThis.chrome?.windows?.getCurrent?.().then((w) => { panelWindowId = w.id; }).catch(() => {});

async function send(type, payload = {}) {
  try {
    const seq = statusSeq;
    if (panelWindowId == null && globalThis.chrome?.windows?.getCurrent) {
      try { panelWindowId = (await chrome.windows.getCurrent()).id; } catch { /* keep null */ }
    }
    const reply = await runtime.sendMessage({ type, payload: { ...payload, windowId: panelWindowId } });
    showUpdate(reply);

    if (reply?.ok === false) {
      if (type !== "PANEL_ASK" && seq === statusSeq) {
        hint.textContent = "KoiPilot couldn't complete that action. Try again.";
      }
      return false;
    }

    return true;
  } catch {
    hint.textContent = "The extension connection is unavailable.";
    return false;
  }
}

async function askQuestion() {
  if (askButton.disabled) return;

  const question = goalInput.value.trim();

  if (!question || question.length > 300) {
    hint.textContent = "Enter a question up to 300 characters.";
    goalInput.focus();
    return;
  }

  askButton.disabled = true;
  const waitingMessage = "Thinking…";
  hint.textContent = waitingMessage;

  try {
    await send("PANEL_ASK", { question });

    if (hint.textContent === waitingMessage) {
      hint.textContent = "KoiPilot couldn't answer. Try again.";
    }
  } finally {
    askButton.disabled = false;
  }
}

// Demo token: saved per browser profile, so every new device or Google account pastes it once.
const tokenInput = document.querySelector("#token");
const tokenStatus = document.querySelector("#token-status");
const settings = document.querySelector("#settings");

async function showTokenState() {
  if (!globalThis.chrome?.storage?.local || !tokenStatus) return;
  const { demoToken } = await chrome.storage.local.get("demoToken");
  tokenStatus.textContent = demoToken ? "Token saved on this device." : "No token on this device yet. Paste it to use KoiPilot.";
  if (!demoToken && settings) settings.open = true;
}

document.querySelector("#save-token")?.addEventListener("click", async () => {
  const value = tokenInput.value.trim();
  if (!value) { tokenStatus.textContent = "Paste the token first."; return; }
  await chrome.storage.local.set({ demoToken: value });
  await chrome.storage.session?.remove?.("demoToken");
  tokenInput.value = "";
  tokenStatus.textContent = "Token saved on this device.";
  settings.open = false;
});

if (runtime?.id) {
  void showTokenState();
  runtime.onMessage.addListener(showUpdate);
  startButton.disabled = false;
  askButton.disabled = false;
  void send("PANEL_GET_STATE");

  askButton.addEventListener("click", (event) => {
    event.preventDefault();
    void askQuestion();
  });

  goalInput.addEventListener("keydown", (event) => {
    if (event.key !== "Enter" || event.isComposing) return;

    event.preventDefault();
    if (!event.repeat && !startButton.disabled) form.requestSubmit(startButton);
  });

  form.addEventListener("submit", async (event) => {
    event.preventDefault();
    if (event.submitter !== startButton || startButton.disabled) return;

    const goal = goalInput.value.trim();
    if (!goal) return;

    startButton.disabled = true;
    const started = await send("PANEL_START", { goal });
    startButton.disabled = false;
    if (started) {
      repeatButton.disabled = false;
      stopButton.disabled = false;
    }
    void send("PANEL_GET_STATE");
  });

  repeatButton.addEventListener("click", () => {
    void send("PANEL_REPEAT");
  });

  listenButton.addEventListener("click", async () => {
    if (!latestSpeech || listenButton.disabled) return;
    listenButton.disabled = true;
    hint.textContent = "Preparing Blush's voice…";
    const ok = await send("PANEL_PLAY_AUDIO", { hint: latestSpeech });
    if (!ok) hint.textContent = "Voice isn't available right now. The text is still available.";
    listenButton.disabled = !latestSpeech;
  });

  stopButton.addEventListener("click", async () => {
    if (await send("PANEL_STOP")) {
      startButton.disabled = false;
      repeatButton.disabled = true;
      stopButton.disabled = true;
    }
  });
} else {
  hint.textContent = "Layout preview. Open KoiPilot from the Chrome extension to start.";
}

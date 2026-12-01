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
  try { globalThis.speechSynthesis?.cancel(); } catch { /* not available */ }
  listenButton?.classList.remove("speaking");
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
    audioPlayer.onplay = () => listenButton?.classList.add("speaking");
    await audioPlayer.play();
    hint.textContent = latestSpeech || "Playing Blush's voice…";
  } catch {
    stopAudio();
    hint.textContent = "Blush couldn't play that audio. The text is still available.";
  }
}

// Chrome's built-in voice: used when ElevenLabs is unavailable, so Listen always works.
function speakWithBrowser(text, note) {
  const synth = globalThis.speechSynthesis;
  if (!synth || !text) { hint.textContent = "This browser can't speak. The text is still available."; return; }
  synth.cancel();
  const utterance = new SpeechSynthesisUtterance(text);
  const voices = synth.getVoices();
  utterance.voice = voices.find((v) => /en[-_](IN|GB|US)/i.test(v.lang) && /female|zira|samantha|google/i.test(v.name)) || voices.find((v) => /^en/i.test(v.lang)) || null;
  utterance.rate = 1;
  utterance.onstart = () => listenButton?.classList.add("speaking");
  utterance.onend = utterance.onerror = () => listenButton?.classList.remove("speaking");
  synth.speak(utterance);
  hint.textContent = note ? `${text}\n\n(${note})` : text;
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
  document.body.classList.toggle("running", running);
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
    if (type === "PANEL_STATE") {
      renderJourney(payload.journey);
      renderPlan(payload.plan, payload.planIndex, payload.status);
      renderQueue(payload.queue, payload.status);
      const vision = document.querySelector("#vision");
      if (vision && typeof payload.vision === "boolean") vision.checked = payload.vision;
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

// ---------- speech to text: speak the goal ----------
const micButton = document.querySelector("#mic");
const Recognition = globalThis.SpeechRecognition || globalThis.webkitSpeechRecognition;
let recognizer = null;

function stopListening() {
  if (recognizer) { try { recognizer.stop(); } catch { /* already stopped */ } }
}

function startListening() {
  if (!Recognition) { hint.textContent = "Speech input isn't available in this browser. Type your goal instead."; return; }
  if (recognizer) { stopListening(); return; } // second press stops
  stopAudio(); // don't listen to Blush's own voice
  recognizer = new Recognition();
  recognizer.lang = navigator.language || "en-IN";
  recognizer.interimResults = true;
  recognizer.maxAlternatives = 1;
  let finalText = "";
  micButton.classList.add("listening");
  hint.textContent = "Listening… say what you want to do.";
  recognizer.onresult = (event) => {
    let interim = "";
    for (let i = event.resultIndex; i < event.results.length; i++) {
      const piece = event.results[i][0].transcript;
      if (event.results[i].isFinal) finalText += piece; else interim += piece;
    }
    goalInput.value = (finalText + interim).trim();
  };
  recognizer.onerror = (event) => {
    if (event.error === "not-allowed" || event.error === "service-not-allowed") {
      hint.textContent = "Allow the microphone once in the tab that just opened, then press 🎤 again.";
      void runtime.sendMessage({ type: "PANEL_MIC_SETUP", payload: {} });
    } else if (event.error === "no-speech") {
      hint.textContent = "I didn't hear anything. Press 🎤 and try again.";
    } else {
      hint.textContent = `Speech input stopped (${event.error}). You can type instead.`;
    }
  };
  recognizer.onend = () => {
    micButton.classList.remove("listening");
    recognizer = null;
    const goal = finalText.trim();
    if (goal) {
      goalInput.value = goal;
      hint.textContent = `Heard: “${goal}”. Starting…`;
      if (!startButton.disabled) form.requestSubmit(startButton); // speaking a goal starts it
    }
  };
  try { recognizer.start(); } catch { micButton.classList.remove("listening"); recognizer = null; }
}

micButton?.addEventListener("click", startListening);

// The plan: the whole route Blush expects, ticked off as each step is verified.
function renderQueue(q, status) {
  const card = document.querySelector("#queue-card");
  const list = document.querySelector("#queue-steps");
  if (!card || !list) return;
  if (!q || !Array.isArray(q.goals) || q.goals.length < 2) { card.hidden = true; return; }
  card.hidden = false;
  list.replaceChildren(...q.goals.map((text, i) => {
    const li = document.createElement("li");
    li.textContent = text;
    if (i < q.index || (i === q.index && status === "completed")) li.className = "done";
    else if (i === q.index) li.className = "now";
    return li;
  }));
}

function renderPlan(plan, index, status) {
  const card = document.querySelector("#plan-card");
  const list = document.querySelector("#plan-steps");
  if (!card || !list) return;
  if (!Array.isArray(plan) || !plan.length) { card.hidden = true; return; }
  card.hidden = false;
  const finished = status === "completed";
  list.replaceChildren(...plan.map((text, i) => {
    const li = document.createElement("li");
    li.textContent = text;
    if (finished || i < index) li.className = "done";
    else if (i === index) li.className = "now";
    return li;
  }));
}

document.querySelector("#vision")?.addEventListener("change", (event) => {
  void runtime.sendMessage({ type: "PANEL_SET_VISION", payload: { enabled: event.target.checked } });
});

// The journey: one goal followed across tabs and websites.
const journeyCard = document.querySelector("#journey-card");
const journeySummary = document.querySelector("#journey-summary");
const journeySteps = document.querySelector("#journey-steps");

function renderJourney(j) {
  if (!journeyCard) return;
  if (!j || !j.goal) { journeyCard.hidden = true; const r = document.querySelector("#resume"); if (r) r.hidden = true; return; }
  journeyCard.hidden = false;
  if (j.status === "active") stopButton.disabled = false; // a paused journey can still be stopped
  const resume = document.querySelector("#resume");
  if (resume) resume.hidden = !(j.status === "active" && j.offer);
  const state = j.status === "completed" ? "Completed" : j.status === "stopped" ? "Stopped" : "In progress";
  const where = j.sites.length > 1 ? ` across ${j.sites.length} sites` : j.sites[0] ? ` on ${j.sites[0]}` : "";
  journeySummary.textContent = `${state}: “${j.goal}”${where}${j.status === "active" && j.current ? `, now on ${j.current}` : ""}.`;
  journeySteps.replaceChildren(...j.steps.map((s) => {
    const li = document.createElement("li");
    li.textContent = `${s.label}${s.final ? " ✓" : ""} `;
    const site = document.createElement("span");
    site.className = "site";
    site.textContent = s.site;
    li.append(site);
    return li;
  }));
  if (j.status === "active" && !j.steps.length) {
    const li = document.createElement("li");
    li.textContent = "Switch tabs or websites any time. Blush keeps the task.";
    journeySteps.append(li);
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

  document.querySelector("#resume")?.addEventListener("click", () => {
    void send("PANEL_RESUME");
  });

  repeatButton.addEventListener("click", () => {
    void send("PANEL_REPEAT");
  });

  listenButton.addEventListener("click", async () => {
    if (!latestSpeech || listenButton.disabled) return;
    if (listenButton.classList.contains("speaking")) { stopAudio(); return; } // second click stops
    listenButton.disabled = true;
    hint.textContent = "Preparing Blush's voice…";
    let reply = null;
    try { reply = await runtime.sendMessage({ type: "PANEL_PLAY_AUDIO", payload: { hint: latestSpeech, windowId: panelWindowId } }); } catch { reply = null; }
    listenButton.disabled = false;
    if (reply?.ok && typeof reply.audioBase64 === "string") {
      await playAudio(reply);
    } else if (reply?.skipped === "muted") {
      hint.textContent = "Voice is muted.";
    } else {
      // ElevenLabs failed (limit, key, network): the browser voice reads it instead.
      speakWithBrowser(latestSpeech, `ElevenLabs unavailable: ${reply?.reason || "no reply"}. Using the browser voice.`);
    }
  });

  stopButton.addEventListener("click", async () => {
    stopAudio(); // voice stops immediately, even before the extension answers
    stopButton.disabled = true;
    const ok = await send("PANEL_STOP");
    startButton.disabled = false;
    repeatButton.disabled = true;
    if (!ok) stopButton.disabled = false;
    void send("PANEL_GET_STATE");
  });
} else {
  hint.textContent = "Layout preview. Open KoiPilot from the Chrome extension to start.";
}

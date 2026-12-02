(() => {
  if (window !== window.top) return;

  const KP = globalThis.KP;
  if (KP.pond) {
    KP.pond.toggle();
    return;
  }

  // A tab can still contain the previous version's overlay after a reload.
  document.getElementById("blush-pond-host")?.remove();

  const host = document.createElement("div");
  host.id = "blush-pond-host";
  host.style.cssText = "all:initial!important;position:fixed!important;top:0!important;"
    + "left:0!important;pointer-events:none!important;z-index:2147483647!important";
  const root = host.attachShadow({ mode: "closed" });

  function make(tag, parent, className, text) {
    const el = document.createElement(tag);
    if (className) el.className = className;
    if (text) el.textContent = text;
    parent.append(el);
    return el;
  }

  make("style", root, "", `
    :host { color-scheme: light; }
    * { box-sizing: border-box; }
    [hidden] { display: none !important; }
    section {
      position: relative; width: var(--width); color: #302039;
      font: 13px/1.4 system-ui, sans-serif;
      user-select: none;
    }
    section.minimized { width: 25px; height: 24px; }
    .stage { position: relative; }
    canvas {
      display: block; width: 100%; cursor: grab; touch-action: none;
      image-rendering: pixelated; pointer-events: auto;
    }
    canvas:active { cursor: grabbing; }
    .active canvas { filter: drop-shadow(0 0 6px #66dfbf); }
    .bubble, form {
      padding: 6px 8px; border: 2px solid #382741; background: #fff5df;
      box-shadow: 2px 2px #382741; pointer-events: auto;
    }
    .bubble {
      margin: 0 29px 5px 0; max-height: min(128px, 26vh);
      overflow: auto; overflow-wrap: anywhere; user-select: text;
    }
    .row { display: flex; justify-content: center; gap: 4px; margin-top: 4px; }
    button {
      position: relative; border: 2px solid #382741; background: #fff5df;
      color: #382741; box-shadow: 2px 2px #382741; pointer-events: auto;
      cursor: pointer; font: inherit; padding: 0 4px;
    }
    button:hover, button:focus-visible, button[aria-pressed="true"] { background: #f9d6a3; }
    button:focus-visible, input:focus-visible { outline: 2px solid #236a63; outline-offset: 2px; }
    button:disabled { opacity: .55; cursor: wait; }
    .row button {
      display: grid; place-items: center; padding: 0;
      width: var(--control); height: var(--control);
    }
    svg { width: 68%; height: 68%; fill: currentColor; }
    .tooltip {
      display: none; position: absolute; z-index: 2; bottom: calc(100% + 7px);
      left: 50%; transform: translateX(-50%); pointer-events: none;
      padding: 2px 5px; border: 2px solid #382741; background: #fff5df;
      color: #382741; box-shadow: 2px 2px #382741; white-space: nowrap;
    }
    button:hover .tooltip, button:focus-visible .tooltip { display: block; }
    .toggle { position: absolute; top: 0; right: 0; width: 24px; height: 22px; }
    .resize {
      position: absolute; right: 0; bottom: 0; width: 18px; height: 18px;
      padding: 0; touch-action: none; cursor: nwse-resize;
    }
    form { display: flex; gap: 5px; margin-top: 7px; }
    input { width: 100%; min-width: 0; font: inherit; }
    .settings { display: block; margin: 5px 2px 2px; }
  `);

  const widget = make("section", root);
  widget.setAttribute("aria-label", "Blush pond");
  const body = make("div", widget);
  const bubble = make("div", body, "bubble");
  const status = make("div", bubble);
  status.setAttribute("role", "status");
  const stage = make("div", body, "stage");
  const canvas = make("canvas", stage);
  canvas.width = 128;
  canvas.height = 80;
  canvas.setAttribute("aria-label", "Pixel-art woodland pond");
  const ctx = canvas.getContext("2d", { willReadFrequently: true });

  function labeledButton(parent, label, text, className) {
    const el = make("button", parent, className, text);
    el.type = "button";
    el.setAttribute("aria-label", label);
    return el;
  }

  const resize = labeledButton(stage, "Resize pond", "⌟", "resize");
  resize.title = "Drag to resize, or use the arrow keys";
  const row = make("div", body, "row");
  row.setAttribute("role", "group");
  row.setAttribute("aria-label", "Pond controls");
  const form = make("form", body);
  form.hidden = true;
  const input = make("input", form);
  input.type = "text";
  input.maxLength = 600;
  input.placeholder = "What do you want to do?";
  input.setAttribute("aria-label", "What should Blush guide you to?");
  const submit = make("button", form, "", "Guide me");
  submit.type = "submit";
  const minimize = labeledButton(widget, "Minimize pond", "−", "toggle");
  minimize.title = "Minimize pond";
  minimize.setAttribute("aria-expanded", "true");
  const settings = labeledButton(bubble, "Open Blush settings", "Open settings", "settings");

  const layoutKey = "blushPondLayout";
  const motion = matchMedia("(prefers-reduced-motion: reduce)");
  const clamp = (n, low, high) => Math.max(low, Math.min(high, n));
  let size = 260;
  let x = innerWidth - size - 20;
  let y = innerHeight - 225;
  let gesture;
  let frame = 0;
  let timer;
  let currentHint = "";
  let guiding = false;
  let requestId;
  let speech;

  function layout() {
    if (!host.isConnected) return;

    const width = Math.min(size, Math.max(1, innerWidth - 8),
      Math.max(1, Math.floor((innerHeight - 100) / 0.625)));

    widget.style.setProperty("--width", width + "px");
    widget.style.setProperty("--control", clamp(Math.round(width / 8), 20, 58) + "px");
    x = clamp(x, 0, Math.max(0, innerWidth - widget.offsetWidth));
    y = clamp(y, 0, Math.max(0, innerHeight - widget.offsetHeight));
    host.style.setProperty("transform", "translate(" + x + "px," + y + "px)", "important");
  }

  function saveLayout() {
    void chrome.storage.local.set({ [layoutKey]: { x, y, width: size } }).catch(() => {});
  }

  function show(text = "", openSettings = false) {
    status.textContent = text;
    bubble.hidden = !text;
    settings.hidden = !openSettings;
    layout();
  }

  function setActive(active) {
    widget.classList.toggle("active", active);
    start.setAttribute("aria-pressed", String(active));
  }

  function setBusy(busy) {
    start.disabled = busy;
    submit.disabled = busy;
    submit.textContent = busy ? "Finding…" : "Guide me";
  }

  function cancelSpeech() {
    if (speech) window.speechSynthesis?.cancel();
    speech = null;
  }

  function stop(message) {
    stopVoice();
    const wasRunning = requestId || guiding || KP.guideActive?.();
    requestId = null;
    guiding = false;

    if (wasRunning) {
      void chrome.runtime.sendMessage({ type: "BLUSH_GUIDE_STOP" }).catch(() => {});
    }

    setBusy(false);
    setActive(false);
    cancelSpeech();
    currentHint = "";
    show(message);
  }

  async function guide(goal) {
    if (requestId || guiding) return;
    if (!goal) {
      setQuery(true);
      return;
    }

    const id = Symbol();
    requestId = id;
    setBusy(true);
    cancelSpeech();
    show("Blush is finding the first step…");

    try {
      const result = await chrome.runtime.sendMessage({
        type: "BLUSH_GUIDE_START",
        payload: { goal },
      });

      if (requestId !== id) return;

      if (result?.ok) {
        if (input.value.trim() === goal) input.value = "";
        setQuery(false);
        if (!result.complete) {
          guiding = true;
          setActive(true);
        }
        show();
        return;
      }

      const needsToken = result?.error === "missing_token" || result?.error === "token_rejected";
      if (needsToken) show("Save a valid demo token to start guiding.", true);
      else if (result?.error === "guide_limit") show("The demo backend is busy or has reached its limit.");
      else show(result?.message || "Blush couldn’t start this route. Check the page and try again.");
    } catch {
      if (requestId === id) show("Blush lost the extension connection. Refresh this tab and try again.");
    } finally {
      if (requestId === id) {
        requestId = null;
        setBusy(false);
      }
    }
  }

  function control(label, path, action) {
    const el = labeledButton(row, label);
    const ns = "http://www.w3.org/2000/svg";
    const svg = document.createElementNS(ns, "svg");
    svg.setAttribute("viewBox", "0 0 16 16");
    svg.setAttribute("aria-hidden", "true");

    const icon = document.createElementNS(ns, "path");
    icon.setAttribute("d", path);
    icon.setAttribute("fill-rule", "evenodd");
    svg.append(icon);
    el.append(svg);

    make("span", el, "tooltip", label).setAttribute("aria-hidden", "true");
    el.addEventListener("click", action);
    return el;
  }

  const start = control("Start", "M4 2L14 8 4 14Z", () => void guide(input.value.trim()));
  start.setAttribute("aria-pressed", "false");

  control("Stop", "M4 4H12V12H4Z", () => {
    stop("Session stopped.");
  });

  const query = control(
    "Type a goal",
    "M1 4H15V12H1Z M2 5H14V11H2Z M3 6H5V7H3Z M6 6H8V7H6Z M9 6H11V7H9Z M4 9H12V10H4Z",
    () => setQuery(form.hidden),
  );
  query.setAttribute("aria-expanded", "false");

  function setQuery(open) {
    form.hidden = !open;
    query.setAttribute("aria-expanded", String(open));
    layout();
    if (open) input.focus({ preventScroll: true });
  }

  control(
    "Listen to hint",
    "M1 6H4L8 3V13L4 10H1Z M10 6H11V10H10Z M12 4H13V6H14V10H13V12H12V10H13V6H12Z",
    () => {
      if (!currentHint) return show("Start guidance to hear the current instruction.");
      if (!window.speechSynthesis) return show("Speech playback is unavailable.");

      cancelSpeech();
      speech = new SpeechSynthesisUtterance(currentHint);
      window.speechSynthesis.speak(speech);
    },
  );

  // ---------- Voice: talk to Blush, and she answers in the ElevenLabs voice ----------
  let voiceMode = false;
  let recognizer = null;
  let audioCtx = null;
  let audioSource = null;
  let voiceTurn = 0;

  function stopAudio() {
    voiceTurn++;
    try { audioSource?.stop(); } catch { /* already ended */ }
    audioSource = null;
    window.speechSynthesis?.cancel();
  }

  function stopVoice() {
    voiceMode = false;
    try { recognizer?.abort(); } catch { /* not listening */ }
    recognizer = null;
    stopAudio();
    voice.setAttribute("aria-pressed", "false");
  }

  function browserVoice(text) {
    if (!window.speechSynthesis) return;
    window.speechSynthesis.cancel();
    window.speechSynthesis.speak(new SpeechSynthesisUtterance(text));
  }

  // ElevenLabs audio comes back as base64 from the extension. It is decoded with
  // Web Audio, so a page's media rules can't block it; the browser voice is the fallback.
  async function speak(text) {
    if (!text) return;
    stopAudio();
    const turn = voiceTurn;
    try {
      const reply = await chrome.runtime.sendMessage({ type: "BLUSH_VOICE", payload: { hint: text } });
      if (turn !== voiceTurn) return;
      if (!reply?.ok || !reply.audioBase64) throw new Error(reply?.reason || "voice unavailable");
      const bytes = Uint8Array.from(atob(reply.audioBase64), (c) => c.charCodeAt(0));
      audioCtx ||= new AudioContext();
      if (audioCtx.state === "suspended") await audioCtx.resume();
      const buffer = await audioCtx.decodeAudioData(bytes.buffer);
      if (turn !== voiceTurn) return;
      audioSource = audioCtx.createBufferSource();
      audioSource.buffer = buffer;
      audioSource.connect(audioCtx.destination);
      audioSource.start();
    } catch {
      if (turn === voiceTurn) browserVoice(text);
    }
  }

  function listen() {
    const Recognition = window.SpeechRecognition || window.webkitSpeechRecognition;
    if (!Recognition) return show("Voice input isn’t available in this browser. Type your goal instead.");
    if (recognizer) {
      try { recognizer.stop(); } catch { /* ended */ }
      return;
    }
    stopAudio();
    audioCtx ||= new AudioContext(); // unlocked by this click, ready for her replies
    const rec = new Recognition();
    recognizer = rec;
    rec.lang = navigator.language || "en-US";
    rec.interimResults = true;
    rec.maxAlternatives = 1;
    let heard = "";
    voice.setAttribute("aria-pressed", "true");
    show("Listening… say what you want to do.");

    rec.onresult = (event) => {
      heard = Array.from(event.results).map((r) => r[0].transcript).join(" ").trim();
      show("“" + heard + "”");
    };
    rec.onerror = (event) => {
      if (event.error === "not-allowed" || event.error === "service-not-allowed") {
        show("Allow the microphone for this site (the icon in the address bar), then press the mic again.");
      } else if (event.error === "no-speech") {
        show("I didn’t hear anything. Press the mic and try again.");
      } else if (event.error !== "aborted") {
        show("Voice input stopped: " + event.error + ".");
      }
    };
    rec.onend = () => {
      recognizer = null;
      if (!heard) {
        if (!voiceMode) voice.setAttribute("aria-pressed", "false");
        return;
      }
      voiceMode = true;
      voice.setAttribute("aria-pressed", "true");
      input.value = heard;
      if (guiding || requestId) stop();
      voiceMode = true;
      voice.setAttribute("aria-pressed", "true");
      void guide(heard);
    };
    try {
      rec.start();
    } catch {
      recognizer = null;
      voice.setAttribute("aria-pressed", String(voiceMode));
      show("Couldn’t start the microphone. Press the mic again.");
    }
  }

  const voice = control(
    "Talk to Blush",
    "M6 1H10V9H6Z M4 6H5V9H6V10H10V9H11V6H12V10H11V11H9V13H11V14H5V13H7V11H5V10H4Z",
    listen,
  );
  voice.setAttribute("aria-pressed", "false");

  control("Repeat step", "M6 2V6H12L14 8V13H12V9H6V13L1 8Z", () => {
    if (!KP.repeatGuide?.()) show("Start guidance first.");
  });

  form.addEventListener("submit", (event) => {
    event.preventDefault();
    event.stopPropagation();
    void guide(input.value.trim());
  });

  form.addEventListener("keydown", (event) => {
    event.stopPropagation();
    if (event.key === "Escape") {
      setQuery(false);
      query.focus();
    }
  });

  settings.addEventListener("click", async () => {
    try {
      const reply = await chrome.runtime.sendMessage({ type: "BLUSH_POND_OPTIONS" });
      if (reply?.ok) return;
    } catch {
      // The extension may have been reloaded.
    }
    show("Open the extension’s options from chrome://extensions.");
  });

  minimize.addEventListener("click", () => {
    const hidden = !body.hidden;
    body.hidden = hidden;
    widget.classList.toggle("minimized", hidden);
    minimize.textContent = hidden ? "+" : "−";
    minimize.title = hidden ? "Expand pond" : "Minimize pond";
    minimize.setAttribute("aria-label", minimize.title);
    minimize.setAttribute("aria-expanded", String(!hidden));
    layout();
  });

  for (const [element, move] of [[canvas, true], [resize, false]]) {
    element.addEventListener("pointerdown", (event) => {
      if (event.button !== 0 || gesture) return;
      event.preventDefault();
      element.setPointerCapture(event.pointerId);
      gesture = { id: event.pointerId, x, y, size, px: event.clientX, py: event.clientY };
    });

    element.addEventListener("pointermove", (event) => {
      if (gesture?.id !== event.pointerId) return;

      const dx = event.clientX - gesture.px;
      const dy = event.clientY - gesture.py;
      if (move) {
        x = gesture.x + dx;
        y = gesture.y + dy;
      } else {
        size = clamp(gesture.size + Math.round((dx + dy * 0.625) / 1.39), 120, 500);
      }
      layout();
    });

    element.addEventListener("lostpointercapture", (event) => {
      if (gesture?.id !== event.pointerId) return;
      gesture = null;
      saveLayout();
    });
  }

  resize.addEventListener("keydown", (event) => {
    const delta = { ArrowUp: 10, ArrowRight: 10, ArrowDown: -10, ArrowLeft: -10 }[event.key];
    if (!delta) return;
    event.preventDefault();
    size = clamp(size + delta, 120, 500);
    layout();
    saveLayout();
  });

  function toggle() {
    if (host.isConnected) {
      stop();
      clearInterval(timer);
      gesture = null;
      host.remove();
      return;
    }

    document.documentElement.append(host);
    KP.drawPond(ctx, frame);
    layout();

    timer = setInterval(() => {
      if (document.hidden || body.hidden || motion.matches) return;
      frame = (frame + 1) % 12;
      KP.drawPond(ctx, frame);
    }, 240);
  }

  KP.pond = {
    toggle,

    origin() {
      if (!host.isConnected || body.hidden) return null;
      const bounds = canvas.getBoundingClientRect();
      return { x: bounds.left + bounds.width / 2, y: bounds.top + bounds.height * 0.68 };
    },

    noteStep(hint) {
      currentHint = hint;
      if (voiceMode) void speak(hint);
    },

    finishGuide() {
      requestId = null;
      guiding = false;
      setBusy(false);
      setActive(false);
    },
  };
  show();
  if (KP.guideActive?.()) {
    guiding = true;
    setActive(true);
  }
  toggle();
  window.addEventListener("resize", layout);

  void chrome.storage.local.get(layoutKey).then((result) => {
    const saved = result[layoutKey];
    if (!saved || gesture) return;
    if (Number.isFinite(saved.x)) x = saved.x;
    if (Number.isFinite(saved.y)) y = saved.y;
    if (Number.isFinite(saved.width)) size = clamp(saved.width, 120, 500);
    layout();
  }).catch(() => {});

})();

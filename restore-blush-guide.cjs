const fs = require("node:fs");
const path = require("node:path");

const dir = path.resolve(process.argv[2] || "extension");
const files = {};

function read(name) {
  return files[name] ??= fs.readFileSync(path.join(dir, name), "utf8").replace(/\r\n/g, "\n");
}

function edit(name, before, after) {
  const source = read(name);
  const match = typeof before === "string" ? source.includes(before) : before.test(source);
  if (!match) throw new Error(`${name} differs from the expected version. No files were written.`);
  files[name] = source.replace(before, () => after);
}

const manifest = JSON.parse(read("manifest.json"));
const pages = ["http://*/*", "https://*/*"];

manifest.content_scripts = [{
  matches: pages,
  js: ["page-reader.js", "verifiers.js", "overlay.js", "content.js"],
  run_at: "document_idle",
  all_frames: false,
}];

manifest.web_accessible_resources = [{
  resources: ["assets/blush.png", "overlay.css"],
  matches: pages,
}];

delete manifest.side_panel;
manifest.permissions = manifest.permissions.filter((permission) => permission !== "sidePanel");

const config = fs.readFileSync(path.join(dir, "config.js"), "utf8");
const apiBase = config.match(/API_BASE\s*=\s*"([^"]+)"/)?.[1];
if (!apiBase) throw new Error("Could not find API_BASE in config.js.");

manifest.host_permissions = [new URL(apiBase).origin + "/*"];
files["manifest.json"] = JSON.stringify(manifest, null, 2) + "\n";

edit("background.js", 'import "./pond-worker.js";',
  'import "./pond-worker.js";\nimport "./background-core.js";');

edit("background-core.js",
  /function setupPanel\(\) \{[\s\S]*?chrome\.runtime\.onStartup\.addListener\(setupPanel\);\n/, "");

edit("background-core.js", 'const CONTENT_TYPES = new Set(["CONTENT_READY",',
  'const CONTENT_TYPES = new Set(["BLUSH_GUIDE_START", "BLUSH_GUIDE_STOP", "CONTENT_READY",');

edit("background-core.js",
  'async function startRun(tabId, info, runId = crypto.randomUUID()) {',
  `const launches = new Map();

async function startRun(tabId, info, runId = crypto.randomUUID(), cancelled = () => false) {`);

edit("background-core.js",
  '  await withTab(tabId, (box) => { box.st = st; });\n  await withMeta((m) => { m.activeTabId = tabId; });\n  await pushState(tabId);',
  `  await withTab(tabId, (box) => { if (!cancelled()) box.st = st; });
  if (cancelled()) return { ok: false, error: "stale" };
  await withMeta((m) => { if (!cancelled()) m.activeTabId = tabId; });
  await pushState(tabId);
  if (cancelled()) return { ok: false, error: "stale" };`);

edit("background-core.js",
  '  const url = sender.url || "";\n\n  if (type === "CONTENT_READY")',
  `  const url = sender.url || "";

  if (type === "BLUSH_GUIDE_START" || type === "BLUSH_GUIDE_STOP") {
    if (sender.frameId !== 0 || !/^https?:\\/\\//i.test(url)) return { ok: false };

    if (type === "BLUSH_GUIDE_STOP") {
      launches.delete(tabId);
      await stopTab(tabId, false);
      return { ok: true };
    }

    const goal = typeof p.goal === "string" ? p.goal.trim() : "";
    if (!goal || goal.length > 200) return { ok: false, error: "invalid_goal" };

    const launch = crypto.randomUUID();
    launches.set(tabId, launch);
    const cancelled = () => launches.get(tabId) !== launch;

    try {
      const { demoToken: sessionToken } = await S.get("demoToken");
      const { demoToken: localToken } = await chrome.storage.local.get("demoToken");
      if (cancelled()) return { ok: false, error: "stale" };
      if (!sessionToken && !localToken) return { ok: false, error: "missing_token" };

      const site = hostOf(url);
      return await startRun(tabId, { ...mapGoal(goal, site), goal, site }, launch, cancelled);
    } finally {
      if (!cancelled()) launches.delete(tabId);
    }
  }

  if (type === "CONTENT_READY")`);

edit("background-core.js", 'return { ok: false, error: "path_failed" };',
  'return { ok: false, error: guideError(e, "path_failed") };');

edit("background-core.js", 'return { ok: false, error: "next_failed" };',
  'return { ok: false, error: guideError(e, "next_failed") };');

edit("background-core.js",
  /return \{ ok: true \};\n  \}\n  return lookUpRoute\(tabId, ids, controls, reply\.url\);/,
  `return { ok: true, complete: true };
  }
  return lookUpRoute(tabId, ids, controls, reply.url);`);

edit("background-core.js", "function errorText(e) {",
  `function guideError(error, fallback) {
  if (error?.status === 401 || error?.status === 403) return "token_rejected";
  if (error?.status === 429) return "guide_limit";
  return fallback;
}

function errorText(e) {`);

edit("overlay.js", '    const fish = div("kp-fish");',
  `    const fish = div("kp-fish");
    fish.setAttribute("role", "button");
    fish.setAttribute("aria-label", "Continue to the next Blush step");
    fish.tabIndex = -1;

    fish.addEventListener("click", (event) => {
      event.stopPropagation();
      KP.advanceGuide?.();
    });

    fish.addEventListener("keydown", (event) => {
      if (event.key !== "Enter" && event.key !== " ") return;
      event.preventDefault();
      event.stopPropagation();
      if (!event.repeat) KP.advanceGuide?.();
    });`);

edit("overlay.js", '    const r = element.getBoundingClientRect();\n    const offscreen',
  `    const origin = KP.pond?.origin();
    if (!pos && origin) pos = clampFish(origin);
    const r = element.getBoundingClientRect();
    const offscreen`);

edit("overlay.js", '      if (!pos) pos = { x: viewW() + HW + 10, y: spot.y };',
  `      const origin = KP.pond?.origin();
      if (!pos) pos = origin ? clampFish(origin) : { x: viewW() + HW + 10, y: spot.y };`);

edit("overlay.js", '    // Dashed ring around the target',
  `    const canContinue = !!pos && (phase === "rest" || phase === "free") && KP.guideActive?.();
    if (ui.fish.tabIndex !== (canContinue ? 0 : -1)) {
      ui.fish.tabIndex = canContinue ? 0 : -1;
      ui.fish.classList.toggle("kp-continue", canContinue);
    }

    // Dashed ring around the target`);

edit("overlay.css", ".kp-tilt {",
  `.kp-fish.kp-continue {
  pointer-events: auto;
  cursor: pointer;
}
.kp-fish.kp-continue:focus-visible {
  outline: 2px dashed #4A2A4F;
  outline-offset: 3px;
}

.kp-tilt {`);

edit("content.js", "    if (r.passed) { stepPassed(); return; }",
  `    if (r.passed) {
      s.ready = true;
      clearWatch();
      KP.overlay.say("Click Blush or press Enter for the next step.");
      return;
    }`);

edit("content.js", '    KP.overlay.guide(el, step.hint);\n    status("guiding", step.stepIndex, step.hint);',
  `    KP.pond?.noteStep(step.hint);
    KP.overlay.guide(el, step.hint);
    status("guiding", step.stepIndex, step.hint);`);

edit("content.js", "  function onRepeat() {",
  `  KP.guideActive = () => !!run;

  KP.advanceGuide = () => {
    const step = run?.step;
    if (!step) return false;
    if (!step.ready) checkStep();
    if (run?.step !== step) return true;
    if (step.ready) stepPassed();
    else onRepeat();
    return true;
  };

  KP.repeatGuide = () => {
    const step = run?.step;
    if (!step) return false;
    if (step.ready) KP.overlay.say("Click Blush or press Enter for the next step.");
    else onRepeat();
    return true;
  };

  window.addEventListener("keydown", (event) => {
    if (event.defaultPrevented || event.repeat || event.isComposing || event.key !== "Enter" ||
        event.altKey || event.ctrlKey || event.metaKey || event.shiftKey || !run?.step) return;

    const focus = event.target;
    if (focus instanceof Element) {
      if (focus.isContentEditable || focus.closest(
        "input, textarea, select, [role=textbox], [role=combobox], #blush-pond-host, #koipilot-host"
      )) return;
      if (!run.step.ready && focus.closest(
        "button, a[href], summary, [role=button], [role=menuitem]"
      )) return;
    }

    if (KP.advanceGuide()) {
      event.preventDefault();
      event.stopPropagation();
    }
  }, true);

  function onRepeat() {`);

edit("content.js", '    run = null; // passive again',
  '    run = null; // passive again\n    KP.pond?.finishGuide();');

edit("pond.js",
  '  input.maxLength = 300;\n  input.placeholder = "Ask about this page…";\n  input.setAttribute("aria-label", "Question about this page");\n  const submit = make("button", form, "", "Ask");',
  `  input.maxLength = 200;
  input.placeholder = "What do you want to do?";
  input.setAttribute("aria-label", "What should Blush guide you to?");
  const submit = make("button", form, "", "Guide me");`);

edit("pond.js", /  const fish = make\("img", stage\);[\s\S]*?  fish\.hidden = true;\n/, "");
edit("pond.js", /    img \{[\s\S]*?    \.bubble, form \{/, "    .bubble, form {");
edit("pond.js", '    @media (prefers-reduced-motion: reduce) { img { animation: none; } }\n', "");
edit("pond.js", '  let history = [];\n  let index = -1;',
  '  let currentHint = "";\n  let guiding = false;');
edit("pond.js", '  let interacted = false;\n', "");
edit("pond.js", '    submit.textContent = busy ? "Asking…" : "Ask";',
  '    submit.textContent = busy ? "Finding…" : "Guide me";');

edit("pond.js", /  function stop\(message\) \{[\s\S]*?  function control\(label, path, action\) \{/,
  `  function stop(message) {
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
      else show("Blush couldn’t start this route. Check the page and try again.");
    } catch {
      if (requestId === id) show("Blush lost the extension connection. Refresh this tab and try again.");
    } finally {
      if (requestId === id) {
        requestId = null;
        setBusy(false);
      }
    }
  }

  function control(label, path, action) {`);

edit("pond.js", /  const start = control\("Start", "M4 2L14 8 4 14Z", \(\) => \{[\s\S]*?  \}\);/,
  '  const start = control("Start", "M4 2L14 8 4 14Z", () => void guide(input.value.trim()));');

edit("pond.js", '    interacted = true;\n    stop("Session stopped.");', '    stop("Session stopped.");');
edit("pond.js", '"Type query"', '"Type a goal"');

edit("pond.js", '      if (index < 0) return show("Ask Blush for a hint first.");',
  '      if (!currentHint) return show("Start guidance to hear the current instruction.");');

edit("pond.js", '      speech = new SpeechSynthesisUtterance(history[index]);',
  '      speech = new SpeechSynthesisUtterance(currentHint);');

edit("pond.js", /  control\("Previous hint",[\s\S]*?\n  \}\);/,
  `  control("Repeat step", "M6 2V6H12L14 8V13H12V9H6V13L1 8Z", () => {
    if (!KP.repeatGuide?.()) show("Start guidance first.");
  });`);

edit("pond.js", '    void ask(input.value.trim());', '    void guide(input.value.trim());');
edit("pond.js", '      stop(history[index]);', '      stop();');

edit("pond.js", '  KP.pond = { toggle };',
  `  KP.pond = {
    toggle,

    origin() {
      if (!host.isConnected || body.hidden) return null;
      const bounds = canvas.getBoundingClientRect();
      return { x: bounds.left + bounds.width / 2, y: bounds.top + bounds.height * 0.68 };
    },

    noteStep(hint) { currentHint = hint; },

    finishGuide() {
      requestId = null;
      guiding = false;
      setBusy(false);
      setActive(false);
    },
  };`);

edit("pond.js", '  show();\n  toggle();',
  '  show();\n  if (KP.guideActive?.()) {\n    guiding = true;\n    setActive(true);\n  }\n  toggle();');

edit("pond.js", /\n  void chrome\.runtime\.sendMessage\(\{ type: "BLUSH_POND_HISTORY" \}\)[\s\S]*?\n\}\)\(\);\s*$/,
  "\n})();\n");

for (const [name, source] of Object.entries(files)) {
  fs.writeFileSync(path.join(dir, name), source);
}

console.log("Updated complete files:", Object.keys(files).join(", "));
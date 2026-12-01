#!/usr/bin/env node
// Generates or updates README.md from the repository's own facts.
//   node tools/whack/readme.mjs            print the README to stdout
//   node tools/whack/readme.mjs --write    update README.md in place
//   node tools/whack/readme.mjs --check    exit 1 if README.md is out of date
//   node tools/whack/readme.mjs --facts    print the detected facts as JSON
// Sections between <!-- whack:start id=... --> and <!-- whack:end id=... --> are managed.
// Everything else in the README is written by people and is kept as it is.
import { readFileSync, writeFileSync, existsSync } from "node:fs";
import { join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { createHash } from "node:crypto";
import { scan, loadConfig } from "./scan.mjs";
import { TYPES, TYPE_NAMES } from "./conventions.mjs";
import { askJson, modelKey } from "./llm.mjs";

// ---------- section plans per project type ----------

const PLANS = {
  "browser-extension": ["snapshot", "problem", "features", "architecture", "permissions", "setup", "api", "ai", "configuration", "tech", "codemap", "tests", "workflow", "changelog", "doccheck"],
  "ai-ml": ["snapshot", "problem", "features", "models", "datasets", "evaluation", "architecture", "setup", "api", "configuration", "tech", "codemap", "tests", "workflow", "changelog", "doccheck"],
  fintech: ["snapshot", "problem", "features", "transactions", "security", "architecture", "setup", "api", "configuration", "tech", "codemap", "tests", "workflow", "changelog", "doccheck"],
  "web-app": ["snapshot", "problem", "features", "architecture", "setup", "api", "configuration", "tech", "codemap", "tests", "workflow", "changelog", "doccheck"],
  "developer-tool": ["snapshot", "problem", "setup", "commands", "integrations", "configuration", "architecture", "tech", "codemap", "tests", "workflow", "changelog", "doccheck"],
  mobile: ["snapshot", "problem", "features", "architecture", "setup", "api", "configuration", "tech", "codemap", "tests", "workflow", "changelog", "doccheck"],
};
// Sections a secondary category brings with it.
const EXTRAS = { "ai-ml": ["ai"], fintech: ["security"], "developer-tool": ["commands", "integrations"], "browser-extension": ["permissions"] };
const TAIL = ["changelog", "doccheck"];

const TITLES = {
  snapshot: "At a glance", problem: "The problem", features: "Features", architecture: "Architecture", permissions: "Chrome permissions",
  setup: "Setup and deployment", api: "API", ai: "AI models and data flow", models: "Models", datasets: "Datasets", evaluation: "Evaluation",
  transactions: "Transaction workflow", security: "Security considerations", commands: "Commands", integrations: "Integrations",
  configuration: "Configuration", tech: "Tech stack", codemap: "Code map", tests: "Tests", workflow: "Commit convention",
  changelog: "Recent changes", doccheck: "Documentation check",
};
// Human sections with these headings take precedence over the generated one.
const ALIASES = {
  problem: ["problem", "the problem", "problem statement", "why"],
  features: ["features", "key features", "what we're building", "what we’re building", "what it does", "use case"],
  architecture: ["architecture", "system design", "architecture at a glance"],
  permissions: ["permissions", "chrome permissions", "extension permissions"],
  setup: ["setup", "installation", "install", "getting started", "quick start", "deployment", "setup and deployment"],
  api: ["api", "endpoints", "cloud api", "api reference", "rest api"],
  ai: ["ai", "ai models", "models and data", "ai models and data flow"],
  configuration: ["configuration", "environment variables", "config", "settings"],
  tech: ["tech stack", "technologies", "built with", "stack"],
  codemap: ["code map", "repository layout", "project structure", "structure", "layout", "repo layout"],
  tests: ["tests", "testing"],
  workflow: ["commit convention", "contributing", "workflow"],
  changelog: ["recent changes", "changelog", "what's new", "release notes"],
  models: ["models", "model"], datasets: ["datasets", "data"], evaluation: ["evaluation", "metrics", "results"],
  transactions: ["transaction workflow", "transactions", "payment flow"], security: ["security", "security considerations"],
  commands: ["commands", "usage", "cli"], integrations: ["integrations"], doccheck: ["documentation check"], snapshot: ["at a glance", "overview"],
};

// ---------- small helpers ----------

const link = (path) => `[\`${path}\`](${encodeURI(path)})`;
const table = (head, rows) => rows.length ? [`| ${head.join(" | ")} |`, `|${head.map(() => "---").join("|")}|`, ...rows.map((r) => `| ${r.map((c) => String(c).replace(/\|/g, "\\|").replace(/\n/g, " ")).join(" | ")} |`)].join("\n") : "";
const list = (items) => items.map((i) => `- ${i}`).join("\n");
const norm = (s) => s.toLowerCase().replace(/[`*_]/g, "").replace(/[^a-z0-9’' ]+/g, " ").replace(/\s+/g, " ").trim();
const hostOf = (url) => { try { return new URL(url.replace(/\*$/, "")).host; } catch { return url; } };

// ---------- section renderers ----------

const RENDER = {
  snapshot(f, ctx) {
    const c = f.category;
    const also = c.secondary.length ? ` with ${c.secondary.map((k) => c.labels[k]).join(" and ")} traits` : "";
    const stack = f.tech.filter((t) => !["language", "testing"].includes(t.kind)).slice(0, 8).map((t) => t.name).join(", ");
    const rows = [
      ["Project type", `${c.label}${also}`],
      ["Why that type", c.why[c.primary].slice(0, 3).join("; ") || "repository contents"],
    ];
    const built = [f.config.event, f.config.track, f.config.team && `Team ${f.config.team}`].filter(Boolean).join(" · ");
    if (built) rows.push(["Built for", built]);
    if (stack) rows.push(["Stack", stack]);
    if (f.ai.providers.length) rows.push(["AI", [...f.ai.providers, ...f.ai.models.map((m) => `\`${m.id}\``)].join(", ")]);
    const surfaces = [f.components.extension && "Chrome side panel + on-page guide", f.endpoints.length && `${f.endpoints.length} HTTP endpoint${f.endpoints.length === 1 ? "" : "s"}`, f.components.cli && "command-line tool", f.components.action && "GitHub Action"].filter(Boolean);
    if (surfaces.length) rows.push(["Interfaces", surfaces.join(" · ")]);
    rows.push(["Codebase", `${f.languages.slice(0, 4).map((l) => `${l.name} (${l.files})`).join(", ")} · ${f.tests.length} test file${f.tests.length === 1 ? "" : "s"}`]);
    return `${ctx.pitch ? `> ${ctx.pitch}\n\n` : ""}${table(["", ""], rows).replace("|  |  |\n|---|---|", "| | |\n|---|---|")}\n\n<!-- whack:facts=${ctx.hash} -->`;
  },

  problem(f) {
    const s = f.statement;
    if (!s) return null;
    const text = s.sections.problem || s.firstPara;
    if (!text) return null;
    return `${text}\n\n*From the team's problem statement: ${link(s.path)}${s.title ? ` — “${s.title}”` : ""}.*`;
  },

  features(f) {
    const s = f.statement;
    const fromStatement = s ? (Object.entries(s.sections).find(([k]) => /build|feature|solution|what/.test(k))?.[1] || "") : "";
    const bullets = [...fromStatement.matchAll(/^\s*[-*]\s+(.+)$/gm)].map((m) => m[1].trim());
    const items = bullets.length ? bullets : (s?.bullets || []).slice(0, 8);
    if (!items.length) {
      const derived = [];
      if (f.components.extension?.description) derived.push(f.components.extension.description);
      for (const e of f.endpoints.slice(0, 6)) derived.push(`\`${e.method} ${e.path}\`${e.doc ? ` — ${e.doc}` : ""}`);
      return derived.length ? list(derived) : null;
    }
    return list(items.slice(0, 10));
  },

  architecture(f) {
    const d = diagram(f);
    if (!d) return null;
    const flow = flowSteps(f);
    return `\`\`\`mermaid\n${d}\n\`\`\`${flow.length ? `\n\n${flow.map((s, i) => `${i + 1}. ${s}`).join("\n")}` : ""}`;
  },

  permissions(f) {
    const e = f.components.extension;
    if (!e) return null;
    const why = {
      storage: "Keeps run state and settings in the browser", activeTab: "Works only on the tab you start a task in",
      scripting: "Adds the on-page guide to the current tab", sidePanel: "Shows the side panel where you type a goal",
      tabs: "Finds the tab a task is running in", notifications: "Shows completion notifications", contextMenus: "Adds right-click actions",
      webNavigation: "Notices page changes during a multi-page task", cookies: "Reads site cookies", history: "Reads browsing history",
    };
    const rows = e.permissions.map((p) => [`\`${p}\``, why[p] || "Declared in the manifest"]);
    for (const h of e.hosts) rows.push([`\`${h}\``, `Calls only this backend host (${hostOf(h)})`]);
    if (e.contentScripts.length) rows.push(["content scripts", `${e.contentScripts.map((s) => `\`${s}\``).join(", ")} read visible controls on pages you open`]);
    return `${table(["Permission", "Why it is needed"], rows)}\n\nDeclared in ${link(e.file)}.`;
  },

  setup(f) {
    const blocks = [];
    const e = f.components.extension;
    if (e) blocks.push(`**Chrome extension**\n\n1. Open \`chrome://extensions\` and turn on **Developer mode**.\n2. Choose **Load unpacked** and select the \`${e.dir}\` folder.\n3. Pin the extension and open its side panel on any normal web page.\n\nAfter changing extension code, reload it on \`chrome://extensions\` and refresh the tab.`);
    const sam = f.components.sam;
    if (sam) {
      const params = templateParams(f, sam.file);
      blocks.push(`**AWS backend (${link(sam.file)})**\n\n\`\`\`sh\ncd ${sam.dir}\nsam build\nsam deploy --guided\n\`\`\`${params.length ? `\n\nDeploy parameters: ${params.map((p) => `\`${p}\``).join(", ")}. Secrets are referenced by SSM parameter name, never pasted into the template.` : ""}`);
    }
    if (f.components.worker) blocks.push(`**Cloudflare Worker (${link(f.components.worker.file)})**\n\n\`\`\`sh\ncd ${f.components.worker.file.replace(/\/[^/]+$/, "")}\nnpx wrangler deploy\n\`\`\``);
    const py = f.files.find((x) => /(^|\/)requirements\.txt$/.test(x));
    if (py) blocks.push(`**Python**\n\n\`\`\`sh\npip install -r ${py}\n\`\`\``);
    if (f.files.includes("package.json")) blocks.push("**Node.js**\n\n```sh\nnpm install\n```");
    const local = Object.entries(f.scripts).filter(([k]) => /mock|dev|start|serve/.test(k));
    if (local.length) blocks.push(`**Local development**\n\n\`\`\`sh\n${local.map(([, v]) => `${v.dir !== "." ? `cd ${v.dir} && ` : ""}${v.cmd}`).join("\n")}\n\`\`\``);
    return blocks.length ? blocks.join("\n\n") : null;
  },

  api(f) {
    if (!f.endpoints.length) return null;
    const rows = f.endpoints.map((e) => [`\`${e.method}\``, `\`${e.path}\``, e.doc || "", link(e.source)]);
    const auth = f.security.find((s) => /authenticated/.test(s.what));
    return `${table(["Method", "Path", "Purpose", "Defined in"], rows)}${auth ? `\n\nProtected routes expect \`Authorization: Bearer <token>\` (checked in ${link(auth.source)}).` : ""}`;
  },

  ai(f) {
    if (!f.ai.providers.length) return null;
    const rows = f.tech.filter((t) => t.kind === "ai").map((t) => [t.name, link(t.evidence)]);
    const models = f.ai.models.map((m) => `\`${m.id}\` (${link(m.source)})`);
    const settings = f.env.filter((e) => /MODEL|KEY|LLM|AI_|VOICE|PROMPT/.test(e.name)).map((e) => `\`${e.name}\``);
    const privacy = (f.statement?.bullets || []).filter((b) => /privacy|never leave|leave the browser|only [^.]* (are )?sent/i.test(b)).map(clean);
    return [
      table(["Provider", "Called from"], rows),
      models.length ? `Models referenced in code: ${models.join(", ")}.` : "",
      settings.length ? `Configured through ${settings.join(", ")}, so the provider or model can change without code edits.` : "",
      privacy.length ? `**What is sent:** ${privacy.join(" ")}` : "",
    ].filter(Boolean).join("\n\n");
  },

  models(f) {
    const files = f.files.filter((x) => /\.(pt|pth|onnx|h5|pkl|joblib|safetensors)$/.test(x) || /(^|\/)(train|model|models)[^/]*\.(py|ipynb)$/.test(x));
    const rows = [...files.map((x) => [link(x), "model artifact or training code"]), ...f.ai.models.map((m) => [`\`${m.id}\``, `hosted model (${link(m.source)})`])];
    return rows.length ? table(["Model", "Notes"], rows) : null;
  },

  datasets(f) {
    const files = f.files.filter((x) => /(^|\/)(data|datasets?)\/.+\.(csv|parquet|jsonl?|tsv)$/i.test(x) || /\.(csv|parquet)$/.test(x));
    return files.length ? list(files.slice(0, 15).map(link)) : null;
  },

  evaluation(f, ctx) {
    const metrics = ctx.metrics;
    if (!metrics.length) return null;
    return `Metrics found in the code: ${metrics.map((m) => `**${m.name}** (${link(m.source)})`).join(", ")}.`;
  },

  transactions(f, ctx) {
    const steps = ctx.money;
    if (!steps.length) return null;
    return list(steps.map((s) => `\`${s.name}\` — ${link(s.source)}`));
  },

  security(f) {
    if (!f.security.length) return null;
    return list(f.security.map((s) => `${s.what} (${link(s.source)})`));
  },

  commands(f) {
    const rows = [];
    for (const [name, bin] of Object.entries(f.components.cli?.bin || {})) rows.push([`\`${name}\``, `runs ${link(bin.replace(/^\.\//, ""))}`]);
    for (const [name, s] of Object.entries(f.scripts)) if (!/no test specified/.test(s.cmd)) rows.push([`\`npm run ${name.split(": ").pop()}\`${s.dir !== "." ? ` (in \`${s.dir}\`)` : ""}`, `\`${s.cmd}\``]);
    for (const usage of f.commands.slice(0, 6)) rows.push([`\`${usage}\``, "usage"]);
    return rows.length ? table(["Command", "What it does"], rows) : null;
  },

  integrations(f) {
    const items = [];
    if (f.components.hooks) items.push(`Git hooks in \`${f.components.hooks.dir}/\` (${f.components.hooks.files.map((x) => x.split("/").pop()).join(", ")})`);
    for (const w of f.workflows) items.push(`GitHub Actions workflow “${w.name}” (${link(w.file)})`);
    if (f.components.action) items.push(`Reusable GitHub Action (${link(f.components.action.file)})`);
    if (f.components.vscode) items.push("VS Code extension");
    return items.length ? list(items) : null;
  },

  configuration(f) {
    if (!f.env.length) return null;
    const hint = (n) => /_PARAMETER(_NAME)?$/.test(n) ? "Name of an SSM SecureString (the secret itself stays in AWS)"
      : /TABLE$/.test(n) ? "Database table name" : /LIMIT$/.test(n) ? "Usage cap that protects free-tier credits"
      : /MODEL(_ID)?$/.test(n) ? "Model identifier" : /VOICE/.test(n) ? "Voice selection"
      : /(KEY|TOKEN|SECRET|PASSWORD)$/.test(n) ? "Secret: keep out of Git" : /URL|BASE|HOST/.test(n) ? "Service address" : "";
    return table(["Variable", "Purpose", "Read in"], f.env.map((e) => [`\`${e.name}\``, hint(e.name), link(e.source)]));
  },

  tech(f) {
    const kinds = { frontend: "Client", backend: "Server", cloud: "Cloud", data: "Data", ai: "AI", tooling: "Tooling", testing: "Testing", fintech: "Payments", language: "Language", mobile: "Mobile" };
    return table(["Technology", "Role", "Evidence"], f.tech.map((t) => [t.name, kinds[t.kind] || t.kind, link(t.evidence)]));
  },

  codemap(f) {
    if (f.codeMap.length < 3) return null;
    return table(["File", "What it does"], f.codeMap.slice(0, 30).map((c) => [link(c.path), c.summary]));
  },

  tests(f) {
    if (!f.tests.length) return null;
    const runners = Object.entries(f.scripts).filter(([k, v]) => /test/.test(k) && !/no test specified/.test(v.cmd));
    return `${list(f.tests.map(link))}${runners.length ? `\n\nRun them with:\n\n\`\`\`sh\n${runners.map(([, v]) => `${v.dir !== "." ? `cd ${v.dir} && ` : ""}${v.cmd}`).join("\n")}\n\`\`\`` : ""}`;
  },

  workflow(f) {
    if (!f.components.whack) return null;
    return [
      "Commits follow the wHACKiest convention, `<prefix>: <description>`. The hooks in `.githooks/` read the staged diff, pick the prefix, write a message you can edit before it is saved, and block commits that contain API keys.",
      table(["Prefix", "Use it for"], TYPE_NAMES.map((t) => [`\`${t}\``, TYPES[t].purpose])),
      ...(f.allFiles.some((x) => /^\.github\/workflows\/whack-readme\.ya?ml$/.test(x)) ? ["This README is kept current by the **wHACKiest README** GitHub Action: on every push to `main` it rescans the code and the problem statement, rewrites only the sections marked `whack`, and leaves hand-written sections alone."] : []),
      "Turn the hooks on once per clone:\n\n```sh\nnode tools/whack/cli.mjs install\n```\n\nThen commit as usual, or run `node tools/whack/cli.mjs commit` to review the suggestion interactively.",
    ].join("\n\n");
  },

  changelog(f) {
    const log = f.changelog;
    if (!log || !log.conventional) return null;
    const parts = [];
    for (const t of TYPE_NAMES) {
      const items = log.groups[t];
      if (!items?.length) continue;
      parts.push(`**${t}** · ${TYPES[t].purpose}\n${list(items.slice(0, 5).map((c) => `${c.text} (\`${c.hash}\`, ${c.date})`))}`);
    }
    const share = Math.round((log.conventional / log.total) * 100);
    return `${parts.join("\n\n")}\n\n*${log.conventional} of the last ${log.total} commits (${share}%) follow the convention.*`;
  },

  doccheck(f, ctx) {
    const issues = ctx.drift;
    if (!issues.length) return null;
    return `<details><summary>${issues.length} possible mismatch${issues.length === 1 ? "" : "es"} between the hand-written sections and the code</summary>\n\n${list(issues)}\n\n</details>`;
  },
};

// ---------- architecture diagram ----------

function diagram(f) {
  const lines = ["flowchart LR", "  user([User])"];
  const has = (re) => f.tech.some((t) => re.test(t.name));
  let client = null;
  if (f.components.extension) { client = "ext"; lines.push(`  ext["Chrome extension<br/>${[f.components.extension.sidePanel && "side panel", f.components.extension.contentScripts.length && "on-page guide", f.components.extension.background && "service worker"].filter(Boolean).join(" · ")}"]`); }
  else if (has(/React|Vue|Svelte|Next|Angular|Streamlit|Flutter|React Native/)) { client = "ui"; lines.push(`  ui["${f.tech.find((t) => /React|Vue|Svelte|Next|Angular|Streamlit|Flutter|React Native/.test(t.name)).name} client"]`); }
  else if (f.components.cli) { client = "cli"; lines.push('  cli["CLI"]'); }
  if (client) lines.push(`  user --> ${client}`);

  let server = null;
  if (f.components.sam) {
    lines.push('  api["Amazon API Gateway"]', '  fn["AWS Lambda"]', "  api --> fn");
    server = "fn";
    if (client) lines.push(`  ${client} -->|HTTPS| api`);
  } else if (has(/Express|Fastify|FastAPI|Flask|Django|Hono/)) {
    server = "srv"; lines.push(`  srv["${f.tech.find((t) => /Express|Fastify|FastAPI|Flask|Django|Hono/.test(t.name)).name} server"]`);
    if (client) lines.push(`  ${client} -->|HTTP| srv`);
  }
  if (f.components.worker) {
    lines.push('  wk["Cloudflare Worker"]');
    if (client) lines.push(`  ${client} -.->|alternative backend| wk`);
    if (has(/D1/)) lines.push('  d1[("Cloudflare D1")]', "  wk --> d1");
  }
  const from = server || client;
  if (!from) return null;
  if (!client) lines.push(`  user --> ${from}`);
  if (has(/DynamoDB/)) lines.push('  db[("Amazon DynamoDB<br/>route memory")]', `  ${from} --> db`);
  for (const [re, id, label] of [[/PostgreSQL|Prisma/, "pg", "PostgreSQL"], [/MongoDB/, "mongo", "MongoDB"], [/Supabase/, "supa", "Supabase"], [/Firebase/, "fb", "Firebase"], [/Redis/, "redis", "Redis"]]) if (has(re)) lines.push(`  ${id}[("${label}")]`, `  ${from} --> ${id}`);
  if (has(/Parameter Store/)) lines.push('  ssm[("SSM Parameter Store<br/>secrets")]', `  ${from} --> ssm`);
  f.ai.providers.forEach((p, i) => { lines.push(`  ai${i}{{"${p}"}}`, `  ${from} --> ai${i}`); if (f.components.worker && /Groq/.test(p)) lines.push(`  wk -.-> ai${i}`); });
  for (const [re, id, label] of [[/Stripe/, "stripe", "Stripe"], [/Razorpay/, "rzp", "Razorpay"], [/Plaid/, "plaid", "Plaid"]]) if (has(re)) lines.push(`  ${id}{{"${label}"}}`, `  ${from} --> ${id}`);
  return lines.length > 4 ? lines.join("\n") : null;
}

function flowSteps(f) {
  const find = (re) => f.codeMap.find((c) => re.test(c.path));
  const say = (c) => c && `[\`${c.path.split("/").pop()}\`](${encodeURI(c.path)}): ${clean(c.summary)}`;
  const steps = [];
  const e = f.components.extension;
  if (e) {
    const scripts = e.contentScripts.map((s) => find(new RegExp(`(^|/)${escapeRe(s)}$`))).filter(Boolean);
    const lead = scripts.find((c) => /read|scan|page/i.test(c.summary)) || scripts[0];
    steps.push(`**On the page:** ${lead ? say(lead) : "content scripts read the current page"}${e.contentScripts.length > 1 ? ` (${e.contentScripts.length} content scripts)` : ""}`);
    if (e.sidePanel) steps.push(`**Side panel:** the user types a goal in ${link(`${e.dir}/${e.sidePanel}`)}.`);
    const bg = e.background && find(new RegExp(`(^|/)${escapeRe(e.background)}$`));
    if (bg) steps.push(`**Service worker:** ${say(bg)}`);
  }
  if (f.components.sam) {
    steps.push(`**Backend:** API Gateway → Lambda in ${link(f.components.sam.dir)}, serving ${f.endpoints.map((x) => `\`${x.path}\``).join(", ")}.`);
  }
  if (f.ai.providers.length) steps.push(`**AI:** ${f.ai.providers.join(" and ")}, called from the backend so keys never ship in the client.`);
  if (f.tech.some((t) => /DynamoDB/.test(t.name))) steps.push("**Memory:** results are stored in DynamoDB so later runs can reuse them.");
  return steps;
}

const escapeRe = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
// "KP.reader: reads the page" / "KoiPilot background service worker: the only place…" → "Reads the page" / "The only place…"
const clean = (s) => { const t = s.replace(/^[^:]{2,48}:\s+(?=[a-z])/, ""); const out = t.charAt(0).toUpperCase() + t.slice(1); return /[.!?]$/.test(out) ? out : `${out}.`; };
const lower = (s) => s.charAt(0).toLowerCase() + s.slice(1);

function templateParams(f, file) {
  try {
    const text = readFileSync(join(f.root, file), "utf8");
    const block = /^Parameters:\n([\s\S]*?)^\S/m.exec(text)?.[1] || "";
    return [...block.matchAll(/^ {2}([A-Za-z0-9]+):\s*$/gm)].map((m) => m[1]);
  } catch { return []; }
}

// ---------- extra facts used by some sections ----------

function extraFacts(f) {
  const metrics = [], money = [];
  const metricRe = /\b(accuracy|f1|precision|recall|roc[_-]?auc|auc|rmse|mae|mse|r2|bleu|rouge|perplexity|top[_-]?\d+[_-]?accuracy|verifiedRuns|planningCalls)(?:_score)?\b/gi;
  const moneyRe = /(?:function|def|const)\s+([A-Za-z_]*(?:pay|charge|refund|transfer|payout|invoice|checkout|settle|withdraw|deposit|transaction|ledger|balance)[A-Za-z_]*)/gi;
  for (const path of f.files) {
    if (!/\.(m?[jt]sx?|py|ipynb)$/.test(path)) continue;
    let text = ""; try { text = readFileSync(join(f.root, path), "utf8"); } catch { continue; }
    for (const m of text.matchAll(metricRe)) if (!metrics.some((x) => x.name.toLowerCase() === m[1].toLowerCase())) metrics.push({ name: m[1], source: path });
    for (const m of text.matchAll(moneyRe)) if (!money.some((x) => x.name === m[1])) money.push({ name: m[1], source: path });
  }
  // Endpoint descriptions from existing docs, e.g. "### POST /next" followed by a paragraph.
  for (const path of f.files.filter((x) => x.endsWith(".md"))) {
    let text = ""; try { text = readFileSync(join(f.root, path), "utf8"); } catch { continue; }
    for (const e of f.endpoints) {
      if (e.doc) continue;
      const m = new RegExp(`^#{2,4}\\s+${e.method}\\s+${e.path.replace(/[/\\^$.*+?()[\]{}|]/g, "\\$&")}\\s*\\n+([^#\\n][^\\n]*(?:\\n[^#\\n][^\\n]*)*)`, "m").exec(text);
      if (m) e.doc = (/^(.{10,160}?[.!?])(\s|$)/.exec(m[1].replace(/\s+/g, " "))?.[1] || m[1].replace(/\s+/g, " ").slice(0, 140)).trim();
    }
  }
  return { metrics: metrics.slice(0, 8), money: money.slice(0, 10) };
}

function driftReport(f, humanText) {
  const issues = [];
  if (!humanText.trim()) return issues;
  const known = new Set(f.allFiles);
  const dirs = new Set(f.allFiles.flatMap((p) => p.split("/").slice(0, -1).map((_, i, a) => a.slice(0, i + 1).join("/"))));
  const mentioned = new Set();
  for (const m of humanText.matchAll(/`([\w.\-/]+\.(?:m?js|ts|tsx|jsx|py|json|ya?ml|html|css|md|sql|png))`/g)) {
    const p = m[1].replace(/^\.\//, "");
    if (mentioned.has(p)) continue;
    mentioned.add(p);
    const exists = known.has(p) || f.allFiles.some((x) => x.endsWith(`/${p}`)) || dirs.has(p);
    if (!exists && p.includes("/")) issues.push(`\`${p}\` is mentioned but does not exist in the repository`);
  }
  for (const e of f.endpoints) if (!humanText.includes(e.path)) issues.push(`\`${e.method} ${e.path}\` is implemented (${e.source}) but not described in the hand-written sections`);
  const envMentions = f.env.filter((e) => humanText.includes(e.name)).length;
  if (f.env.length && envMentions === 0) issues.push("No configuration variable from the code is mentioned in the hand-written sections");
  for (const m of humanText.matchAll(/`([A-Z][A-Z0-9_]{3,})`/g)) {
    if (/^(GET|POST|PUT|DELETE|PATCH|API_BASE|README|TODO)$/.test(m[1])) continue;
    if (!f.env.some((e) => e.name === m[1]) && !issues.some((i) => i.includes(m[1]))) {
      const inCode = f.allFiles.length && grepRepo(f, m[1]);
      if (!inCode) issues.push(`\`${m[1]}\` is documented but no longer appears in the code`);
    }
  }
  return issues.slice(0, 15);
}

function grepRepo(f, word) {
  for (const p of f.files) {
    if (!/\.(m?[jt]sx?|py|ya?ml|jsonc?|toml)$/.test(p)) continue;
    try { if (readFileSync(join(f.root, p), "utf8").includes(word)) return true; } catch { /* skip */ }
  }
  return false;
}

// ---------- README parsing and merging ----------

const START = /<!-- whack:start id=([\w-]+) -->/;
const block = (id, body) => `<!-- whack:start id=${id} -->\n## ${TITLES[id]}\n\n${body.trim()}\n<!-- whack:end id=${id} -->`;

function parseReadme(text) {
  const managed = new Map();
  const re = /<!-- whack:start id=([\w-]+) -->[\s\S]*?<!-- whack:end id=\1 -->/g;
  for (const m of text.matchAll(re)) managed.set(m[1], m[0]);
  const human = text.replace(re, "");
  const headings = [...human.matchAll(/^#{2,3}\s+(.+)$/gm)].map((m) => norm(m[1]));
  return { managed, human, headings };
}

function sectionPlan(f) {
  const plan = [...PLANS[f.category.primary]];
  for (const s of f.category.secondary) for (const id of EXTRAS[s] || []) if (!plan.includes(id)) plan.splice(plan.length - TAIL.length, 0, id);
  return plan;
}

function collides(id, headings) {
  const names = (ALIASES[id] || [TITLES[id]]).map(norm);
  return headings.some((h) => names.includes(h) || names.some((n) => n.length > 4 && (h === n || h.startsWith(n + " "))));
}

export async function generate(root, { useModel = true } = {}) {
  const config = loadConfig(root);
  const f = scan(root, config);
  const readmePath = join(root, config.readme);
  const current = existsSync(readmePath) ? readFileSync(readmePath, "utf8") : "";
  const parsed = parseReadme(current);
  const ctx = { ...extraFacts(f) };
  const factKey = JSON.stringify({ n: f.name, t: f.tagline, c: f.category.primary, s: f.category.secondary, tech: f.tech.map((t) => t.name), ai: f.ai, e: f.endpoints.map((e) => e.path), st: f.statement?.text || "" });
  ctx.hash = createHash("sha256").update(factKey).digest("hex").slice(0, 12);
  ctx.pitch = await pitchFor(f, parsed, ctx.hash, useModel);
  ctx.drift = driftReport(f, parsed.human);

  const plan = sectionPlan(f);
  const rendered = new Map();
  const skipped = [];
  for (const id of plan) {
    if (!parsed.managed.has(id) && collides(id, parsed.headings)) { skipped.push(id); continue; }
    const body = RENDER[id](f, ctx);
    if (body && body.trim()) rendered.set(id, block(id, body));
  }

  let out;
  if (!current.trim()) {
    out = `# ${f.name}\n\n${[...rendered.values()].join("\n\n")}\n`;
  } else {
    out = current;
    // Replace or drop sections that are already managed.
    for (const [id, old] of parsed.managed) out = out.replace(old, rendered.get(id) || "");
    const missing = plan.filter((id) => rendered.has(id) && !parsed.managed.has(id));
    const front = missing.filter((id) => id === "snapshot");
    const middle = missing.filter((id) => id !== "snapshot" && !TAIL.includes(id));
    const tail = missing.filter((id) => TAIL.includes(id));
    if (front.length) out = insertAfterIntro(out, front.map((id) => rendered.get(id)).join("\n\n"));
    if (middle.length) out = insertBeforeTail(out, middle.map((id) => rendered.get(id)).join("\n\n"));
    if (tail.length) out = `${out.trimEnd()}\n\n${tail.map((id) => rendered.get(id)).join("\n\n")}\n`;
    out = out.replace(/\n{3,}/g, "\n\n").trimEnd() + "\n";
  }
  return { readme: out, facts: f, skipped, plan, changed: out !== current, path: readmePath };
}

function insertAfterIntro(text, snippet) {
  const firstH2 = text.search(/^##\s/m);
  if (firstH2 === -1) return `${text.trimEnd()}\n\n${snippet}\n`;
  return `${text.slice(0, firstH2).trimEnd()}\n\n${snippet}\n\n${text.slice(firstH2)}`;
}

function insertBeforeTail(text, snippet) {
  const idx = text.search(/<!-- whack:start id=(changelog|doccheck) -->/);
  if (idx === -1) return `${text.trimEnd()}\n\n${snippet}\n`;
  return `${text.slice(0, idx).trimEnd()}\n\n${snippet}\n\n${text.slice(idx)}`;
}

async function pitchFor(f, parsed, hash, useModel) {
  const old = parsed.managed.get("snapshot");
  if (old && old.includes(`whack:facts=${hash}`)) {
    const kept = /^> (.+)$/m.exec(old)?.[1];
    if (kept) return kept;
  }
  if (useModel && modelKey()) {
    const result = await askJson({
      system: "You write one factual sentence (max 30 words) that tells a hackathon judge what a project does and for whom. Use only the facts given. No hype words, no emoji. Return JSON {\"pitch\": \"...\"}.",
      user: JSON.stringify({ name: f.name, tagline: f.tagline, category: f.category.label, statement: (f.statement?.text || "").slice(0, 1500), tech: f.tech.map((t) => t.name), endpoints: f.endpoints.map((e) => e.path) }),
    });
    const pitch = typeof result?.pitch === "string" ? result.pitch.trim().replace(/\s+/g, " ") : "";
    if (pitch && pitch.length < 260 && !/\n/.test(pitch)) return pitch;
  }
  return f.tagline || f.statement?.firstPara?.split(/(?<=[.!?])\s/)[0] || "";
}

// ---------- CLI ----------

const isMain = process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (isMain) {
  const args = new Set(process.argv.slice(2));
  const rootArg = process.argv.slice(2).find((a) => !a.startsWith("--"));
  const root = resolve(rootArg || process.cwd());
  const result = await generate(root, { useModel: !args.has("--offline") });
  if (args.has("--facts")) {
    const { root: _r, config: _c, allFiles: _a, ...facts } = result.facts;
    console.log(JSON.stringify(facts, null, 2));
  } else if (args.has("--write")) {
    if (result.changed) writeFileSync(result.path, result.readme);
    console.error(`README ${result.changed ? "updated" : "already up to date"}: ${result.facts.category.label}, sections ${result.plan.filter((p) => !result.skipped.includes(p)).join(", ")}${result.skipped.length ? `; kept hand-written ${result.skipped.join(", ")}` : ""}`);
  } else if (args.has("--check")) {
    console.error(result.changed ? "README is out of date. Run: node tools/whack/readme.mjs --write" : "README is up to date.");
    process.exit(result.changed ? 1 : 0);
  } else {
    process.stdout.write(result.readme);
  }
}

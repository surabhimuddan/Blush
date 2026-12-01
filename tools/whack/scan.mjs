// Builds a fact sheet about a repository: what it is, what it uses, how it runs.
// Every fact keeps the file it came from, so the README never claims more than the code shows.
import { readFileSync, existsSync, readdirSync, statSync } from "node:fs";
import { join, extname, basename } from "node:path";
import { execFileSync } from "node:child_process";
import { TYPE_NAMES } from "./conventions.mjs";

const SKIP_DIRS = new Set([".git", "node_modules", "dist", "build", ".next", ".aws-sam", "__pycache__", ".venv", "venv", "coverage", ".turbo", ".cache", "target", "vendor"]);
const TEXT_EXT = new Set([".js", ".mjs", ".cjs", ".ts", ".tsx", ".jsx", ".py", ".go", ".rs", ".java", ".kt", ".rb", ".php", ".cs", ".swift", ".dart", ".json", ".jsonc", ".yaml", ".yml", ".toml", ".md", ".html", ".css", ".sql", ".sh", ".ipynb", ".txt", ".env.example"]);

export function loadConfig(root) {
  const path = join(root, ".whackiest.json");
  const defaults = { problemStatement: "docs/PROBLEM_STATEMENT.md", ignore: ["tools/whack", ".githooks"], readme: "README.md" };
  try { return { ...defaults, ...JSON.parse(readFileSync(path, "utf8")) }; } catch { return defaults; }
}

function listFiles(root) {
  try {
    const out = execFileSync("git", ["ls-files", "-co", "--exclude-standard"], { cwd: root, encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] });
    const files = out.split("\n").filter(Boolean).filter((f) => !f.split("/").some((p) => SKIP_DIRS.has(p)) && existsSync(join(root, f)));
    if (files.length) return files;
  } catch { /* not a git repo */ }
  const files = [];
  const walk = (dir, rel) => {
    for (const name of readdirSync(dir)) {
      if (SKIP_DIRS.has(name)) continue;
      const full = join(dir, name);
      const r = rel ? `${rel}/${name}` : name;
      const st = statSync(full);
      if (st.isDirectory()) walk(full, r);
      else files.push(r);
    }
  };
  walk(root, "");
  return files;
}

export function scan(root, config = loadConfig(root)) {
  const all = listFiles(root);
  const ignored = (f) => config.ignore.some((p) => f === p || f.startsWith(p.replace(/\/$/, "") + "/"));
  const files = all.filter((f) => !ignored(f) && f !== config.readme);
  const read = (f) => { try { return readFileSync(join(root, f), "utf8"); } catch { return ""; } };
  const sources = new Map();
  for (const f of files) {
    if (TEXT_EXT.has(extname(f).toLowerCase()) && statSync(join(root, f)).size < 400_000) sources.set(f, read(f));
  }
  const facts = {
    root, config, files, allFiles: all,
    name: config.name || "", tagline: config.tagline || "", taglineFromRoot: Boolean(config.tagline), statement: readStatement(root, config),
    tech: [], endpoints: [], env: [], ai: { providers: [], models: [] }, components: {},
    tests: files.filter((f) => /(^|\/)(tests?|__tests__)\/|\.(test|spec)\.[a-z]+$|(^|\/)test_[^/]+\.py$/i.test(f)),
    scripts: {}, commands: [], codeMap: [], languages: languages(files), security: [], workflows: [],
  };
  const tech = new Map();
  const addTech = (name, evidence, kind) => { if (!tech.has(name)) tech.set(name, { name, evidence, kind }); };

  // ---- manifests ----
  for (const f of files.filter((f) => basename(f) === "package.json")) {
    let pkg; try { pkg = JSON.parse(sources.get(f) || "{}"); } catch { continue; }
    if (!facts.name && f === "package.json" && pkg.name) facts.name = pkg.name;
    if (f === "package.json" && pkg.description && !facts.taglineFromRoot) { facts.tagline = pkg.description; facts.taglineFromRoot = true; }
    const deps = { ...pkg.dependencies, ...pkg.devDependencies };
    for (const [dep, label, kind] of NPM_TECH) if (Object.keys(deps).some((d) => d === dep || d.startsWith(dep + "/"))) addTech(label, f, kind);
    if (pkg.bin) { facts.components.cli = { file: f, bin: typeof pkg.bin === "string" ? { [pkg.name]: pkg.bin } : pkg.bin }; addTech("Command-line tool", f, "tooling"); }
    if (pkg.engines?.vscode) { facts.components.vscode = { file: f }; addTech("VS Code extension", f, "tooling"); }
    for (const [k, v] of Object.entries(pkg.scripts || {})) facts.scripts[`${f === "package.json" ? "" : f.replace(/\/?package\.json$/, "") + ": "}${k}`] = { cmd: v, dir: f.replace(/\/?package\.json$/, "") || "." };
  }
  for (const f of files.filter((f) => basename(f) === "manifest.json")) {
    let m; try { m = JSON.parse(sources.get(f) || "{}"); } catch { continue; }
    if (!m.manifest_version) continue;
    const dir = f.replace(/\/?manifest\.json$/, "") || ".";
    facts.components.extension = {
      file: f, dir, name: m.name, description: m.description, mv: m.manifest_version,
      permissions: m.permissions || [], hosts: m.host_permissions || [],
      contentScripts: (m.content_scripts || []).flatMap((c) => c.js || []),
      background: m.background?.service_worker || null, sidePanel: m.side_panel?.default_path || null,
      popup: m.action?.default_popup || null,
    };
    if (!facts.name && m.name) facts.name = m.name;
    if (m.description) facts.tagline = facts.tagline && f !== "manifest.json" && facts.taglineFromRoot ? facts.tagline : m.description;
    addTech(`Chrome extension (Manifest V${m.manifest_version})`, f, "frontend");
  }
  for (const f of files.filter((f) => /(^|\/)(template|serverless)\.ya?ml$/.test(f))) {
    const text = sources.get(f) || "";
    if (!/AWS::Serverless|AWS::Lambda|AWSTemplateFormatVersion/.test(text)) continue;
    const resources = [...text.matchAll(/Type:\s*(AWS::[\w:]+)/g)].map((m) => m[1]);
    facts.components.sam = { file: f, dir: f.replace(/\/?[^/]+$/, "") || ".", resources: [...new Set(resources)], runtime: /Runtime:\s*(\S+)/.exec(text)?.[1] };
    addTech("AWS SAM", f, "cloud");
    if (resources.some((r) => /HttpApi|RestApi|ApiGateway/.test(r))) addTech("Amazon API Gateway", f, "cloud");
    if (resources.some((r) => /Function/.test(r))) addTech(`AWS Lambda${facts.components.sam.runtime ? ` (${facts.components.sam.runtime})` : ""}`, f, "cloud");
    if (resources.includes("AWS::DynamoDB::Table")) addTech("Amazon DynamoDB", f, "data");
    if (resources.some((r) => r.startsWith("AWS::S3"))) addTech("Amazon S3", f, "data");
    for (const m of text.matchAll(/Path:\s*(\/[\w\-/{}]*)\s*\n\s*Method:\s*(\w+)/g)) facts.endpoints.push({ method: m[2].toUpperCase(), path: m[1], source: f });
    for (const m of text.matchAll(/^\s{10,}([A-Z][A-Z0-9_]{2,}):\s*/gm)) pushUnique(facts.env, { name: m[1], source: f });
  }
  for (const f of files.filter((f) => /wrangler\.(toml|jsonc?)$/.test(f))) { facts.components.worker = { file: f }; addTech("Cloudflare Workers", f, "cloud"); if (/d1_databases|\[\[d1/.test(sources.get(f) || "")) addTech("Cloudflare D1", f, "data"); }
  for (const f of files.filter((f) => /(^|\/)(requirements[^/]*\.txt|pyproject\.toml|Pipfile)$/.test(f))) {
    const text = (sources.get(f) || "").toLowerCase();
    for (const [dep, label, kind] of PY_TECH) if (new RegExp(`(^|[\\s"'\\[])${dep}([\\s=<>~!\\[;"',]|$)`, "m").test(text)) addTech(label, f, kind);
    addTech("Python", f, "language");
  }
  for (const [pattern, label, kind] of FILE_TECH) { const f = files.find((x) => pattern.test(x)); if (f) addTech(label, f, kind); }
  for (const f of files.filter((f) => /^\.github\/workflows\/.+\.ya?ml$/.test(f))) facts.workflows.push({ file: f, name: /^name:\s*(.+)$/m.exec(sources.get(f) || "")?.[1]?.trim() || basename(f) });
  if (files.some((f) => /^action\.ya?ml$/.test(f))) facts.components.action = { file: files.find((f) => /^action\.ya?ml$/.test(f)) };
  if (all.some((f) => f.startsWith(".githooks/"))) facts.components.hooks = { dir: ".githooks", files: all.filter((f) => f.startsWith(".githooks/")) };
  if (all.includes("tools/whack/hook.mjs")) facts.components.whack = { dir: "tools/whack" };

  // ---- source code ----
  for (const [f, text] of sources) {
    if (!/\.(m?[jt]sx?|cjs|py|go|rs|rb|php|java|kt)$/.test(f)) continue;
    for (const [re, label, kind] of CODE_TECH) if (re.test(text)) { addTech(label, f, kind); if (kind === "ai") pushUnique(facts.ai.providers, label); }
    for (const m of text.matchAll(/["'`]((?:openai\/)?gpt-[\w.\-]+|llama[\w.\-]*\d[\w.\-]*|mixtral[\w.\-]*|gemini-[\w.\-]+|amazon\.nova-[\w.\-:]+|apac\.amazon\.[\w.\-:]+|eleven_[\w]+|text-embedding-[\w-]+|whisper-[\w-]+)["'`]/g)) pushUnique(facts.ai.models, { id: m[1], source: f });
    for (const m of text.matchAll(/process\.env\.([A-Z][A-Z0-9_]{2,})|os\.environ(?:\.get)?\(\s*["']([A-Z][A-Z0-9_]{2,})/g)) pushUnique(facts.env, { name: m[1] || m[2], source: f });
    for (const m of text.matchAll(/(?:pathname\s*===?\s*|\.(get|post|put|patch|delete)\s*\(\s*|@(?:app|router)\.(get|post|put|patch|delete)\(\s*)["'`](\/[\w\-/:{}]*)["'`]/g)) {
      const method = (m[1] || m[2] || "ANY").toUpperCase();
      if (!facts.endpoints.some((e) => e.path === m[3])) facts.endpoints.push({ method, path: m[3], source: f });
    }
    const header = headerComment(text);
    if (header) facts.codeMap.push({ path: f, summary: header });
    if (/Authorization|Bearer\s|jwt|verifyToken/i.test(text)) pushUnique(facts.security, { what: "Requests are authenticated (bearer token / JWT check)", source: f });
    if (/GetParameterCommand|SecretsManager|ssm:GetParameter/i.test(text)) pushUnique(facts.security, { what: "Secrets are read from AWS Systems Manager / Secrets Manager at runtime, not stored in code", source: f });
    if (/escapeHtml|DOMPurify|textContent\s*=/.test(text)) pushUnique(facts.security, { what: "Page text is rendered as text, not HTML", source: f });
    if (/attachShadow\(\s*\{\s*mode:\s*["']closed/.test(text)) pushUnique(facts.security, { what: "UI is isolated in a closed shadow DOM", source: f });
    if (/untrusted/i.test(text)) pushUnique(facts.security, { what: "Model prompts treat page content as untrusted input", source: f });
    for (const m of text.matchAll(/Usage:\s*([^\n"'`]+)/g)) pushUnique(facts.commands, m[1].trim());
  }
  if (all.some((f) => f === "tools/whack/secrets.mjs")) pushUnique(facts.security, { what: "A pre-commit hook blocks commits that contain API keys or private keys", source: "tools/whack/secrets.mjs" });

  facts.tech = [...tech.values()];
  facts.endpoints.sort((a, b) => a.path.localeCompare(b.path));
  facts.env = facts.env.filter((e) => !/^(NODE_ENV|HOME|PATH|CI|PORT|AWS_REGION|GITHUB_\w+)$/.test(e.name)).sort((a, b) => a.name.localeCompare(b.name));
  facts.codeMap.sort((a, b) => a.path.localeCompare(b.path));
  facts.category = categorize(facts, sources);
  facts.name ||= facts.statement?.title && facts.statement.title.length < 40 ? facts.statement.title : basename(root);
  facts.changelog = changelog(root);
  return facts;
}

function pushUnique(list, item) {
  const key = JSON.stringify(typeof item === "object" ? (item.name || item.id || item.what || item) : item);
  if (!list.some((x) => JSON.stringify(typeof x === "object" ? (x.name || x.id || x.what || x) : x) === key)) list.push(item);
}

function languages(files) {
  const map = { ".js": "JavaScript", ".mjs": "JavaScript", ".cjs": "JavaScript", ".jsx": "JavaScript", ".ts": "TypeScript", ".tsx": "TypeScript", ".py": "Python", ".go": "Go", ".rs": "Rust", ".java": "Java", ".kt": "Kotlin", ".rb": "Ruby", ".php": "PHP", ".cs": "C#", ".swift": "Swift", ".dart": "Dart", ".html": "HTML", ".css": "CSS", ".sql": "SQL", ".ipynb": "Jupyter" };
  const counts = {};
  for (const f of files) { const l = map[extname(f).toLowerCase()]; if (l) counts[l] = (counts[l] || 0) + 1; }
  return Object.entries(counts).sort((a, b) => b[1] - a[1]).map(([name, files]) => ({ name, files }));
}

function headerComment(text) {
  const lines = text.split("\n").slice(0, 12);
  const out = [];
  for (const line of lines) {
    const t = line.trim();
    if (!t && !out.length) continue;
    if (/^#!/.test(t) || /^["']use strict["'];?$/.test(t)) continue;
    const m = /^(?:\/\/+|#(?!!)|\*|\/\*\*?|"""|\'\'\')\s?(.*?)(\*\/|"""|\'\'\')?$/.exec(t);
    if (!m) break;
    if (m[1] && !/^(eslint|@ts-|prettier|type:|-\*-|SPDX)/.test(m[1])) out.push(m[1].trim());
    if (m[2]) break;
  }
  const summary = out.join(" ").replace(/\s+/g, " ").trim();
  if (summary.length < 12 || /^(copyright|license)/i.test(summary)) return "";
  const firstSentence = /^(.{12,180}?[.!?])(\s|$)/.exec(summary)?.[1];
  return firstSentence || summary.slice(0, 160);
}

function readStatement(root, config) {
  const path = join(root, config.problemStatement || "");
  let text = "";
  try { text = readFileSync(path, "utf8"); } catch { return null; }
  const title = /^#\s+(.+)$/m.exec(text)?.[1]?.trim() || "";
  const body = text.replace(/^#.*$/gm, "").trim();
  const firstPara = body.split(/\n\s*\n/).map((p) => p.trim()).find((p) => p && !/^[-*|]/.test(p)) || "";
  const bullets = [...text.matchAll(/^\s*[-*]\s+(.+)$/gm)].map((m) => m[1].trim());
  const sections = {};
  for (const m of text.matchAll(/^##\s+(.+)\n([\s\S]*?)(?=^##\s|(?![\s\S]))/gm)) sections[m[1].trim().toLowerCase()] = m[2].trim();
  return { path: config.problemStatement, title, text: body, firstPara, bullets, sections };
}

// ---- category ----

const CATEGORIES = {
  "ai-ml": { label: "AI / ML project", keywords: /\b(machine learning|deep learning|neural|dataset|train(ing)?|model accuracy|predict\w*|classif\w*|computer vision|nlp|llm|language model|generative|ai[- ]powered|artificial intelligence|embedding|inference)\b/gi },
  fintech: { label: "Fintech application", keywords: /\b(payments?|transactions?|ledger|wallet|upi|bank(ing)?|invoice|loan|credit|kyc|fraud|trading|portfolio|expense|budget|fintech|stripe|razorpay)\b/gi },
  "web-app": { label: "Web application", keywords: /\b(web app|website|dashboard|frontend|backend|full[- ]stack|users? can|sign ?up|login|portal)\b/gi },
  "developer-tool": { label: "Developer tool", keywords: /\b(developer|cli|command[- ]line|git|commit|pre-commit|github actions?|ci\/cd|sdk|library|plugin|ide|vs ?code|lint\w*|devtools?)\b/gi },
  "browser-extension": { label: "Browser extension", keywords: /\b(browser|chrome|extension|tab|web page|content script|beyond the browser)\b/gi },
  mobile: { label: "Mobile app", keywords: /\b(android|ios|mobile app|flutter|react native)\b/gi },
};

function categorize(f, sources) {
  const scores = Object.fromEntries(Object.keys(CATEGORIES).map((k) => [k, 0]));
  const why = Object.fromEntries(Object.keys(CATEGORIES).map((k) => [k, []]));
  const add = (k, n, reason) => { scores[k] += n; if (reason && !why[k].includes(reason)) why[k].push(reason); };
  const has = (re) => f.tech.some((t) => re.test(t.name));

  if (f.components.extension) add("browser-extension", 8, `${f.components.extension.file} is a Manifest V${f.components.extension.mv} extension`);
  if (f.components.cli) add("developer-tool", 6, "package.json declares a CLI binary");
  if (f.components.vscode) add("developer-tool", 6, "VS Code extension manifest");
  if (f.components.action) add("developer-tool", 5, "action.yml (reusable GitHub Action)");
  if (has(/PyTorch|TensorFlow|scikit-learn|Keras|Transformers|XGBoost|LightGBM/)) add("ai-ml", 8, "ML training libraries");
  if (f.files.some((x) => /\.(ipynb)$/.test(x))) add("ai-ml", 3, "Jupyter notebooks");
  if (f.files.some((x) => /\.(pt|pth|onnx|h5|pkl|joblib|safetensors)$/.test(x))) add("ai-ml", 4, "saved model files");
  if (f.files.some((x) => /(^|\/)(data|datasets?)\/.+\.(csv|parquet|jsonl?)$/i.test(x))) add("ai-ml", 2, "datasets in the repository");
  if (f.ai.providers.length) add("ai-ml", 3, `calls ${f.ai.providers.join(", ")}`);
  if (has(/Stripe|Razorpay|Plaid|PayPal/)) add("fintech", 8, "payment SDK");
  if (has(/React|Vue|Svelte|Next\.js|Angular|Express|FastAPI|Flask|Django|Nuxt/)) add("web-app", 4, "web framework");
  if (f.endpoints.length) add("web-app", 2, `${f.endpoints.length} HTTP endpoints`);
  if (f.files.some((x) => /(^|\/)(android|ios)\//.test(x) || /pubspec\.yaml$/.test(x))) add("mobile", 8, "mobile project files");

  const statementText = f.statement?.text || "";
  for (const [k, c] of Object.entries(CATEGORIES)) {
    const hits = (statementText.match(c.keywords) || []).length;
    if (hits) add(k, Math.min(5, hits * 0.7), "problem statement wording");
  }
  const ranked = Object.entries(scores).filter(([, s]) => s > 0).sort((a, b) => b[1] - a[1]);
  const primary = ranked[0]?.[0] || "web-app";
  const secondary = ranked.slice(1).filter(([, s]) => s >= (ranked[0]?.[1] || 0) * 0.35).map(([k]) => k).slice(0, 2);
  return { primary, secondary, label: CATEGORIES[primary].label, labels: Object.fromEntries(Object.entries(CATEGORIES).map(([k, c]) => [k, c.label])), scores, why };
}

// ---- history ----

function changelog(root) {
  let log = "";
  try { log = execFileSync("git", ["log", "-n", "200", "--no-merges", "--pretty=%h%x09%ad%x09%an%x09%s", "--date=short"], { cwd: root, encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] }); } catch { return null; }
  const commits = log.split("\n").filter(Boolean).map((l) => { const [hash, date, author, ...s] = l.split("\t"); return { hash, date, author, subject: s.join("\t") }; })
    .filter((c) => !/\[bot\]$/.test(c.author));
  if (!commits.length) return null;
  const groups = {};
  let conventional = 0;
  for (const c of commits) {
    const m = /^([a-z]+): (.+)$/.exec(c.subject);
    if (m && TYPE_NAMES.includes(m[1])) { conventional++; (groups[m[1]] ||= []).push({ ...c, text: m[2] }); }
  }
  return { total: commits.length, conventional, groups, latest: commits[0] };
}

// ---- lookup tables ----

const NPM_TECH = [
  ["react", "React", "frontend"], ["next", "Next.js", "frontend"], ["vue", "Vue", "frontend"], ["svelte", "Svelte", "frontend"], ["@angular/core", "Angular", "frontend"],
  ["vite", "Vite", "tooling"], ["tailwindcss", "Tailwind CSS", "frontend"], ["express", "Express", "backend"], ["fastify", "Fastify", "backend"], ["hono", "Hono", "backend"],
  ["@aws-sdk", "AWS SDK for JavaScript v3", "cloud"], ["aws-sdk", "AWS SDK for JavaScript", "cloud"], ["firebase", "Firebase", "cloud"], ["@supabase/supabase-js", "Supabase", "data"],
  ["mongoose", "MongoDB (Mongoose)", "data"], ["prisma", "Prisma", "data"], ["pg", "PostgreSQL", "data"], ["redis", "Redis", "data"],
  ["openai", "OpenAI SDK", "ai"], ["groq-sdk", "Groq SDK", "ai"], ["langchain", "LangChain", "ai"], ["@tensorflow/tfjs", "TensorFlow.js", "ai"],
  ["stripe", "Stripe", "fintech"], ["razorpay", "Razorpay", "fintech"], ["plaid", "Plaid", "fintech"],
  ["commander", "Commander (CLI)", "tooling"], ["yargs", "yargs (CLI)", "tooling"], ["jest", "Jest", "testing"], ["vitest", "Vitest", "testing"], ["playwright", "Playwright", "testing"],
  ["electron", "Electron", "frontend"], ["react-native", "React Native", "mobile"],
];
const PY_TECH = [
  ["torch", "PyTorch", "ai"], ["tensorflow", "TensorFlow", "ai"], ["keras", "Keras", "ai"], ["scikit-learn", "scikit-learn", "ai"], ["sklearn", "scikit-learn", "ai"],
  ["transformers", "Hugging Face Transformers", "ai"], ["xgboost", "XGBoost", "ai"], ["lightgbm", "LightGBM", "ai"], ["pandas", "pandas", "data"], ["numpy", "NumPy", "data"],
  ["fastapi", "FastAPI", "backend"], ["flask", "Flask", "backend"], ["django", "Django", "backend"], ["streamlit", "Streamlit", "frontend"], ["langchain", "LangChain", "ai"],
  ["openai", "OpenAI SDK", "ai"], ["groq", "Groq SDK", "ai"], ["stripe", "Stripe", "fintech"], ["razorpay", "Razorpay", "fintech"], ["click", "Click (CLI)", "tooling"], ["typer", "Typer (CLI)", "tooling"], ["pytest", "pytest", "testing"],
];
const FILE_TECH = [
  [/(^|\/)Dockerfile$/, "Docker", "tooling"], [/(^|\/)docker-compose\.ya?ml$/, "Docker Compose", "tooling"], [/\.tf$/, "Terraform", "cloud"],
  [/(^|\/)go\.mod$/, "Go", "language"], [/(^|\/)Cargo\.toml$/, "Rust", "language"], [/(^|\/)pubspec\.yaml$/, "Flutter", "mobile"], [/\.sql$/, "SQL", "data"],
];
const CODE_TECH = [
  [/api\.groq\.com|from ["']groq-sdk["']|import groq/i, "Groq (LLM inference)", "ai"],
  [/api\.openai\.com|from ["']openai["']|import openai/i, "OpenAI API", "ai"],
  [/client-bedrock-runtime|bedrock-runtime|ConverseCommand/, "Amazon Bedrock", "ai"],
  [/generativelanguage\.googleapis|@google\/generative-ai|google\.generativeai/, "Google Gemini API", "ai"],
  [/api\.elevenlabs\.io/, "ElevenLabs (text-to-speech)", "ai"],
  [/huggingface\.co|@huggingface\//, "Hugging Face", "ai"],
  [/client-dynamodb|lib-dynamodb|boto3\.resource\(["']dynamodb/, "Amazon DynamoDB", "data"],
  [/client-ssm|GetParameterCommand/, "AWS Systems Manager Parameter Store", "cloud"],
  [/client-s3|PutObjectCommand/, "Amazon S3", "data"],
  [/chrome\.(storage|runtime|tabs|sidePanel|scripting)\./, "Chrome Extension APIs", "frontend"],
  [/\bcanvas\b.*getContext\(["']2d/, "HTML Canvas", "frontend"],
  [/SpeechRecognition|webkitSpeechRecognition/, "Web Speech API", "frontend"],
];

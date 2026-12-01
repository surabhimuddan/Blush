// Reads staged changes and classifies them with the wHACKiest commit convention.
// Pure heuristics by default: nothing leaves the machine unless a model key is opted in.
import { execFileSync } from "node:child_process";
import { TYPES, TYPE_NAMES } from "./conventions.mjs";

const MAX_PATCH_BYTES = 2_000_000;

export function git(args, cwd = process.cwd()) {
  return execFileSync("git", args, { cwd, encoding: "utf8", maxBuffer: MAX_PATCH_BYTES * 4, stdio: ["ignore", "pipe", "pipe"] });
}

// ---------- reading the index ----------

export function readStaged(cwd) {
  const nameStatus = git(["diff", "--cached", "--name-status", "-M", "--no-color"], cwd);
  const numstat = git(["diff", "--cached", "--numstat", "-M", "--no-color"], cwd);
  let patch = git(["diff", "--cached", "-U0", "-M", "--no-color", "--no-ext-diff"], cwd);
  if (patch.length > MAX_PATCH_BYTES) patch = patch.slice(0, MAX_PATCH_BYTES);
  let branch = "";
  try { branch = git(["rev-parse", "--abbrev-ref", "HEAD"], cwd).trim(); } catch { /* no commits yet */ }
  return { files: mergeFileInfo(nameStatus, numstat, patch), branch };
}

export function mergeFileInfo(nameStatus, numstat, patch) {
  const files = new Map();
  for (const line of nameStatus.split("\n").filter(Boolean)) {
    const parts = line.split("\t");
    const code = parts[0][0];
    const path = parts[parts.length - 1];
    files.set(path, { path, from: code === "R" ? parts[1] : null, status: code, added: 0, removed: 0, binary: false, plus: [], minus: [], contexts: [] });
  }
  for (const line of numstat.split("\n").filter(Boolean)) {
    const [a, r, ...rest] = line.split("\t");
    const raw = rest.join("\t");
    const path = raw.includes("=>") ? renameTarget(raw) : raw;
    const file = files.get(path);
    if (!file) continue;
    if (a === "-") file.binary = true;
    else { file.added = Number(a); file.removed = Number(r); }
  }
  for (const [path, body] of splitPatch(patch)) {
    const file = files.get(path);
    if (!file) continue;
    for (const line of body) {
      const hunk = /^@@ [^@]+ @@ ?(.*)$/.exec(line);
      if (hunk) { const name = contextSymbol(hunk[1]); if (name && !file.contexts.includes(name)) file.contexts.push(name); continue; }
      if (line.startsWith("+") && !line.startsWith("+++")) file.plus.push(line.slice(1));
      else if (line.startsWith("-") && !line.startsWith("---")) file.minus.push(line.slice(1));
    }
  }
  return [...files.values()];
}

// Git puts the enclosing function in each hunk header: "@@ -10,2 +10,3 @@ function planStep(".
function contextSymbol(text) {
  const m = NEW_SYMBOL.exec(text) || /(?:^|\s)(?:async\s+)?([A-Za-z_]\w*)\s*\(/.exec(text) || /^\s*([A-Za-z_][\w-]*)\s*[:{]/.exec(text);
  const name = m && (m[1] || m[2]);
  return name && !/^(if|for|while|switch|return|catch|function|import|export|from|const|let|var|else|try|new|await|async|class)$/.test(name) ? name : null;
}

function renameTarget(raw) {
  // "dir/{old => new}/file" or "old => new"
  const brace = /^(.*)\{(.*) => (.*)\}(.*)$/.exec(raw);
  if (brace) return (brace[1] + brace[3] + brace[4]).replace(/\/\//g, "/");
  return raw.split(" => ").pop();
}

function splitPatch(patch) {
  const out = new Map();
  let current = null;
  for (const line of patch.split("\n")) {
    const header = /^diff --git a\/(.+?) b\/(.+)$/.exec(line);
    if (header) { current = header[2]; out.set(current, []); continue; }
    if (current) out.get(current).push(line);
  }
  return out;
}

// ---------- signals ----------

const PATH_RULES = [
  ["scribble", /(\.(md|mdx|rst|adoc|txt)$)|(^|\/)(docs?|documentation)\/|(^|\/)(LICENSE|CHANGELOG|CONTRIBUTING|AUTHORS)(\.|$)/i, "documentation file"],
  ["checkpoint", /(^|\/)(tests?|__tests__|spec|specs|e2e|cypress|playwright)\/|\.(test|spec)\.[a-z]+$|(^|\/)test_[^/]+\.py$|_test\.go$/i, "test file"],
  ["polish", /\.(css|scss|sass|less|svg|png|jpe?g|gif|webp|ico|html?|vue|svelte)$|(^|\/)(ui|components?|styles?|theme|assets|views|pages|layouts?)\//i, "UI/style file"],
  ["experiment", /(^|\/)(experiments?|prototypes?|sandbox|playground|poc|spikes?|scratch|labs?|dev-local)\/|\.ipynb$/i, "experiment/prototype path"],
  ["blueprint", /(^|\/)(Dockerfile|docker-compose\.ya?ml|Makefile|template\.ya?ml|wrangler\.(toml|jsonc?)|tsconfig[^/]*\.json|(vite|webpack|rollup|babel|eslint)[^/]*\.(c?js|mjs|json)|\.github\/workflows\/[^/]+|[^/]+\.tf|serverless\.ya?ml)$/i, "build/infrastructure config"],
  ["brainwave", /(^|\/)(ml|models?|ai|llm|prompts?|inference|training|notebooks?|embeddings?)\/|(planner|prompt|llm|bedrock|embedding|classifier|predict)[^/]*\.[a-z]+$|\.(ipynb|pt|pth|onnx|h5|pkl|safetensors)$/i, "AI/ML path"],
  ["tune", /(^|\/)(perf|benchmarks?|bench)\/|(cache|perf|benchmark)[^/]*\.[a-z]+$/i, "performance path"],
];

const CONTENT_RULES = [
  ["brainwave", /\b(llm|gpt[-\w]*|groq|openai|bedrock|gemini|ollama|mistral|prompt|embeddings?|inference|model_?id|chat\/completions|tensor(flow)?|torch|sklearn|predict(ion)?|classifier|neural|transformers?|fine-?tun\w*)\b/i, "AI/model terms"],
  ["unbreak", /\b(fix(es|ed)?|bug|crash(es)?|stale|race condition|edge case|typo|regression|workaround|broken|incorrect|wrong)\b/i, "bug-fix wording"],
  ["unbreak", /\?\.|\?\?|if \(!|\bcatch\s*\(|\btry\s*\{|\bisNaN\b|=== null|!== undefined|Number\.isFinite/, "defensive checks"],
  ["polish", /\b(color|margin|padding|font-?\w*|animation|transition|hover|tooltip|layout|border-radius|opacity|z-index|placeholder|textContent|aria-[a-z]+|className|cursor|shadow|theme)\b/i, "UI/UX properties"],
  ["tune", /\b(cache[ds]?|memoi[sz]e|debounce|throttle|lazy|Promise\.all|batch(ed|ing)?|parallel|concurren\w*|pool|prefetch|preload|precompute|requestIdleCallback|performance\.now|index(ed|es)?)\b/i, "performance terms"],
  ["checkpoint", /\b(describe|it|test|expect|assert\w*)\s*\(|\bassert\./, "test assertions"],
  ["experiment", /\b(experiment(al)?|prototype|spike|proof of concept|feature flag|try out|playground)\b/i, "experiment wording"],
  ["blueprint", /\b(refactor\w*|restructur\w*|extract(ed)?|rename[ds]?|reorgani[sz]\w*|decouple\w*|abstraction|interface)\b/i, "refactor wording"],
];

const BRANCH_RULES = [
  ["unbreak", /(^|\/)(fix|bug|hotfix)/i], ["whack", /(^|\/)(feat|feature)/i], ["scribble", /(^|\/)docs?/i],
  ["experiment", /(^|\/)(exp|spike|proto)/i], ["tune", /(^|\/)perf/i], ["blueprint", /(^|\/)(refactor|arch|infra|chore)/i],
  ["checkpoint", /(^|\/)tests?/i], ["polish", /(^|\/)(ui|ux|style)/i], ["brainwave", /(^|\/)(ai|ml|model)/i],
];

const CODE_FILE = /\.(m?[jt]sx?|cjs|py|go|rs|java|kt|swift|rb|php|cs|c|cc|cpp|h|hpp|dart|scala|sh)$/i;
const COMMENT_LINE = /^\s*(\/\/|#|\*|\/\*|\*\/|<!--|--)/;
const NEW_SYMBOL = /(?:export\s+)?(?:async\s+)?(?:function\s*\*?\s*|class\s+|def\s+|func\s+|fn\s+)([A-Za-z_]\w*)|(?:const|let|var)\s+([A-Za-z_]\w*)\s*=\s*(?:async\s*)?(?:\([^)]*\)|[A-Za-z_]\w*)\s*=>/;
const ROUTE = /(?:pathname\s*===?\s*|\.(?:get|post|put|patch|delete|route)\s*\(\s*|Path:\s*)["'`](\/[\w\-/:{}]*)["'`]?/;

function lineCount(f) { return f.added + f.removed; }
function weightOf(f) { return f.binary ? 1.5 : 1 + Math.log2(1 + lineCount(f)); }

function scoreFile(file) {
  const scores = Object.fromEntries(TYPE_NAMES.map((t) => [t, 0]));
  const why = Object.fromEntries(TYPE_NAMES.map((t) => [t, new Set()]));
  const add = (type, points, reason) => { scores[type] += points; if (reason) why[type].add(reason); };

  const pureMove = file.status === "R" && file.added + file.removed < 6;
  if (pureMove) add("blueprint", 6, "file moved/renamed");
  else {
    for (const [type, re, reason] of PATH_RULES) if (re.test(file.path)) add(type, 3, reason);
    if (file.status === "R") add("blueprint", 2, "file renamed");
  }
  if (file.status === "D") add("blueprint", 1.5, "file removed");

  const plus = file.plus, minus = file.minus;
  const isCode = CODE_FILE.test(file.path);
  if (isCode && plus.length && plus.every((l) => !l.trim() || COMMENT_LINE.test(l)) && minus.every((l) => !l.trim() || COMMENT_LINE.test(l))) {
    add("scribble", 4, "comment-only change");
  }

  const text = plus.join("\n");
  for (const [type, re, reason] of CONTENT_RULES) {
    const hits = (text.match(new RegExp(re.source, re.flags.includes("g") ? re.flags : re.flags + "g")) || []).length;
    if (hits) add(type, Math.min(3, 0.6 + 0.4 * hits), reason);
  }
  // Removed-line wording matters for fixes ("// TODO: broken" removed, guard added).
  if (/\b(TODO|FIXME|XXX|HACK)\b/.test(minus.join("\n"))) add("unbreak", 1, "resolved TODO/FIXME");

  const symbols = newSymbols(file);
  const routes = plus.map((l) => ROUTE.exec(l)?.[1]).filter(Boolean);
  const prototypePath = PATH_RULES.find(([t]) => t === "experiment")[1].test(file.path);
  if (file.status === "A" && isCode && !/test/i.test(file.path) && !prototypePath) add("whack", 3, "new source file");
  if (routes.length) add("whack", 2, "new route/endpoint");
  if (symbols.length && file.added > file.removed * 2) add("whack", Math.min(3, symbols.length), "new functions");
  if (isCode && file.status === "M" && file.added + file.removed <= 12 && file.removed > 0 && file.added > 0) {
    add("unbreak", 1, "small edit to existing lines");
  }
  if (isCode && file.status === "M" && file.added > 30 && file.removed > 30 && Math.abs(file.added - file.removed) / (file.added + file.removed) < 0.25) {
    add("blueprint", 1.5, "balanced rewrite");
  }
  return { scores, why, symbols, routes };
}

function newSymbols(file) {
  const removed = new Set(file.minus.map((l) => symbolOf(l)).filter(Boolean));
  const seen = new Set();
  const out = [];
  for (const line of file.plus) {
    const name = symbolOf(line);
    if (name && !removed.has(name) && !seen.has(name) && name.length > 2) { seen.add(name); out.push(name); }
  }
  return out;
}

function symbolOf(line) {
  const m = NEW_SYMBOL.exec(line);
  return m ? (m[1] || m[2]) : null;
}

// ---------- analysis ----------

export function analyze({ files, branch = "" }) {
  const totals = Object.fromEntries(TYPE_NAMES.map((t) => [t, 0]));
  const evidence = Object.fromEntries(TYPE_NAMES.map((t) => [t, new Set()]));
  const perFile = [];

  for (const file of files) {
    const s = scoreFile(file);
    const fileTotal = Object.values(s.scores).reduce((a, b) => a + b, 0);
    let dominant = "whack";
    if (fileTotal > 0) {
      dominant = TYPE_NAMES.reduce((best, t) => (s.scores[t] > s.scores[best] ? t : best), TYPE_NAMES[0]);
      const w = weightOf(file);
      for (const t of TYPE_NAMES) {
        if (!s.scores[t]) continue;
        totals[t] += (s.scores[t] / fileTotal) * w;
        for (const r of s.why[t]) evidence[t].add(`${r} (${file.path})`);
      }
    } else {
      totals.whack += 0.5 * weightOf(file);
      evidence.whack.add(`general change (${file.path})`);
    }
    perFile.push({ ...file, dominant, symbols: s.symbols, routes: s.routes });
  }

  for (const [type, re] of BRANCH_RULES) {
    if (re.test(branch)) { totals[type] += 1.5; evidence[type].add(`branch name "${branch}"`); break; }
  }

  const ranked = TYPE_NAMES.map((t) => ({ type: t, score: totals[t] })).filter((r) => r.score > 0).sort((a, b) => b.score - a.score);
  if (!ranked.length) ranked.push({ type: "whack", score: 1 });
  const sum = ranked.reduce((a, r) => a + r.score, 0);
  const top = ranked[0];
  const alternatives = ranked.slice(1).filter((r) => r.score >= top.score * 0.5).slice(0, 3)
    .map((r) => ({ type: r.type, confidence: r.score / sum }));

  return {
    type: top.type,
    confidence: top.score / sum,
    ranked: ranked.map((r) => ({ type: r.type, confidence: r.score / sum })),
    alternatives,
    evidence: Object.fromEntries(TYPE_NAMES.map((t) => [t, [...evidence[t]].slice(0, 4)])),
    files: perFile,
    split: splitPlan(perFile, top.type, alternatives),
  };
}

// When files clearly belong to different categories, suggest separate commits.
function splitPlan(files, primary, alternatives) {
  if (files.length < 2 || !alternatives.length) return null;
  const groups = {};
  for (const f of files) (groups[f.dominant] ||= []).push(f.path);
  const kinds = Object.keys(groups);
  if (kinds.length < 2) return null;
  return kinds.sort((a, b) => (a === primary ? -1 : b === primary ? 1 : groups[b].length - groups[a].length))
    .map((type) => ({ type, paths: groups[type] }));
}

// ---------- message ----------

const STOP_WORDS = new Set(["index", "main", "app", "src", "lib", "utils", "util", "helpers", "mod", "init", "handler", "default"]);

export function humanize(name) {
  return String(name)
    .replace(/\.[a-z0-9]+$/i, "")
    .replace(/([a-z0-9])([A-Z])/g, "$1 $2")
    .replace(/([A-Z]+)([A-Z][a-z])/g, "$1 $2")
    .replace(/[_\-.]+/g, " ")
    .toLowerCase()
    .trim();
}

function stem(path) {
  const parts = path.split("/");
  const base = humanize(parts[parts.length - 1]);
  if (!STOP_WORDS.has(base)) return base;
  return humanize(parts[parts.length - 2] || base);
}

function area(paths) {
  const dirs = paths.map((p) => p.split("/").slice(0, -1));
  if (!dirs.length) return "";
  let common = dirs[0];
  for (const d of dirs.slice(1)) {
    let i = 0;
    while (i < common.length && i < d.length && common[i] === d[i]) i++;
    common = common.slice(0, i);
  }
  const last = common.filter((s) => !["src", "lib", "app"].includes(s)).pop();
  return last ? humanize(last) : "";
}

function topicFor(type, analysis) {
  const mine = analysis.files.filter((f) => f.dominant === type);
  const pool = (mine.length ? mine : analysis.files).slice().sort((a, b) => lineCount(b) - lineCount(a));
  const lead = pool[0];
  if (!lead) return "project";

  const route = pool.flatMap((f) => f.routes)[0];
  const added = analysis.files.filter((f) => f.status === "A");
  if (type === "whack" && added.length >= 4) {
    const counts = {};
    for (const f of added) { const d = f.path.split("/").slice(0, -1).filter((s) => !["src", "lib", "app"].includes(s)).pop(); if (d) counts[d] = (counts[d] || 0) + 1; }
    const top = Object.entries(counts).sort((a, b) => b[1] - a[1])[0];
    if (top && top[1] >= 2) return `${humanize(top[0].replace(/^\./, ""))} module`;
  }
  if (type === "whack" && route) return `${route} endpoint`;

  if (["whack", "brainwave", "tune", "checkpoint", "experiment"].includes(type)) {
    const symbol = pool.flatMap((f) => f.symbols).find((s) => !STOP_WORDS.has(s.toLowerCase()));
    if (symbol) return humanize(symbol);
  }
  const changedConst = (f) => {
    const before = new Set(f.minus.map((l) => /(?:const|let|var)\s+([A-Za-z_]\w*)\s*=/.exec(l)?.[1]).filter(Boolean));
    return f.plus.map((l) => /(?:const|let|var)\s+([A-Za-z_]\w*)\s*=/.exec(l)?.[1]).find((n) => n && before.has(n));
  };
  if (["unbreak", "tune"].includes(type) && pool.length === 1 && changedConst(lead)) return `${humanize(changedConst(lead))} in ${stem(lead.path)}`;
  if (["unbreak", "tune", "blueprint"].includes(type) && pool.length === 1 && lead.contexts?.length === 1) {
    return `${humanize(lead.contexts[0])} in ${stem(lead.path)}`;
  }
  if (pool.length === 1) return stem(lead.path);
  const where = area(pool.map((f) => f.path));
  const names = [...new Set(pool.slice(0, 2).map((f) => stem(f.path)))];
  return where && !names.includes(where) ? `${where} ${names[0]}` : names.join(" and ");
}

const PROVIDER = /\b(groq|openai|bedrock|gemini|ollama|mistral|elevenlabs|huggingface)\b/i;

export function describe(type, analysis) {
  const topic = topicFor(type, analysis);
  const text = analysis.files.flatMap((f) => f.plus).join("\n");
  const docFile = analysis.files.find((f) => /readme/i.test(f.path));
  let description;
  switch (type) {
    case "scribble":
      description = docFile ? "update readme" : `document ${topic}`;
      break;
    case "checkpoint":
      description = `add tests for ${topic.replace(/\s*(test|spec)s?$/, "")}`;
      break;
    case "polish":
      description = /aria-|keyboard|focus/i.test(text) ? `improve ${topic} accessibility` : `refine ${topic} ui`;
      break;
    case "brainwave": {
      const provider = PROVIDER.exec(text)?.[1]?.toLowerCase();
      description = provider ? `wire ${provider} into ${topic}` : `implement ${topic}`;
      break;
    }
    case "blueprint": {
      const renamed = analysis.files.filter((f) => f.status === "R").length;
      const config = analysis.files.find((f) => PATH_RULES[4][1].test(f.path));
      description = renamed ? `restructure ${area(analysis.files.map((f) => f.path)) || topic}` : config ? `update ${stem(config.path)} setup` : `refactor ${topic}`;
      break;
    }
    case "unbreak": {
      const issue = /\b(timeout|crash|race condition|memory leak|off-by-one|infinite loop|double submit)\b/i.exec(text)?.[1];
      description = issue ? `fix ${issue.toLowerCase()} in ${topic.split(" in ")[0]}` : `fix ${topic}`;
      break;
    }
    default:
      description = `${TYPES[type].verb} ${topic}`;
  }
  return clamp(description.replace(/\s+/g, " ").trim(), 72 - type.length - 2);
}

function clamp(text, max) {
  if (text.length <= max) return text;
  return text.slice(0, max).replace(/\s+\S*$/, "");
}

export function bodyFor(analysis) {
  const lines = analysis.files.slice(0, 8).map((f) => {
    const delta = f.binary ? "binary" : `+${f.added} -${f.removed}`;
    const label = f.status === "A" ? "new" : f.status === "D" ? "deleted" : f.status === "R" ? `renamed from ${f.from}` : delta;
    return `- ${f.path} (${f.status === "M" ? delta : label})`;
  });
  if (analysis.files.length > 8) lines.push(`- …and ${analysis.files.length - 8} more files`);
  const also = analysis.alternatives.map((a) => a.type);
  if (also.length) lines.push("", `Also touches: ${also.join(", ")}`);
  return lines.join("\n");
}

export function suggest(staged) {
  const analysis = analyze(staged);
  return { ...analysis, description: describe(analysis.type, analysis), body: bodyFor(analysis) };
}

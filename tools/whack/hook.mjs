#!/usr/bin/env node
// Entry point for the Git hooks in .githooks/.
//   pre-commit          inspect staged changes, block leaked keys, cache the suggestion
//   prepare <file> ...  put the suggested message in the editor (or prefix a -m message)
//   commit-msg <file>   enforce "<prefix>: <description>"
import { readFileSync, writeFileSync, mkdirSync, existsSync } from "node:fs";
import { dirname } from "node:path";
import { git, readStaged, suggest } from "./classify.mjs";
import { TYPES, TYPE_NAMES, HEADER, GIT_GENERATED, parseHeader } from "./conventions.mjs";
import { findSecrets } from "./secrets.mjs";
import { askJson, modelKey } from "./llm.mjs";

const out = (...lines) => process.stderr.write(lines.join("\n") + "\n");
const pct = (x) => `${Math.round(x * 100)}%`;

// Conventional Commit prefixes people type out of habit.
const ALIASES = {
  feat: "whack", feature: "whack", add: "whack", fix: "unbreak", bugfix: "unbreak", hotfix: "unbreak",
  style: "polish", ui: "polish", ux: "polish", docs: "scribble", doc: "scribble", perf: "tune",
  test: "checkpoint", tests: "checkpoint", refactor: "blueprint", chore: "blueprint", build: "blueprint",
  ci: "blueprint", arch: "blueprint", exp: "experiment", spike: "experiment", wip: "experiment",
  ai: "brainwave", ml: "brainwave",
};

function cachePath() {
  return git(["rev-parse", "--git-path", "whack/suggestion.json"]).trim();
}

function indexTree() {
  try { return git(["write-tree"]).trim(); } catch { return ""; }
}

export async function refine(suggestion) {
  if (!modelKey()) return suggestion;
  const summary = suggestion.files.slice(0, 20).map((f) => `${f.status} ${f.path} +${f.added} -${f.removed}`).join("\n");
  const sample = suggestion.files.flatMap((f) => [`--- ${f.path}`, ...f.plus.slice(0, 40).map((l) => `+${l}`), ...f.minus.slice(0, 15).map((l) => `-${l}`)]).join("\n").slice(0, 5000);
  const result = await askJson({
    system: [
      "You write git commit messages using this convention: <prefix>: <description>.",
      `Allowed prefixes: ${TYPE_NAMES.map((t) => `${t} (${TYPES[t].purpose})`).join(", ")}.`,
      "Description: lowercase imperative, specific to the change, at most 60 characters, no trailing period.",
      'Return JSON: {"type": "<prefix>", "description": "<description>"}.',
    ].join(" "),
    user: `Heuristic guess: ${suggestion.type} (${pct(suggestion.confidence)}).\nFiles:\n${summary}\n\nDiff sample:\n${sample}`,
  });
  const type = typeof result?.type === "string" ? result.type.trim().toLowerCase() : "";
  const description = typeof result?.description === "string" ? result.description.trim().replace(/\.$/, "") : "";
  if (!TYPES[type] || !description || description.length > 72 || /\n/.test(description)) return suggestion;
  return { ...suggestion, type, description: description[0].toLowerCase() + description.slice(1), refined: true };
}

async function currentSuggestion() {
  const tree = indexTree();
  try {
    const cached = JSON.parse(readFileSync(cachePath(), "utf8"));
    if (cached.tree && cached.tree === tree) return cached.suggestion;
  } catch { /* no cache */ }
  const staged = readStaged();
  if (!staged.files.length) return null;
  const s = await refine(suggest(staged));
  saveCache(tree, s);
  return s;
}

function saveCache(tree, suggestion) {
  try {
    const path = cachePath();
    mkdirSync(dirname(path), { recursive: true });
    const slim = { ...suggestion, files: suggestion.files.map(({ plus, minus, ...f }) => ({ ...f, plus: [], minus: [] })) };
    writeFileSync(path, JSON.stringify({ tree, suggestion: slim }));
  } catch { /* cache is optional */ }
}

function explain(s) {
  const lines = [
    `wHACKiest: ${s.type}: ${s.description}`,
    `  ${TYPES[s.type].purpose} · confidence ${pct(s.confidence)}${s.refined ? " · refined by model" : ""}`,
  ];
  for (const reason of (s.evidence?.[s.type] || []).slice(0, 3)) lines.push(`  why: ${reason}`);
  if (s.alternatives?.length) lines.push(`  also possible: ${s.alternatives.map((a) => `${a.type} (${pct(a.confidence)})`).join(", ")}`);
  return lines;
}

// ---------- pre-commit ----------

async function preCommit() {
  if (process.env.WHACK_SKIP === "1") return 0;
  const staged = readStaged();
  if (!staged.files.length) return 0;

  const secrets = findSecrets(staged.files);
  if (secrets.length && process.env.WHACK_ALLOW_SECRETS !== "1") {
    out("", "wHACKiest blocked this commit: it looks like a secret is staged.");
    for (const s of secrets.slice(0, 10)) out(`  ${s.kind} in ${s.path}: ${s.preview}`);
    out("  Move it to an environment variable or a secret store, then stage again.");
    out("  If this is a false alarm: WHACK_ALLOW_SECRETS=1 git commit ...", "");
    return 1;
  }

  const s = await refine(suggest(staged));
  saveCache(indexTree(), s);
  for (const line of explain(s)) out(line);
  if (s.split && s.confidence < 0.5) {
    out("  tip: these changes mix categories. To commit them separately:");
    for (const g of s.split) out(`    ${g.type}: git restore --staged . && git add ${g.paths.slice(0, 4).map(q).join(" ")}${g.paths.length > 4 ? " …" : ""}`);
  }
  return 0;
}

const q = (p) => (/[\s"'$]/.test(p) ? `"${p.replace(/"/g, '\\"')}"` : p);

// ---------- prepare-commit-msg ----------

async function prepare(file, source) {
  if (process.env.WHACK_SKIP === "1" || ["merge", "squash", "commit"].includes(source)) return 0;
  const existing = existsSync(file) ? readFileSync(file, "utf8") : "";
  const firstLine = existing.split("\n").find((l) => l.trim() && !l.startsWith("#")) || "";
  if (HEADER.test(firstLine) || GIT_GENERATED.test(firstLine)) return 0;

  const s = await currentSuggestion();
  if (!s) return 0;

  if (source === "message" && firstLine) {
    // git commit -m "..." or the VS Code message box: keep the author's words, fix the prefix.
    const alias = /^([A-Za-z]+)(\([^)]*\))?!?:\s*(.+)$/.exec(firstLine);
    const type = alias && ALIASES[alias[1].toLowerCase()] ? ALIASES[alias[1].toLowerCase()] : s.type;
    const text = alias && ALIASES[alias[1].toLowerCase()] ? alias[3] : firstLine;
    const fixed = `${type}: ${text[0].toLowerCase()}${text.slice(1)}`;
    writeFileSync(file, existing.replace(firstLine, fixed));
    out(`wHACKiest: message prefixed → "${fixed}"`);
    return 0;
  }

  const guide = [
    "",
    s.body,
    "",
    "# ── wHACKiest suggestion ─────────────────────────────────────────",
    ...explain(s).map((l) => `# ${l}`),
    "#",
    "# Review the message above: edit it, change the prefix, or keep it.",
    "# Save and close to commit. Delete everything to cancel the commit.",
    `# Prefixes: ${TYPE_NAMES.join(", ")}`,
  ];
  if (s.split) {
    guide.push("#", "# These changes span several categories. Separate commits could be:");
    for (const g of s.split) guide.push(`#   ${g.type}: ${g.paths.slice(0, 5).join(", ")}${g.paths.length > 5 ? ", …" : ""}`);
  }
  writeFileSync(file, `${s.type}: ${s.description}\n${guide.join("\n")}\n${existing}`);
  return 0;
}

// ---------- commit-msg ----------

function commitMsg(file) {
  if (process.env.WHACK_SKIP === "1") return 0;
  const lines = readFileSync(file, "utf8").split("\n");
  const first = lines.find((l) => l.trim() && !l.startsWith("#")) || "";
  if (GIT_GENERATED.test(first) || HEADER.test(first)) {
    const header = parseHeader(first);
    if (header && first.length > 100) out("wHACKiest: tip: keep the first line under 100 characters.");
    return 0;
  }
  out("", `wHACKiest: "${first}" doesn't follow "<prefix>: <description>".`);
  out(`  Prefixes: ${TYPE_NAMES.map((t) => `${t} (${TYPES[t].purpose})`).join(", ")}`);
  out('  Example: unbreak: resolve API timeout issue', "  Run without a message to get a suggestion, or skip once with WHACK_SKIP=1.", "");
  return 1;
}

// ---------- main ----------

const [command, ...args] = process.argv.slice(2);
const run = { "pre-commit": preCommit, prepare: () => prepare(args[0], args[1] || ""), "commit-msg": () => commitMsg(args[0]) }[command];
if (run) {
  Promise.resolve(run()).then((code) => process.exit(code), (error) => {
    // A crash in the helper never blocks a commit.
    out(`wHACKiest: skipped (${error.message})`);
    process.exit(0);
  });
}

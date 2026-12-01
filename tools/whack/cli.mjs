#!/usr/bin/env node
// wHACKiest command line.
//   node tools/whack/cli.mjs install     use .githooks for this clone
//   node tools/whack/cli.mjs uninstall   go back to the default hooks
//   node tools/whack/cli.mjs suggest     print the suggested message for staged changes
//   node tools/whack/cli.mjs commit      review, edit and approve the suggestion, then commit
//   node tools/whack/cli.mjs check "<message>"
import { writeFileSync, mkdtempSync, chmodSync, readdirSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createInterface } from "node:readline/promises";
import { spawnSync } from "node:child_process";
import { git, readStaged, suggest, describe } from "./classify.mjs";
import { TYPES, TYPE_NAMES, HEADER, GIT_GENERATED } from "./conventions.mjs";
import { findSecrets } from "./secrets.mjs";
import { refine } from "./hook.mjs";

const pct = (x) => `${Math.round(x * 100)}%`;
const bold = (s) => (process.stdout.isTTY ? `\x1b[1m${s}\x1b[0m` : s);
const dim = (s) => (process.stdout.isTTY ? `\x1b[2m${s}\x1b[0m` : s);
const green = (s) => (process.stdout.isTTY ? `\x1b[32m${s}\x1b[0m` : s);

function install() {
  const root = git(["rev-parse", "--show-toplevel"]).trim();
  git(["config", "core.hooksPath", ".githooks"], root);
  for (const name of readdirSync(join(root, ".githooks"))) {
    try { chmodSync(join(root, ".githooks", name), 0o755); } catch { /* Windows */ }
  }
  console.log(green("✓ wHACKiest hooks installed") + " (core.hooksPath = .githooks)");
  console.log("  Commit as usual: the hook suggests a message you can edit before it is saved.");
  console.log("  Optional: set GROQ_API_KEY to let a model polish the wording.");
}

function uninstall() {
  try { git(["config", "--unset", "core.hooksPath"]); } catch { /* not set */ }
  console.log("wHACKiest hooks removed for this clone.");
}

function show(s) {
  console.log(`\n${bold("Suggested:")} ${green(`${s.type}: ${s.description}`)}`);
  console.log(dim(`  ${TYPES[s.type].purpose} · confidence ${pct(s.confidence)}${s.refined ? " · refined by model" : ""}`));
  for (const reason of s.evidence[s.type] || []) console.log(dim(`  why: ${reason}`));
  if (s.alternatives.length) console.log(dim(`  also possible: ${s.alternatives.map((a) => `${a.type} ${pct(a.confidence)}`).join(", ")}`));
  if (s.split) {
    console.log(dim("  mixed changes, could be split:"));
    for (const g of s.split) console.log(dim(`    ${g.type}: ${g.paths.join(", ")}`));
  }
}

async function suggestCommand() {
  const staged = readStaged();
  if (!staged.files.length) return console.log("Nothing staged. Stage files with git add first.");
  const s = await refine(suggest(staged));
  show(s);
  console.log(`\n${s.type}: ${s.description}\n\n${s.body}\n`);
}

async function commitCommand() {
  const staged = readStaged();
  if (!staged.files.length) return console.log("Nothing staged. Stage files with git add first.");
  const secrets = findSecrets(staged.files);
  if (secrets.length) {
    console.log("Staged changes look like they contain a secret:");
    for (const s of secrets) console.log(`  ${s.kind} in ${s.path}: ${s.preview}`);
    return process.exit(1);
  }
  let s = await refine(suggest(staged));
  let includeBody = true;
  const rl = createInterface({ input: process.stdin, output: process.stdout });
  try {
    for (;;) {
      show(s);
      console.log(dim(`\n  [Enter] commit  [e] edit text  [1-9] change prefix  [b] body ${includeBody ? "on" : "off"}  [q] cancel`));
      console.log(dim(`  ${TYPE_NAMES.map((t, i) => `${i + 1}:${t}`).join("  ")}`));
      const answer = (await rl.question("> ")).trim();
      if (answer === "") break;
      if (answer === "q") return console.log("Cancelled. Nothing was committed.");
      if (answer === "b") { includeBody = !includeBody; continue; }
      if (answer === "e") {
        const text = (await rl.question(`${s.type}: `)).trim();
        if (text) s = { ...s, description: text, edited: true };
        continue;
      }
      const n = Number(answer);
      if (Number.isInteger(n) && n >= 1 && n <= TYPE_NAMES.length) {
        const type = TYPE_NAMES[n - 1];
        s = { ...s, type, description: s.edited ? s.description : describe(type, s) };
        continue;
      }
      if (HEADER.test(answer)) { const [t, ...rest] = answer.split(": "); s = { ...s, type: t, description: rest.join(": "), edited: true }; break; }
      console.log("Type Enter, e, b, q or a number.");
    }
  } finally {
    rl.close();
  }
  const message = includeBody ? `${s.type}: ${s.description}\n\n${s.body}\n` : `${s.type}: ${s.description}\n`;
  const file = join(mkdtempSync(join(tmpdir(), "whack-")), "COMMIT_MSG");
  writeFileSync(file, message);
  const result = spawnSync("git", ["commit", "-F", file], { stdio: "inherit" });
  process.exit(result.status ?? 1);
}

function check(message) {
  const first = String(message || "").split("\n")[0];
  if (HEADER.test(first) || GIT_GENERATED.test(first)) { console.log(green("✓ valid wHACKiest message")); return; }
  console.log(`✗ "${first}" should look like "<prefix>: <description>" with one of: ${TYPE_NAMES.join(", ")}`);
  process.exit(1);
}

const [command, ...args] = process.argv.slice(2);
const commands = { install, uninstall, suggest: suggestCommand, commit: commitCommand, check: () => check(args.join(" ")) };
if (commands[command]) await commands[command]();
else {
  console.log("Usage: node tools/whack/cli.mjs <install|uninstall|suggest|commit|check \"message\">");
  console.log(`Prefixes: ${TYPE_NAMES.map((t) => `${t} (${TYPES[t].purpose})`).join(", ")}`);
}

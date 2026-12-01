import test from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, mkdirSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { execFileSync } from "node:child_process";
import { generate } from "../readme.mjs";

function repo(files) {
  const root = mkdtempSync(join(tmpdir(), "whack-readme-"));
  for (const [path, text] of Object.entries(files)) {
    mkdirSync(join(root, path, ".."), { recursive: true });
    writeFileSync(join(root, path), text);
  }
  const git = (...args) => execFileSync("git", args, { cwd: root, stdio: "ignore" });
  git("init", "-q", "-b", "main");
  git("-c", "user.email=t@t", "-c", "user.name=t", "add", "-A");
  git("-c", "user.email=t@t", "-c", "user.name=t", "commit", "-qm", "whack: first version");
  return root;
}

const extension = {
  "extension/manifest.json": JSON.stringify({ manifest_version: 3, name: "Fin Guide", description: "Shows where to click.", permissions: ["storage", "activeTab"], content_scripts: [{ js: ["content.js"] }], side_panel: { default_path: "panel.html" } }),
  "extension/content.js": "// Reads visible controls on the page.\nchrome.runtime.sendMessage({});\n",
};

test("a Manifest V3 project is documented as a browser extension", async () => {
  const { readme, facts } = await generate(repo(extension), { useModel: false });
  assert.equal(facts.category.primary, "browser-extension");
  assert.match(readme, /## Chrome permissions/);
  assert.match(readme, /`activeTab`/);
  assert.match(readme, /Load unpacked/);
});

test("ML libraries and datasets make an AI/ML README with models and data sections", async () => {
  const { readme, facts } = await generate(repo({
    "requirements.txt": "torch\nscikit-learn\n",
    "data/train.csv": "a,b\n1,2\n",
    "train.py": '"""Trains the model."""\nfrom sklearn.metrics import accuracy_score\n',
  }), { useModel: false });
  assert.equal(facts.category.primary, "ai-ml");
  assert.match(readme, /## Datasets/);
  assert.match(readme, /## Evaluation/);
  assert.doesNotMatch(readme, /## Chrome permissions/);
});

test("payment code makes a fintech README with transactions and security", async () => {
  const { readme, facts } = await generate(repo({
    "package.json": JSON.stringify({ name: "pay", dependencies: { stripe: "1", express: "4" } }),
    "src/pay.js": "// Payments.\nexport function chargeCard() {}\nconst auth = req.headers.Authorization;\n",
  }), { useModel: false });
  assert.equal(facts.category.primary, "fintech");
  assert.match(readme, /## Transaction workflow/);
  assert.match(readme, /## Security considerations/);
});

test("hand-written sections are kept and generation is idempotent", async () => {
  const root = repo({
    ...extension,
    "README.md": "# Fin Guide\n\nOur own intro.\n\n## Features\n\nWritten by us.\n\n## Team\n\nAsha and Ravi.\n",
  });
  const first = await generate(root, { useModel: false });
  assert.match(first.readme, /Our own intro\./);
  assert.match(first.readme, /## Features\n\nWritten by us\./);
  assert.match(first.readme, /## Team\n\nAsha and Ravi\./);
  assert.ok(first.skipped.includes("features"), "generated Features must not replace the human one");
  assert.ok(first.readme.indexOf("whack:start id=snapshot") < first.readme.indexOf("## Features"), "snapshot goes after the intro");
  writeFileSync(join(root, "README.md"), first.readme);
  const second = await generate(root, { useModel: false });
  assert.equal(second.changed, false);
});

test("documentation drift is reported", async () => {
  const root = repo({ ...extension, "README.md": "# X\n\nSee `docs/missing-guide.md` and set `OLD_SETTING`.\n" });
  const { readme } = await generate(root, { useModel: false });
  assert.match(readme, /docs\/missing-guide\.md` is mentioned but does not exist/);
  assert.match(readme, /`OLD_SETTING` is documented but no longer appears in the code/);
});

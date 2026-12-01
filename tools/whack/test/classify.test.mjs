import test from "node:test";
import assert from "node:assert/strict";
import { analyze, describe, humanize, suggest } from "../classify.mjs";
import { findSecrets } from "../secrets.mjs";
import { HEADER, parseHeader } from "../conventions.mjs";

const file = (path, { status = "M", plus = [], minus = [], contexts = [] } = {}) =>
  ({ path, from: null, status, added: plus.length, removed: minus.length, binary: false, plus, minus, contexts });

const typeOf = (files, branch = "") => analyze({ files, branch }).type;

test("documentation changes are scribble", () => {
  assert.equal(typeOf([file("README.md", { plus: ["## Setup", "Run npm install"] })]), "scribble");
  assert.equal(typeOf([file("docs/api.md", { status: "A", plus: ["# API"] })]), "scribble");
});

test("comment-only code changes are scribble", () => {
  assert.equal(typeOf([file("src/router.js", { plus: ["// Routes requests by path."] })]), "scribble");
});

test("test files are checkpoint", () => {
  assert.equal(typeOf([file("src/router.test.js", { status: "A", plus: ['test("routes", () => {', "  expect(route('/')).toBe(1);", "});"] })]), "checkpoint");
});

test("styles are polish", () => {
  assert.equal(typeOf([file("src/panel.css", { plus: ["  padding: 8px;", "  border-radius: 6px;"] })]), "polish");
});

test("new modules with functions are whack", () => {
  const s = suggest({ files: [file("src/login.js", { status: "A", plus: ["export function googleLogin(user) {", "  return redirect(user);", "}"] })] });
  assert.equal(s.type, "whack");
  assert.equal(s.description, "add google login");
});

test("new routes name the endpoint", () => {
  const s = suggest({ files: [file("server/app.js", { plus: ['app.post("/voice", handler);', "export function handler(req) {}", "const x = 1;"] })] });
  assert.equal(s.type, "whack");
  assert.equal(s.description, "add /voice endpoint");
});

test("defensive fixes are unbreak and name the function", () => {
  const s = suggest({ files: [file("src/api.js", { plus: ["  if (!res?.ok) throw new Error('request failed: timeout');"], minus: ["  if (!res.ok) throw new Error('failed');"], contexts: ["fetchRoute"] })] });
  assert.equal(s.type, "unbreak");
  assert.equal(s.description, "fix timeout in fetch route");
});

test("model code is brainwave and names the provider", () => {
  const s = suggest({ files: [file("backend/planner.mjs", { plus: ['const API = "https://api.groq.com/openai/v1/chat/completions";', "const prompt = buildPrompt(controls);"] })] });
  assert.equal(s.type, "brainwave");
  assert.match(s.description, /groq/);
});

test("caching is tune", () => {
  assert.equal(typeOf([file("src/routes.js", { plus: ["const cache = new Map();", "if (cache.has(key)) return cache.get(key);", "await Promise.all(jobs);"], minus: ["await one(); await two();"] })]), "tune");
});

test("pure renames are blueprint", () => {
  assert.equal(typeOf([{ ...file("fixtures/demo-store.html", { status: "R" }), from: "fixtures/store.html" }]), "blueprint");
});

test("infrastructure config is blueprint", () => {
  assert.equal(typeOf([file("backend/aws/template.yaml", { plus: ["      Timeout: 29"], minus: ["      Timeout: 22"] })]), "blueprint");
});

test("prototype folders are experiment", () => {
  assert.equal(typeOf([file("experiments/voice-wake-word.js", { status: "A", plus: ["// prototype wake word", "export function listen() {}"] })]), "experiment");
});

test("branch names break ties", () => {
  assert.equal(typeOf([file("src/a.js", { plus: ["x = 2"], minus: ["x = 1"] })], "fix/login-loop"), "unbreak");
});

test("mixed changes report alternatives and a split plan", () => {
  const a = analyze({
    files: [
      file("src/limits.js", { status: "A", plus: ["export function rateLimit(ip) {", "  return true;", "}"] }),
      file("README.md", { plus: ["Rate limits apply to /next."] }),
      file("src/panel.css", { plus: ["  color: red;"] }),
    ],
  });
  assert.ok(a.alternatives.length >= 1);
  assert.ok(a.split && a.split.length >= 2);
  assert.equal(a.split[0].type, a.type);
});

test("messages stay within one line and the header format", () => {
  const s = suggest({ files: [file("src/a-very-long-module-name-for-testing-limits.js", { status: "A", plus: ["export function aVeryLongFunctionNameThatKeepsGoingAndGoingForeverAndEver() {}"] })] });
  const header = `${s.type}: ${s.description}`;
  assert.ok(header.length <= 72, header);
  assert.match(header, HEADER);
  assert.deepEqual(parseHeader(header).type, s.type);
});

test("humanize splits identifiers", () => {
  assert.equal(humanize("planGuidance"), "plan guidance");
  assert.equal(humanize("page-reader.js"), "page reader");
  assert.equal(humanize("HTTPServer"), "http server");
});

test("staged secrets are detected and redacted", () => {
  const fakeKey = ["gsk", "abcdefghijklmnopqrstuvwxyz0123456789"].join("_"); // built at runtime so this file never looks like a leak
  const hits = findSecrets([file("config.js", { plus: [`const k = "${fakeKey}";`] })]);
  assert.equal(hits.length, 1);
  assert.equal(hits[0].kind, "Groq API key");
  assert.ok(!hits[0].preview.includes("abcdefghijklmnop"));
});

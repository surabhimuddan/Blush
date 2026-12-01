// Blocks commits that would publish API keys or private keys.

const PATTERNS = [
  ["Groq API key", /gsk_[A-Za-z0-9]{20,}/],
  ["OpenAI-style API key", /\bsk-(?:proj-)?[A-Za-z0-9_-]{20,}/],
  ["AWS access key", /\b(AKIA|ASIA)[0-9A-Z]{16}\b/],
  ["GitHub token", /\b(ghp|gho|ghu|ghs|ghr)_[A-Za-z0-9]{36,}\b|github_pat_[A-Za-z0-9_]{40,}/],
  ["Google API key", /\bAIza[0-9A-Za-z_-]{35}\b/],
  ["Slack token", /\bxox[abprs]-[A-Za-z0-9-]{10,}/],
  ["Stripe secret key", /\b(sk|rk)_live_[A-Za-z0-9]{20,}/],
  ["Private key", /-----BEGIN (?:RSA |EC |OPENSSH |DSA |PGP )?PRIVATE KEY-----/],
  ["ElevenLabs API key", /\bsk_[a-f0-9]{48}\b/],
];

export function findSecrets(files) {
  const hits = [];
  for (const file of files) {
    file.plus.forEach((line, i) => {
      for (const [kind, re] of PATTERNS) {
        if (re.test(line)) hits.push({ path: file.path, kind, line: i + 1, preview: redact(line) });
      }
    });
  }
  return hits;
}

export function redact(text) {
  let out = String(text);
  for (const [, re] of PATTERNS) out = out.replace(new RegExp(re.source, "g"), (m) => `${m.slice(0, 4)}…[redacted]`);
  return out.trim().slice(0, 120);
}

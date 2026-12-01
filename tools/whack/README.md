# wHACKiest toolkit

Two tools that keep a repository honest: commit messages that say what changed, and a README that says what the project is. Both run on plain Node.js 18+ with no dependencies, and both work offline. A Groq key (`GROQ_API_KEY`) is optional and only polishes wording.

## 1. Commit classification (Git hooks)

```sh
node tools/whack/cli.mjs install     # once per clone: git config core.hooksPath .githooks
git add -A
git commit                            # the editor opens with a suggested message
```

| Hook | What it does |
|---|---|
| `pre-commit` | Reads the staged diff, classifies it, prints the reasoning, and **blocks commits that contain API keys or private keys** (Groq, OpenAI, AWS, GitHub, Google, Stripe, Slack, ElevenLabs, PEM). |
| `prepare-commit-msg` | Writes `<prefix>: <description>` plus a file summary into the editor, with the confidence, the evidence and any alternative prefixes as comments. Edit, keep or delete it. With `git commit -m` (or the VS Code message box) it keeps your words and adds the prefix, converting habits like `feat:` → `whack:` and `docs:` → `scribble:`. |
| `commit-msg` | Rejects messages that don't follow the convention, with the list of prefixes and an example. |

`node tools/whack/cli.mjs commit` does the same interactively: Enter to accept, `e` to edit, `1`–`9` to switch prefix, `b` to toggle the body, `q` to cancel.

**How it decides.** Each staged file is scored on three kinds of evidence: its path (docs, tests, styles, infrastructure, prototypes, AI code), what the added lines contain (model calls, defensive checks, caching, assertions, UI properties, refactor wording) and the shape of the change (new files, new functions and routes, pure renames, small edits to existing lines, balanced rewrites). Scores are weighted by the size of each file's change, and the branch name breaks ties. The description names the real subject: a new route (`whack: add /voice endpoint`), a new function (`whack: add google login`), the provider in model code (`brainwave: wire groq into planner`), or the function or constant a fix touched (`unbreak: fix timeout ms in background`). Git's hunk headers supply the enclosing function.

**Ambiguous or mixed changes.** When the top two categories are close, the editor shows both with their confidence. When files clearly belong to different categories, the hook prints which files go in which commit so the change can be split.

Skip once with `WHACK_SKIP=1` or `git commit --no-verify`. Allow a flagged string with `WHACK_ALLOW_SECRETS=1`.

## 2. Personalized README (GitHub Action)

`.github/workflows/whack-readme.yml` runs on every push to `main`. It runs `node tools/whack/readme.mjs --write`, then commits the README if anything changed.

1. **Understands the project.** It reads the problem statement (`docs/PROBLEM_STATEMENT.md`, set in `.whackiest.json`) and the repository: manifests, package files, SAM/Wrangler/Docker config, source code, routes, environment variables, model and provider calls, tests and header comments. Every fact keeps the file it came from.
2. **Picks the project type.** Browser extension, AI/ML, fintech, web app, developer tool or mobile, plus secondary traits, with the reasons shown in the README.
3. **Builds sections for that type.**
   - **AI/ML:** models, datasets and evaluation metrics found in the code.
   - **Fintech:** transaction workflow and security considerations.
   - **Developer tool:** installation, commands and integrations.
   - **Browser extension:** a table explaining each Chrome permission.
   - **Every project:** a Mermaid architecture diagram drawn from the detected components, plus API, configuration, tech stack, code map and tests.
4. **Keeps people's writing.** Generated sections sit between `<!-- whack:start id=… -->` markers and are the only parts it rewrites. A hand-written section with the same heading always wins. Delete a section's markers to take it over.
5. **Checks the docs against the code.** The "Documentation check" lists files, settings and endpoints that the hand-written text mentions but the code no longer has, or that the code has but the text never mentions.
6. **Connects to the commit history.** "Recent changes" groups commits by wHACKiest prefix and reports how many follow the convention.

The output is deterministic, so a push that doesn't change the facts doesn't create a README commit. The optional model pitch is cached against a hash of the facts.

```sh
node tools/whack/readme.mjs            # preview
node tools/whack/readme.mjs --write    # update README.md
node tools/whack/readme.mjs --check    # fail if out of date (CI)
node tools/whack/readme.mjs --facts    # show what was detected
```

**Use it in another repository:** copy `tools/whack` and `.githooks`, or call the composite action:

```yaml
- uses: actions/checkout@v4
  with: { fetch-depth: 200 }
- uses: surabhimuddan/Blush/tools/whack@main
  with:
    groq-api-key: ${{ secrets.GROQ_API_KEY }}
```

## Tests

```sh
node --test tools/whack/test/*.test.mjs
```

The tests cover every prefix, mixed changes, message length and secret detection. They also check README generation for extension, AI/ML and fintech projects, that hand-written sections are kept, that generation is idempotent, and that drift is reported.

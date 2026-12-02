# 🐟 KoiPilot — Guided by Blush ,Your Co-Browsing Koi
**Shared 21 · wHACKiest 2026 · Track 2 — Beyond the Browser**
Prarthana had the instructions open during a Google Cloud Arcade lab and still couldn’t find the button she needed. Blush is our idea for that moment. Tell her what you want to do, and a tiny pink pixel fish swims over to the next control. You make the click. Blush checks what happened and remembers the steps once the task succeeds.
**Project stage:** Working prototype. The Chrome extension runs on live sites, the AWS backend (API Gateway, Lambda, DynamoDB) is deployed, and verified routes replay with zero planning calls.

<!-- whack:start id=snapshot -->
## At a glance

> Blush the pixel fish shows you where to click, checks it worked, and remembers it.

| | |
|---|---|
| Project type | Browser extension |
| Why that type | extension/manifest.json is a Manifest V3 extension; problem statement wording |
| Built for | wHACKiest 2026 · CodeRIT, MSRIT · Track 2 — Beyond the Browser · Team Shared 21 |
| Stack | AWS SDK for JavaScript v3, Chrome extension (Manifest V3), AWS SAM, Amazon API Gateway, AWS Lambda (nodejs22.x), Amazon DynamoDB, AWS Systems Manager Parameter Store, Groq (LLM inference) |
| AI | Groq (LLM inference), ElevenLabs (text-to-speech), `openai/gpt-oss-20b`, `eleven_flash_v2_5` |
| Interfaces | Chrome side panel + on-page guide · 6 HTTP endpoints |
| Codebase | JavaScript (24), HTML (5), CSS (3) · 1 test file |

<!-- whack:facts=1e5d299bce31 -->
<!-- whack:end id=snapshot -->

## What makes a route worth remembering?
Imagine asking Blush to help create a GitHub repository. You enter a name, click **Create**, and GitHub says the name is taken. Blush should stay beside the name field. The completed-run counter should still read **0**.
Once the new repository page shows the owner and name you chose, Blush can count the run and save the route. The next person can follow those steps in a fresh browser profile and pick their own name. A successful replay should take **zero new planning calls**.
## What we’re building
| Feature | What you’ll see |
|---|---|
| Type or speak a goal | Open Blush and type a request or tap the mic. Typing stays available if the microphone is blocked. |
| Follow the fish | Blush circles a live control and explains the step in a speech bubble. You keep the mouse and keyboard. |
| Check the result | An error keeps the current step open. Each supported task has a specific result the extension can check on screen. |
| Reuse a verified route | Blush looks for a route that matches the website, task, and starting screen. A badge shows how many runs reached the finish line. |
| Hear a hint | An optional spoken hint gives a landmark such as “Under Account, choose Returns.” You can mute it or ask to hear it again. |
The page reader is designed for use across websites. For the prototype, we’ll test two finish lines: **creating a GitHub repository** and **finding a public store’s return policy**. For the store task, the policy section itself must be visible. Following pasted tutorials and repairing a route after a site changes are stretch goals.
## How it works
1. The Chrome extension reads relevant visible buttons, links, and labelled fields. It gives each one a temporary ID for the current screen.
2. Through API Gateway, Lambda asks DynamoDB for a matching verified route. When it needs a new step, it asks a language model (served through Groq, swappable for Amazon Bedrock) to choose among the visible controls.
3. The extension checks the returned ID, moves the fish, and displays the hint. With sound enabled, ElevenLabs reads the hint aloud.
4. The user acts. The extension checks the expected result locally. After the finish line is reached, Lambda records that run once, even if the browser retries the request.
## Run it

You’ll need **desktop Chrome**. The backend is already deployed on AWS.

1. Open `chrome://extensions`, turn on **Developer mode**, choose **Load unpacked**, and select the `extension` folder.
2. Open the extension’s **service worker** console once and save the demo token: `await chrome.storage.local.set({ demoToken: "…" })`. The token is the value of the SSM parameter `/blush/demo-token`.
3. Open any site, for example github.com, refresh the tab, open the KoiPilot side panel, type a goal such as **create a new repo** or **open accessibility settings**, and press **Start**.
4. Follow Blush. She circles each control and you make every click. When the finish line is verified, the route is saved, and the next run replays it with **0 planning calls**.

**Offline demo shop:** run `node backend/mock.mjs`, open <http://127.0.0.1:8787/shop>, and ask Blush to find the return policy.

After changing extension code, reload it on `chrome://extensions` and refresh the tab.

## Repository layout

| Path | Purpose |
|---|---|
| `extension/manifest.json`, `background.js`, `config.js` | Chrome permissions, per-tab run state, the only code that calls the backend |
| `extension/page-reader.js`, `content.js`, `verifiers.js` | Read visible controls (role, label, link target, hints), run guide steps, verify outcomes locally |
| `extension/overlay.js`, `overlay.css`, `assets/` | Draw Blush, the ring and the speech bubble |
| `extension/panel.html`, `panel.js`, `panel.css` | Side panel: goal entry, Ask, Repeat, Stop, Listen |
| `backend/aws/` | Lambda router (`app.mjs`), step planner (`planner.mjs`), model calls through Groq (`bedrock.mjs`), DynamoDB route memory (`routes.mjs`), ElevenLabs voice (`voice.mjs`), SAM template |
| `backend/mock.mjs`, `fixtures/store.html` | Offline demo shop and mock API |
| `tools/whack/`, `.githooks/`, `.github/workflows/` | wHACKiest Brownie Challenge: commit classifier hooks and the README Action |
| `docs/PROBLEM_STATEMENT.md` | The problem we are solving |

## Cloud API

| Method and route | Purpose |
|---|---|
| `GET /health` | Confirm the deployed backend is reachable |
| `POST /path` | Look up a verified route for the current site, task, and starting screen |
| `POST /next` | Return a visible control ID, a hint, and an expected check for a new step |
| `POST /complete` | Record a verified run using its unique run ID |
| `POST /ask` | Answer a short question about the current site |
| `POST /voice` | Return audio for an approved guide hint |

Every POST needs `Authorization: Bearer <demo token>`. Lambda reads `ROUTES_TABLE`, `AI_MODEL_ID` (Groq model, default `openai/gpt-oss-120b`), `AI_KEY_PARAMETER`, `BEDROCK_CALL_LIMIT` (cap on model calls), `DEMO_TOKEN_PARAMETER_NAME`, `ELEVENLABS_KEY_PARAMETER`, `ELEVENLABS_VOICE_ID` and `ELEVENLABS_CALL_LIMIT`. Keys live in AWS Systems Manager Parameter Store, never in Git or the extension.

## Privacy and user control
The shared route stores which control to use, what to check, and the order of the steps. Website form values stay out of shared routes and planner requests. The extension compares the requested GitHub owner and name locally. Goals and relevant control labels can go to the planner. Chrome may use an online service for speech recognition, and ElevenLabs receives the hint text when spoken guidance is enabled. The user makes every click and chooses every form value.
## Team
| Member | Build responsibilities |
|---|---|
| **Prarthana S.** | Chrome extension, page reader, fish animation, microphone input, and local finish-line checks |
| **Surabhi** | AWS API, step planning, DynamoDB route memory, and ElevenLabs output |
Our first shared test is small: Prarthana sends the controls from a page, Surabhi returns one ID and a hint, and Blush swims to that control. Then we test a failed attempt, a verified success, and replay in a second browser before adding voice and stretch features.

<!-- whack:start id=problem -->
## The problem

People get stuck on websites even with instructions open. Tutorials describe a button
somewhere on a screen that has changed, chat assistants answer in text the user must map
back to the page, and automation agents click for the user, which breaks trust and fails on
anything that needs the user's own choices. Every new user also pays for the same guesswork:
the same "where is the setting?" question is planned from scratch again and again.

*From the team's problem statement: [`docs/PROBLEM_STATEMENT.md`](docs/PROBLEM_STATEMENT.md) — “Guided help that lives on the real page”.*
<!-- whack:end id=problem -->

<!-- whack:start id=architecture -->
## Architecture

```mermaid
flowchart LR
  user([User])
  ext["Chrome extension<br/>side panel · on-page guide · service worker"]
  user --> ext
  api["Amazon API Gateway"]
  fn["AWS Lambda"]
  api --> fn
  ext -->|HTTPS| api
  db[("Amazon DynamoDB<br/>route memory")]
  fn --> db
  ssm[("SSM Parameter Store<br/>secrets")]
  fn --> ssm
  ai0{{"Groq (LLM inference)"}}
  fn --> ai0
  ai1{{"ElevenLabs (text-to-speech)"}}
  fn --> ai1
```

1. **On the page:** [`page-reader.js`](extension/page-reader.js): Reads the page's visible controls as semantic data. (4 content scripts)
2. **Side panel:** the user types a goal in [`extension/panel.html`](extension/panel.html).
3. **Backend:** API Gateway → Lambda in [`backend/aws`](backend/aws), serving `/ask`, `/complete`, `/health`, `/next`, `/path`, `/voice`.
4. **AI:** Groq (LLM inference) and ElevenLabs (text-to-speech), called from the backend so keys never ship in the client.
5. **Memory:** results are stored in DynamoDB so later runs can reuse them.
<!-- whack:end id=architecture -->

<!-- whack:start id=permissions -->
## Chrome permissions

| Permission | Why it is needed |
|---|---|
| `sidePanel` | Shows the side panel where you type a goal |
| `storage` | Keeps run state and settings in the browser |
| `activeTab` | Works only on the tab you start a task in |
| `scripting` | Adds the on-page guide to the current tab |
| `https://vkie9ekrr3.execute-api.ap-southeast-2.amazonaws.com/*` | Calls only this backend host (vkie9ekrr3.execute-api.ap-southeast-2.amazonaws.com) |
| `<all_urls>` | Calls only this backend host (<all_urls>) |
| content scripts | `page-reader.js`, `verifiers.js`, `overlay.js`, `content.js` read visible controls on pages you open |

Declared in [`extension/manifest.json`](extension/manifest.json).
<!-- whack:end id=permissions -->

<!-- whack:start id=setup -->
## Setup and deployment

**Chrome extension**

1. Open `chrome://extensions` and turn on **Developer mode**.
2. Choose **Load unpacked** and select the `extension` folder.
3. Pin the extension and open its side panel on any normal web page.

After changing extension code, reload it on `chrome://extensions` and refresh the tab.

**AWS backend ([`backend/aws/template.yaml`](backend/aws/template.yaml))**

```sh
cd backend/aws
sam build
sam deploy --guided
```

Deploy parameters: `DemoTokenParameterName`, `BedrockCallLimit`, `BedrockModelId`, `AiModelId`, `AiKeyParameter`, `ElevenLabsKeyParameter`, `ElevenLabsVoiceId`, `ElevenLabsCallLimit`, `BedrockInvokeArns`. Secrets are referenced by SSM parameter name, never pasted into the template.

**Local development**

```sh
cd backend && node mock.mjs
```
<!-- whack:end id=setup -->

<!-- whack:start id=ai -->
## AI models and data flow

| Provider | Called from |
|---|---|
| Groq (LLM inference) | [`backend/aws/bedrock.mjs`](backend/aws/bedrock.mjs) |
| ElevenLabs (text-to-speech) | [`backend/aws/voice.mjs`](backend/aws/voice.mjs) |

Models referenced in code: `openai/gpt-oss-20b` ([`backend/aws/planner.mjs`](backend/aws/planner.mjs)), `eleven_flash_v2_5` ([`backend/aws/voice.mjs`](backend/aws/voice.mjs)).

Configured through `AI_KEY_PARAMETER`, `AI_MODEL_ID`, `BEDROCK_MODEL_ID`, `ELEVENLABS_KEY_PARAMETER`, `ELEVENLABS_VOICE_ID`, `VISION_MODEL_ID`, so the provider or model can change without code edits.

**What is sent:** Form values never leave the browser; only control roles and labels are sent.
<!-- whack:end id=ai -->

<!-- whack:start id=configuration -->
## Configuration

| Variable | Purpose | Read in |
|---|---|---|
| `AI_KEY_PARAMETER` | Name of an SSM SecureString (the secret itself stays in AWS) | [`backend/aws/template.yaml`](backend/aws/template.yaml) |
| `AI_MODEL_ID` | Model identifier | [`backend/aws/template.yaml`](backend/aws/template.yaml) |
| `BEDROCK_CALL_LIMIT` | Usage cap that protects free-tier credits | [`backend/aws/template.yaml`](backend/aws/template.yaml) |
| `BEDROCK_MODEL_ID` | Model identifier | [`backend/aws/template.yaml`](backend/aws/template.yaml) |
| `DEMO_TOKEN_PARAMETER_NAME` | Name of an SSM SecureString (the secret itself stays in AWS) | [`backend/aws/template.yaml`](backend/aws/template.yaml) |
| `ELEVENLABS_CALL_LIMIT` | Usage cap that protects free-tier credits | [`backend/aws/template.yaml`](backend/aws/template.yaml) |
| `ELEVENLABS_KEY_PARAMETER` | Name of an SSM SecureString (the secret itself stays in AWS) | [`backend/aws/template.yaml`](backend/aws/template.yaml) |
| `ELEVENLABS_VOICE_ID` | Voice selection | [`backend/aws/template.yaml`](backend/aws/template.yaml) |
| `ROUTES_TABLE` | Database table name | [`backend/aws/template.yaml`](backend/aws/template.yaml) |
| `VISION_MODEL_ID` | Model identifier | [`backend/aws/bedrock.mjs`](backend/aws/bedrock.mjs) |
<!-- whack:end id=configuration -->

<!-- whack:start id=tech -->
## Tech stack

| Technology | Role | Evidence |
|---|---|---|
| AWS SDK for JavaScript v3 | Cloud | [`backend/aws/package.json`](backend/aws/package.json) |
| Chrome extension (Manifest V3) | Client | [`extension/manifest.json`](extension/manifest.json) |
| AWS SAM | Cloud | [`backend/aws/template.yaml`](backend/aws/template.yaml) |
| Amazon API Gateway | Cloud | [`backend/aws/template.yaml`](backend/aws/template.yaml) |
| AWS Lambda (nodejs22.x) | Cloud | [`backend/aws/template.yaml`](backend/aws/template.yaml) |
| Amazon DynamoDB | Data | [`backend/aws/template.yaml`](backend/aws/template.yaml) |
| AWS Systems Manager Parameter Store | Cloud | [`backend/aws/app.mjs`](backend/aws/app.mjs) |
| Groq (LLM inference) | AI | [`backend/aws/bedrock.mjs`](backend/aws/bedrock.mjs) |
| ElevenLabs (text-to-speech) | AI | [`backend/aws/voice.mjs`](backend/aws/voice.mjs) |
| Chrome Extension APIs | Client | [`extension/background-core.js`](extension/background-core.js) |
| HTML Canvas | Client | [`extension/background-core.js`](extension/background-core.js) |
| Web Speech API | Client | [`extension/panel.js`](extension/panel.js) |
<!-- whack:end id=tech -->

<!-- whack:start id=tests -->
## Tests

- [`backend/aws/voice.test.mjs`](backend/aws/voice.test.mjs)

Run them with:

```sh
cd backend/aws && node --test
```
<!-- whack:end id=tests -->

<!-- whack:start id=workflow -->
## Commit convention

Commits follow the wHACKiest convention, `<prefix>: <description>`. The hooks in `.githooks/` read the staged diff, pick the prefix, write a message you can edit before it is saved, and block commits that contain API keys.

| Prefix | Use it for |
|---|---|
| `whack` | New features |
| `unbreak` | Bug fixes |
| `polish` | UI/UX improvements |
| `brainwave` | AI/ML implementations |
| `experiment` | Experiments and prototypes |
| `blueprint` | Architecture and refactoring |
| `scribble` | Documentation |
| `tune` | Performance improvements |
| `checkpoint` | Testing and validation |

This README is kept current by the **wHACKiest README** GitHub Action: on every push to `main` it rescans the code and the problem statement, rewrites only the sections marked `whack`, and leaves hand-written sections alone.

Turn the hooks on once per clone:

```sh
node tools/whack/cli.mjs install
```

Then commit as usual, or run `node tools/whack/cli.mjs commit` to review the suggestion interactively.
<!-- whack:end id=workflow -->

<!-- whack:start id=changelog -->
## Recent changes

**whack** · New features
- merge pond UI with vision planner, journeys and goal queue (`b565acc`, 2026-12-02)
- add commit classifier hooks and personalized readme action (`2a560f6`, 2026-12-01)

**polish** · UI/UX improvements
- pixel-style Pond Pulse panel and type (`19dd4a1`, 2026-12-02)
- add demo token settings to the panel (`cccc292`, 2026-12-02)

**brainwave** · AI/ML implementations
- clean repo with final extension, backend and brownie toolkit (`be91c39`, 2026-12-01)

*5 of the last 27 commits (19%) follow the convention.*
<!-- whack:end id=changelog -->

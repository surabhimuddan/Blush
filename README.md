# 🐟 KoiPilot — Guided by Blush ,Your Co-Browsing Koi
**Shared 21 · wHACKiest 2026 · Track 2 — Beyond the Browser**
Prarthana had the instructions open during a Google Cloud Arcade lab and still couldn’t find the button she needed. Blush is our idea for that moment. Tell her what you want to do, and a tiny pink pixel fish swims over to the next control. You make the click. Blush checks what happened and remembers the steps once the task succeeds.
**Project stage:** Working and deployed. The Chrome extension guides on live sites, the AWS backend (API Gateway, Lambda, DynamoDB) is live, verified routes replay with zero planning calls, and Pond Pulse monitors every request in real time.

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

## What KoiPilot does

| Feature | What you see |
|---|---|
| **Type, speak or chain goals** | Type a goal in the floating pond or the side panel, or press 🎤 and say it. Several goals in one line (“open my profile, then open notifications”) run one after another. |
| **Follow the fish** | Blush swims to the exact control, circles it and explains the step in a speech bubble. You make every click. |
| **Automatic next step** | After the right click, the extension checks the result on the page and moves on by itself. A wrong click or an error keeps the step open. |
| **Knows, doesn’t guess** | The planner sees the page title, path, headings, open dialogs, link targets and an optional marked screenshot. It says “You’re already there” when the goal is on screen and never picks footer or legal links. |
| **Across tabs and sites** | If the next part is on another website, Blush swims up toward Chrome’s tab bar and asks you to open it with **+**. She waits in the new tab and carries on there. |
| **Verified routes, zero AI on replay** | A finished task is saved as a verified route in DynamoDB. The next run of the same goal replays it with **0 planning calls**. |
| **Blush’s voice** | 🔊 Listen (side panel) or voice mode (🎤 in the pond) reads each step aloud with ElevenLabs, falling back to the browser voice. |
| **Pond Pulse** | A live observability dashboard for judges: requests per minute, errors, latency, active devices, a smooth activity heatmap, ripples for every request. |

## Tech stack, layer by layer

| Layer | Technology | What it does in KoiPilot |
|---|---|---|
| Client | **Chrome extension, Manifest V3** (JavaScript, HTML, CSS) | Floating pond UI, side panel, on-page guide, service worker |
| Client | Chrome APIs: `sidePanel`, `storage`, `scripting`, `tabs`, `captureVisibleTab` | Per-tab run state, injecting the guide, following tabs, marked screenshots |
| Client | **HTML Canvas** + pixel sprite sheet | Blush’s swim animation, the pond artwork, screenshot markers |
| Client | **Web Speech API** | Speech-to-text for 🎤 goals, fallback text-to-speech |
| Client | **Web Audio API** | Plays ElevenLabs audio inside any page without being blocked by the site |
| API | **Amazon API Gateway** (HTTP API) | Public HTTPS entry for `/path`, `/next`, `/complete`, `/ask`, `/voice`, `/health` |
| Compute | **AWS Lambda** (Node.js 22, ES modules) | Router, step planner, route memory, voice, metrics |
| Compute | **Lambda Function URL** | Serves the read-only Pond Pulse dashboard and `/metrics` |
| Data | **Amazon DynamoDB** (single table) | Verified routes, run counters, daily usage budgets, per-minute Pond Pulse events |
| Secrets | **AWS Systems Manager Parameter Store** (SecureString) | Demo token, Groq key, ElevenLabs key. Nothing secret is in Git or the extension |
| Infra | **AWS SAM** (`template.yaml`) | Infrastructure as code for the API, function, table and role |
| AI | **Groq** · `openai/gpt-oss-120b` | Main step planner (reasoning model, JSON output) |
| AI | **Groq** · `openai/gpt-oss-20b`, `meta-llama/llama-4-scout-17b-16e-instruct` | Fallbacks when the main model is busy; Scout reads the marked screenshot |
| AI | **ElevenLabs** · `eleven_flash_v2_5` | Blush’s spoken hints |
| Tooling | Node.js scripts, Git hooks, **GitHub Actions** | wHACKiest commit classifier and this auto-updating README |

## How it works

### 1. Reading the page
`page-reader.js` scans the visible buttons, links, fields and menus. Each control gets a temporary id plus its role, label, nearby heading, page region, same-site link target and a hint such as “opens menu” or “current page”. It also reports the page title, path, headings and any open dialog. Typed field values are never read.

### 2. Looking for a verified route
The service worker (`background-core.js`) asks `POST /path` for a route that matches the site, the task and the starting screen. If one exists, Blush replays it step by step and checks each step locally, with no AI call at all.

### 3. Planning a new step
With no saved route, `POST /next` sends the goal, the page facts, what changed since the last click, the plan so far and the list of controls. If “Let Blush see the screen” is on, it also sends a screenshot where every control has a numbered box and password fields are painted over. `planner.mjs` then:
1. uses a scripted path for well-known tasks (creating a GitHub repository);
2. asks the main model to check whether the goal is **already done**, or to pick **one** control, write the hint, choose a check and keep a short plan;
3. moves to the next model if one is busy, then to keyword and profile-menu fallbacks, so a busy AI never stops Blush;
4. rejects footer, privacy and cookie links unless the goal names them;
5. returns `openSite` when the next part lives on another website.

### 4. Guiding and verifying
`overlay.js` swims Blush to the control, `content.js` watches the page, and `verifiers.js` checks the expected result (menu opened, page changed, text visible, field filled, repository created). A passed check moves to the next step automatically. A failed check keeps the step and explains what happened.

### 5. Saving and reusing
When the finish line is verified, `POST /complete` stores the route once (retries use the same run id). The next person’s run gets it from `POST /path` and replays it with **0 planning calls**. If the page has changed, Blush repairs the route with a new planning step.

### 6. Goals, tabs and voice
- **Goal queue:** one line with several goals is split by commas, “then” or numbers. Each goal starts where the last one finished.
- **Journeys:** a task follows tabs it opened, and Blush asks before moving to an unrelated tab. When another site is needed, she swims up to the tab bar and waits for the new tab.
- **Voice:** `/voice` turns a hint into ElevenLabs audio. Daily budgets in DynamoDB protect the free-tier credits.

### 7. Pond Pulse monitoring
Every real request to the app endpoints is timed on the server and logged once in DynamoDB with a request id, an action id, the endpoint, the status, the duration and a hashed device id. Steps replayed inside the extension are logged as local events. `GET /metrics` computes everything from those records. The dashboard polls every 3 seconds and never counts its own traffic.

## Workflow architecture

### System

```mermaid
flowchart LR
  user([You]) --> pond["Floating pond<br/>pond.js · 🎤 · Guide me"]
  user --> panel["Side panel<br/>goal queue · Listen · Stop"]
  pond --> sw
  panel --> sw
  subgraph Chrome extension
    sw["Service worker<br/>background-core.js<br/>run state · queue · journeys"]
    page["Page scripts<br/>page-reader · content · verifiers · overlay"]
    sw <--> page
  end
  sw -->|"HTTPS + demo token"| api["API Gateway"]
  api --> fn["Lambda<br/>index.mjs → app.mjs"]
  fn --> planner["planner.mjs"]
  planner --> groq{{"Groq<br/>gpt-oss-120b · 20b · Llama 4 Scout"}}
  fn --> voice["voice.mjs"] --> eleven{{"ElevenLabs"}}
  fn --> db[("DynamoDB<br/>routes · budgets · pulse events")]
  fn --> ssm[("SSM Parameter Store<br/>keys and token")]
  judge([Judge]) --> url["Lambda Function URL"] --> dash["Pond Pulse<br/>/dashboard · /metrics"]
  dash --> db
```

### One guided task

```mermaid
sequenceDiagram
  participant U as You
  participant E as Extension
  participant L as Lambda
  participant D as DynamoDB
  participant G as Groq
  U->>E: "open accessibility settings"
  E->>E: read visible controls and page facts
  E->>L: POST /path
  L->>D: look up verified route
  alt route found
    D-->>L: saved steps
    L-->>E: route
    loop each saved step
      E->>U: Blush points
      U->>E: click
      E->>E: check result locally (no AI)
    end
  else no route yet
    loop until the goal is reached
      E->>L: POST /next (controls, page facts, plan)
      L->>G: choose one control
      G-->>L: control, hint, check
      L-->>E: step
      E->>U: Blush points
      U->>E: click
      E->>E: check result, move on
    end
    E->>L: POST /complete
    L->>D: save verified route
  end
```

### Pond Pulse data flow

```mermaid
flowchart LR
  ext["Extension request<br/>X-Blush-Action · X-Blush-Device"] --> fn["Lambda<br/>times the request"]
  fn --> ev[("DynamoDB<br/>PULSE#minute events")]
  rep["Replayed step<br/>(no backend call)"] -->|/telemetry| ev
  ev --> m["GET /metrics<br/>req/min · errors · P95 · devices · heatmap"]
  m --> d["Dashboard<br/>polls every 3 s"]
```

## Run it

You need **desktop Chrome**. The backend is already deployed on AWS.

1. Open `chrome://extensions`, turn on **Developer mode**, choose **Load unpacked** and select the `extension` folder.
2. Save the demo token once: open the KoiPilot side panel (right-click the icon → **Open side panel**) → **Settings**, paste the token and save. The value is the SSM parameter `/blush/demo-token`.
3. Open any website, for example github.com, and refresh the tab.
4. Click the KoiPilot icon for the floating pond, or use the side panel. Type a goal such as **open accessibility settings**, or several goals in one line, and press **Guide me** / **Start**.
5. Follow Blush. You make every click; she checks each one and moves on.

**Pond Pulse:** the side panel’s **Open Pond Pulse** button opens the live dashboard (route `/dashboard` on the Lambda Function URL).

**Offline demo shop:** run `node backend/mock.mjs`, open <http://127.0.0.1:8787/shop> and ask Blush to find the return policy.

After changing extension code, reload it on `chrome://extensions`. Already-open tabs reconnect by themselves on the next goal.

## Repository layout

| Path | Purpose |
|---|---|
| `extension/manifest.json`, `config.js` | Permissions and the backend address |
| `extension/background.js` | Icon click opens the floating pond |
| `extension/background-core.js` | Service worker: per-tab runs, planner calls, goal queue, journeys across tabs, voice, Pond Pulse headers |
| `extension/page-reader.js`, `content.js`, `verifiers.js` | Read visible controls and page facts, run each step, verify results locally |
| `extension/overlay.js`, `overlay.css`, `assets/` | Blush’s swim, ring, speech bubble and the swim-up for a new tab |
| `extension/pond.js`, `pond-art.js`, `pond-worker.js` | Floating pixel pond: goal box, 🎤 voice mode, questions |
| `extension/panel.html`, `panel.js`, `panel.css` | Side panel: goals, mic, Listen, Stop, plan, journey, settings, Open Pond Pulse |
| `extension/options.html`, `mic-setup.html` | Token options page and one-time microphone permission |
| `backend/aws/index.mjs`, `app.mjs` | Lambda entry, request timing, router and auth |
| `backend/aws/planner.mjs`, `bedrock.mjs`, `guidance.mjs` | Step planning and Groq model calls |
| `backend/aws/routes.mjs` | DynamoDB route memory, run counters and daily budgets |
| `backend/aws/voice.mjs` | ElevenLabs text-to-speech |
| `backend/aws/metrics.mjs`, `dashboard.html` | Pond Pulse metrics and dashboard |
| `backend/aws/template.yaml` | AWS SAM template |
| `backend/mock.mjs`, `fixtures/` | Offline demo shop and mock API |
| `tools/whack/`, `.githooks/`, `.github/workflows/` | Commit classifier hooks and the README Action |
| `docs/PROBLEM_STATEMENT.md` | The problem we are solving |

## Cloud API

| Method and route | Purpose |
|---|---|
| `GET /health` | Backend is reachable |
| `POST /path` | Find a verified route for the site, task and starting screen |
| `POST /next` | Plan one step: control id, hint, check, plan, or “already done” / “open this site” |
| `POST /complete` | Save a verified route once per run id |
| `POST /ask` | Answer a short question about the current page |
| `POST /voice` | ElevenLabs audio for a hint |
| `GET /dashboard`, `GET /metrics` | Pond Pulse page and live numbers (Function URL, read-only) |
| `POST /telemetry` | Steps replayed inside the extension (not counted as app traffic) |

App routes need `Authorization: Bearer <demo token>`. Keys live in SSM Parameter Store, never in Git or the extension.

## Privacy and user control
Blush never clicks for you and never reads what you type into fields. Shared routes store which control to use, what to check and the step order, never form values. Planner requests carry the goal, control labels and page structure; the optional screenshot paints typed fields over before it leaves the browser. Pond Pulse shows only endpoints, timings and a hashed device id: no questions, page content, URLs, credentials or raw ids.

## Team
| Member | Build responsibilities |
|---|---|
| **Prarthana S.** | Chrome extension, floating pond UI, page reader, fish animation, local result checks |
| **Surabhi** | AWS backend, step planning, DynamoDB route memory, ElevenLabs voice, Pond Pulse |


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

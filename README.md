# 🐟 KoiPilot — Guided by Blush ,Your Co-Browsing Koi
**Shared 21 · wHACKiest 2026 · Track 2 — Beyond the Browser**
Prarthana had the instructions open during a Google Cloud Arcade lab and still couldn’t find the button she needed. Blush is our idea for that moment. Tell her what you want to do, and a tiny pink pixel fish swims over to the next control. You make the click. Blush checks what happened and remembers the steps once the task succeeds.
**Project stage:** Hackathon prototype in development. We tested the starter’s local shop page and mock API response. The full Chrome-to-AWS flow, voice, and cross-profile replay are planned demo milestones. Our walkthrough video illustrates the intended experience.

<!-- whack:start id=snapshot -->
## At a glance

> Blush the pixel fish shows you where to click, checks it worked, and remembers it.

| | |
|---|---|
| Project type | Browser extension |
| Why that type | extension/manifest.json is a Manifest V3 extension; problem statement wording |
| Built for | wHACKiest 2026 · CodeRIT, MSRIT · Track 2 — Beyond the Browser · Team Shared 21 |
| Stack | AWS SDK for JavaScript v3, Chrome extension (Manifest V3), AWS SAM, Amazon API Gateway, AWS Lambda (nodejs22.x), Amazon DynamoDB, Cloudflare Workers, Cloudflare D1 |
| AI | Amazon Bedrock, ElevenLabs (text-to-speech), Groq (LLM inference), `eleven_flash_v2_5`, `openai/gpt-oss-20b` |
| Interfaces | Chrome side panel + on-page guide · 6 HTTP endpoints |
| Codebase | JavaScript (17), CSS (3), HTML (2), SQL (1) · 0 test files |

<!-- whack:facts=b8f828a6b048 -->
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
2. Through API Gateway, Lambda asks DynamoDB for a matching verified route. When it needs a new step, it asks Claude on Amazon Bedrock to choose among the visible controls.
3. The extension checks the returned ID, moves the fish, and displays the hint. With sound enabled, ElevenLabs reads the hint aloud. S3 caches repeated audio.
4. The user acts. The extension checks the expected result locally. After the finish line is reached, Lambda records that run once, even if the browser retries the request.
## Run the local starter in VS Code
You’ll need **desktop Chrome** and **Node.js LTS**. The local starter uses Node’s built-in modules and requires no cloud keys.
1. Open the project folder in VS Code. The starter uses four files: `fixtures/store.html`, `backend/mock.mjs`, `extension/manifest.json`, and `extension/background.js`. If you’re setting up an empty repository, copy those four starter blocks from section 3 of the team’s **Blush Build Guide** first.
2. Open **Terminal → New Terminal** at the repository root and run:
   ```sh
   node backend/mock.mjs
   ```
3. Leave the terminal running and open [the local demo shop](http://127.0.0.1:8787/shop) in Chrome.
4. In another tab, open `chrome://extensions`, enable **Developer mode**, choose **Load unpacked**, and select the **extension** folder.
5. Return to the shop and click the Blush toolbar icon. The **Returns** link should get a plum outline. Click it yourself to reach the policy heading.
The outline is the first milestone. It proves that the extension can read a control, ask a backend which one to highlight, and find it again on the page. After changing extension code, reload the extension and refresh the shop tab.
## Repository layout
| Path | Purpose |
|---|---|
| `extension/manifest.json`, `background.js`, `config.js` | Chrome permissions, tab sessions, and backend URL |
| `extension/content.js`, `page-reader.js`, `verifiers.js` | Read controls, run guide steps, and verify outcomes |
| `extension/overlay.js`, `overlay.css`, `assets/blush.png` | Draw the fish, ring, and speech bubble |
| `extension/panel.html`, `panel.js`, `voice-input.js`, `mic-setup.html`, `mic-setup.js` | Goal entry, mic setup, repeat, mute, and stop |
| `backend/mock.mjs`, `fixtures/store.html` | Local starter server and test page |
| `backend/index.mjs`, `planner.mjs`, `routes.mjs`, `voice.mjs` | Lambda router, Bedrock planner, DynamoDB route memory, and speech output |
| `docs/api-contract.md`, `docs/demo.md` | Shared API examples and rehearsal checklist |
This is the planned layout. In grouped rows, filenames without a directory share the preceding directory.
## Cloud API
| Method and route | Purpose |
|---|---|
| `GET /health` | Confirm the deployed backend is reachable |
| `POST /path` | Look up a verified route for the current site, task, and starting screen |
| `POST /next` | Return a visible control ID, a hint, and an expected check for a new step |
| `POST /complete` | Record a verified run using its unique run ID |
| `POST /voice` | Return audio for an approved guide hint |
The local starter implements the shop page and a fixture version of `POST /next`. For the cloud build, set `API_BASE` in `extension/config.js` to the API Gateway invoke URL. Configure Lambda with `ROUTES_TABLE`, `AUDIO_BUCKET`, `BEDROCK_MODEL_ID`, `ELEVENLABS_VOICE_ID`, `ELEVENLABS_MODEL_ID`, `ELEVENLABS_KEY_PARAM`, and `DEMO_TOKEN`. Lambda uses its AWS execution role. Store the ElevenLabs key as a SecureString in AWS Systems Manager Parameter Store. Keep keys and demo tokens out of Git and the extension source.
## Privacy and user control
The shared route stores which control to use, what to check, and the order of the steps. Website form values stay out of shared routes and planner requests. The extension compares the requested GitHub owner and name locally. Goals and relevant control labels can go to the planner. Chrome may use an online service for speech recognition, and ElevenLabs receives the hint text when spoken guidance is enabled. The user makes every click and chooses every form value.
## Team
| Member | Build responsibilities |
|---|---|
| **Prarthana S.** | Chrome extension, page reader, fish animation, microphone input, and local finish-line checks |
| **Surabhi** | AWS API, Bedrock planning, DynamoDB route memory, ElevenLabs output, and S3 audio caching |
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
  wk["Cloudflare Worker"]
  ext -.->|alternative backend| wk
  d1[("Cloudflare D1")]
  wk --> d1
  db[("Amazon DynamoDB<br/>route memory")]
  fn --> db
  ssm[("SSM Parameter Store<br/>secrets")]
  fn --> ssm
  ai0{{"Amazon Bedrock"}}
  fn --> ai0
  ai1{{"ElevenLabs (text-to-speech)"}}
  fn --> ai1
  ai2{{"Groq (LLM inference)"}}
  fn --> ai2
  wk -.-> ai2
```

1. **On the page:** [`page-reader.js`](extension/page-reader.js): Reads the page's visible controls as semantic data. (4 content scripts)
2. **Side panel:** the user types a goal in [`extension/panel.html`](extension/panel.html).
3. **Service worker:** [`background.js`](extension/background.js): The only place that talks to the backend.
4. **Backend:** API Gateway → Lambda in [`backend/aws`](backend/aws), serving `/ask`, `/complete`, `/health`, `/next`, `/path`, `/voice`.
5. **AI:** Amazon Bedrock and ElevenLabs (text-to-speech) and Groq (LLM inference), called from the backend so keys never ship in the client.
6. **Memory:** results are stored in DynamoDB so later runs can reuse them.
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

Deploy parameters: `DemoTokenParameterName`, `BedrockCallLimit`, `BedrockModelId`, `ElevenLabsKeyParameter`, `ElevenLabsVoiceId`, `ElevenLabsCallLimit`, `BedrockInvokeArns`. Secrets are referenced by SSM parameter name, never pasted into the template.

**Cloudflare Worker ([`backend/worker/wrangler.jsonc`](backend/worker/wrangler.jsonc))**

```sh
cd backend/worker
npx wrangler deploy
```
<!-- whack:end id=setup -->

<!-- whack:start id=ai -->
## AI models and data flow

| Provider | Called from |
|---|---|
| Amazon Bedrock | [`backend/aws/bedrock.mjs`](backend/aws/bedrock.mjs) |
| ElevenLabs (text-to-speech) | [`backend/aws/voice.mjs`](backend/aws/voice.mjs) |
| Groq (LLM inference) | [`backend/worker/index.mjs`](backend/worker/index.mjs) |

Models referenced in code: `eleven_flash_v2_5` ([`backend/aws/voice.mjs`](backend/aws/voice.mjs)), `openai/gpt-oss-20b` ([`backend/worker/index.mjs`](backend/worker/index.mjs)).

Configured through `BEDROCK_MODEL_ID`, `ELEVENLABS_KEY_PARAMETER`, `ELEVENLABS_VOICE_ID`, so the provider or model can change without code edits.

**What is sent:** Form values never leave the browser; only control roles and labels are sent.
<!-- whack:end id=ai -->

<!-- whack:start id=configuration -->
## Configuration

| Variable | Purpose | Read in |
|---|---|---|
| `BEDROCK_CALL_LIMIT` | Usage cap that protects free-tier credits | [`backend/aws/template.yaml`](backend/aws/template.yaml) |
| `BEDROCK_MODEL_ID` | Model identifier | [`backend/aws/template.yaml`](backend/aws/template.yaml) |
| `DEMO_TOKEN_PARAMETER_NAME` | Name of an SSM SecureString (the secret itself stays in AWS) | [`backend/aws/template.yaml`](backend/aws/template.yaml) |
| `ELEVENLABS_CALL_LIMIT` | Usage cap that protects free-tier credits | [`backend/aws/template.yaml`](backend/aws/template.yaml) |
| `ELEVENLABS_KEY_PARAMETER` | Name of an SSM SecureString (the secret itself stays in AWS) | [`backend/aws/template.yaml`](backend/aws/template.yaml) |
| `ELEVENLABS_VOICE_ID` | Voice selection | [`backend/aws/template.yaml`](backend/aws/template.yaml) |
| `ROUTES_TABLE` | Database table name | [`backend/aws/template.yaml`](backend/aws/template.yaml) |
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
| Cloudflare Workers | Cloud | [`backend/worker/wrangler.jsonc`](backend/worker/wrangler.jsonc) |
| Cloudflare D1 | Data | [`backend/worker/wrangler.jsonc`](backend/worker/wrangler.jsonc) |
| SQL | Data | [`backend/worker/schema.sql`](backend/worker/schema.sql) |
| AWS Systems Manager Parameter Store | Cloud | [`backend/aws/app.mjs`](backend/aws/app.mjs) |
| Amazon Bedrock | AI | [`backend/aws/bedrock.mjs`](backend/aws/bedrock.mjs) |
| ElevenLabs (text-to-speech) | AI | [`backend/aws/voice.mjs`](backend/aws/voice.mjs) |
| Groq (LLM inference) | AI | [`backend/worker/index.mjs`](backend/worker/index.mjs) |
| Chrome Extension APIs | Client | [`extension/background.js`](extension/background.js) |
| HTML Canvas | Client | [`extension/overlay.js`](extension/overlay.js) |
<!-- whack:end id=tech -->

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
- add commit classifier hooks and personalized readme action (`2a560f6`, 2026-12-01)

*1 of the last 21 commits (5%) follow the convention.*
<!-- whack:end id=changelog -->

<!-- whack:start id=doccheck -->
## Documentation check

<details><summary>7 possible mismatches between the hand-written sections and the code</summary>

- `backend/mock.mjs` is mentioned but does not exist in the repository
- `backend/index.mjs` is mentioned but does not exist in the repository
- `docs/api-contract.md` is mentioned but does not exist in the repository
- `docs/demo.md` is mentioned but does not exist in the repository
- `POST /ask` is implemented (backend/aws/template.yaml) but not described in the hand-written sections
- `AUDIO_BUCKET` is documented but no longer appears in the code
- `ELEVENLABS_MODEL_ID` is documented but no longer appears in the code

</details>
<!-- whack:end id=doccheck -->

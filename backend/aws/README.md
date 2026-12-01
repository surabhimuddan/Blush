
# Blush AWS Backend

This folder contains the AWS backend source for Blush.


## Architecture

The AWS backend is designed to use:

- Amazon API Gateway HTTP API
- AWS Lambda
- Amazon DynamoDB for route memory and run counters
- Groq (OpenAI-compatible API, model set by `AI_MODEL_ID`) for question answering and route planning; Amazon Bedrock is the planned swap once the account allows it
- AWS Systems Manager Parameter Store for the demo bearer token
- ElevenLabs Flash v2.5 for on-demand hint and answer playback, called by Lambda

## Hackathon cost controls

| Component | Demo setup |
|---|---|
| DynamoDB | Standard table with 5 provisioned read and 10 provisioned write units. Check the remaining allowance in the deployment account and region. Transactions consume extra capacity and bursts can throttle. |
| Lambda and HTTP API | On-demand Lambda at 256 MB with reserved concurrency of 2. HTTP API defaults to 2 requests per second with a burst of 5. Check account allowances or credits for HTTP API requests, Lambda usage and data transfer. |
| Parameter Store | Create one standard SecureString with the default SSM key and standard throughput. Supply its name to SAM. Each warm Lambda environment caches the token. Recycle the function environments when rotating it. |
| CloudWatch | Lambda logs expire after 7 days. Log ingestion still depends on usage. |
| Bedrock | Start with inference disabled. Confirm credit coverage and model access first. Test Amazon Nova Micro as a lower-cost text option. Choose any available on-demand model the event allows. |
| ElevenLabs | Set a separate lifetime call limit. The panel requests speech when the user selects Listen. Each request is limited to 200 characters. Check the plan's available credits before enabling voice. |

`BedrockCallLimit` sets the cumulative number of Bedrock attempts across
`/next` and `/ask` on this route table. Set it to a small number such as
20 during rehearsal and judging, then set it back to 0. An atomic
DynamoDB counter reserves an attempt before inference. Failed or
interrupted requests may consume a reservation. Updating the limit
does not reset the counter. Existing routes remain available when
inference is disabled. This bounds Bedrock attempts and leaves AWS
infrastructure charges subject to account usage and pricing.

Use the local mock for routine development without AWS charges. Keep
the Cloudflare/Groq backend available under its own provider limits.
If you deploy on a paid AWS plan, check credits and set a small budget
alert first. Budget alerts can arrive after usage. After judging,
export any route data you want to keep and remove unused demo
resources. The template retains the DynamoDB table on stack deletion,
so review it and the separately created SSM parameter during cleanup.

- [AWS Free Tier](https://docs.aws.amazon.com/awsaccountbilling/latest/aboutv2/free-tier.html)
- [DynamoDB pricing](https://aws.amazon.com/dynamodb/pricing/)
- [Lambda pricing](https://aws.amazon.com/lambda/pricing/)
- [API Gateway pricing](https://aws.amazon.com/api-gateway/pricing/)
- [Systems Manager pricing](https://aws.amazon.com/systems-manager/pricing/)
- [CloudWatch pricing](https://aws.amazon.com/cloudwatch/pricing/)
- [Bedrock model pricing](https://aws.amazon.com/bedrock/pricing/)
- [ElevenLabs pricing](https://elevenlabs.io/pricing)

## API endpoints

### GET /health

Returns a simple health response.

### POST /ask

Answers a short question using the current hostname as context.

The request requires a valid Bearer token.

### POST /next

Uses visible control IDs, roles and labels to plan one step. General
requests use `task: "custom"`, `goal`, `site`, `runId`, `start.state`,
`state`, `controls`, `allowedChecks` and optional `previousSteps`.
The response has `targetId`, `hint`, `check`, `checkArgs` when applicable,
`isFinal`, `source` and `planningCalls`. A null target provides guidance
without highlighting a control.

The request requires a valid Bearer token.

### POST /path

Returns the stored route and route statistics. For custom tasks, the
memory key uses the hostname, start state and normalized goal.

The request requires a valid Bearer token.

### POST /voice

Accepts `{"hint":"…"}` with the same bearer token as the other protected
routes and returns `{"audioBase64":"…","mime":"audio/mpeg"}`. A missing
provider configuration returns 503. Exhausted allowance returns 429.
ElevenLabs receives the selected hint or answer only when the user presses
**Listen to latest message** in the extension panel. The extension never sees
the ElevenLabs key. The key stays in SSM and this flow does not need S3.

### POST /complete

Records a completed route run.

A run ID is used to prevent the same run from increasing the verified
run count more than once.

The request requires a valid Bearer token.

## Configuration

The backend expects these environment variables:

| Variable | Purpose |
|---|---|
| `ROUTES_TABLE` | DynamoDB table used for route memory and counters |
| `DEMO_TOKEN_PARAMETER_NAME` | Path of the standard SSM SecureString containing the demo bearer token |
| `BEDROCK_MODEL_ID` | Bedrock model ID used for inference |
| `BEDROCK_CALL_LIMIT` | Total Bedrock attempts allowed on this route table, default 0 |
| `ELEVENLABS_KEY_PARAMETER` | Standard SSM SecureString path mapped from `ElevenLabsKeyParameter` |
| `ELEVENLABS_VOICE_ID` | Voice ID mapped from `ElevenLabsVoiceId` |
| `ELEVENLABS_CALL_LIMIT` | Total voice attempts mapped from `ElevenLabsCallLimit`, default 0 |
| `AWS_REGION` | AWS region; source defaults to `ap-south-1` |

`ELEVENLABS_CALL_LIMIT` defaults to `0`, which keeps voice disabled. Choose a
small positive limit only after confirming the credits available to the team.
The limit is shared across all voice requests recorded in the DynamoDB table.

## Local voice checks

From `backend/aws`, run:

```sh
npm test
```

These tests mock Parameter Store, the call counter and the ElevenLabs HTTP
response. They do not read AWS credentials or contact ElevenLabs. The extension
panel plays MP3 bytes returned by `/voice`; ordinary page guidance and answers
remain visible if voice is unavailable.

The SecureString contains the raw token. SAM also takes
`BedrockInvokeArns`. For an inference profile, scope the role to the
profile and all destination foundation model ARNs it invokes.

Do not commit the token to source control or expose it in extension code.
The shared demo token is only suitable for a demo environment; it is
not user-specific authentication.

## Route storage

The DynamoDB table uses partition and sort keys:

- `PK`
- `SK`

Route memory, completion markers, planner counters, and aggregate
statistics are stored as separate items.

Planner calls increment both the per-run counter and the aggregate
counter before inference.

Completion writes use a DynamoDB transaction so the route, completion
marker, and verified-run counter are updated together.

## Safety and limits

- The demo token is checked before protected endpoints are handled.
- The backend fails closed when required configuration is missing.
- Planner output is checked against the supplied control IDs.
- Page-provided control labels are treated as untrusted input.
- `/ask` limits the question length.
- `/tutorial` parsing and screenshot processing are pending.
- `/reset` remains mock-only.

## Status

This folder contains source code only.

General guidance runs on ordinary sites where the extension can read
visible controls and the browser can verify progress. Runs are scoped
to the starting host. Chrome internal pages, inaccessible frames,
and flows that cross hosts are outside the current guidance coverage.
The Returns fixture remains a regression case.

## Checks before cutover

- [ ] Validate the SAM template and build the Lambda with its declared dependencies.
- [ ] Run `npm test` in `backend/aws` to check the mocked voice adapter and `/voice` route.
- [ ] Verify AWS account allowances, credits, region, model access and pricing. Create the SSM parameter and set the SAM parameters.
- [ ] Check that `GET /health` returns `{"ok":true}`. Check that protected endpoints reject an invalid token and invalid input.
- [ ] On a fresh table, test a custom goal on two unrelated websites. Verify a route miss, then confirm the planner highlights a supplied control and records each planning attempt.
- [ ] Complete a custom goal, then resend `POST /complete` with the same run ID. Confirm the verified count advances only once.
- [ ] With inference disabled, replay the saved route and confirm the extension shows zero planning calls for this run and two verified runs after the second completion.
- [ ] Confirm `POST /ask` returns `{answer}` while allowance remains. With a fresh limit of one, race two inference requests and verify only one reserves an attempt. Confirm `/path` and `/complete` still work after the limit is exhausted.
- [ ] Configure the ElevenLabs SSM key path and voice ID and allow a few calls. Select Listen to latest message on a hint and an Ask answer. Confirm audio plays and quota exhaustion leaves text usable.
- [ ] After API checks, set the extension API base and exact host permission for the AWS URL. Test Chrome with the demo token stored locally and retain the Worker configuration for rollback.

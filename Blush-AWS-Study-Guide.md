# Blush AWS study guide

## 1. What you built

Blush is a Chrome extension that helps a user navigate a website. Chrome reads visible controls and highlights the next step. The user performs the action, and Chrome checks the result. The AWS backend can call a model to plan a step and store a verified route for replay.

The deployed backend is in **Asia Pacific (Sydney), `ap-southeast-2`**. The live health check and an authenticated request from Chrome passed. Live Bedrock planning and saved-route replay are the remaining end-to-end checks.

## 2. AWS basics

| Term | What it means in Blush |
|---|---|
| AWS account | Owns the resources and their billing. |
| Region | A geographic location where AWS hosts resources. We deployed the stack in Sydney. The Bedrock inference profile can route model requests to other regions in its APAC list. |
| IAM user | The identity you used with the AWS CLI. Its policy controlled actions such as listing Bedrock profiles and preparing the deployment preview. |
| IAM execution role | The identity Lambda uses at runtime. Its permissions let the code read its configured SSM parameters, access the route table, and invoke the configured Bedrock model resources. |
| Resource ARN | An AWS identifier that IAM uses to refer to a resource. We supplied the inference profile ARN and the destination model ARNs so Lambda could use that profile. |
| CloudFormation stack | A named group of AWS resources managed together. Ours is `blush-backend`. |
| AWS SAM | A way to describe and package a serverless app. SAM builds the Node.js code and turns the template into resources CloudFormation can deploy. |

### The services and why we use them

| Service | Its job |
|---|---|
| API Gateway HTTP API | Gives Chrome an HTTPS URL. It forwards requests such as `POST /path` to Lambda. |
| Lambda | Runs the JavaScript backend when a request arrives. It validates requests and calls other services when needed. |
| DynamoDB | Stores verified routes, completion markers, and counters so they persist between requests and browser sessions. |
| Bedrock | Gives Lambda access to Amazon Nova Micro for planning and Ask Blush. The configured inference profile is `apac.amazon.nova-micro-v1:0`. |
| SSM Parameter Store | Holds the shared backend token in the encrypted `/blush/demo-token` parameter. |
| S3 | Holds the build ZIP and template uploaded during deployment. Route memory lives in DynamoDB. |
| CloudWatch Logs | Holds Lambda execution logs for troubleshooting. The template configures seven days of retention. |

**Request path:** Chrome background service worker → API Gateway → Lambda → DynamoDB for route memory, or Bedrock when the request needs AI.

## 3. How to read the code

The AWS code lives under `Blush/backend/aws/`.

| File | What to look for |
|---|---|
| `template.yaml` | The infrastructure. It declares the API routes, Lambda, DynamoDB table, IAM role, log group, and settings such as `BedrockCallLimit`. |
| `package.json` | The AWS SDK dependencies SAM packages with the Lambda code. |
| `index.mjs` | The Lambda entry point. It converts API Gateway’s event into a JavaScript request and returns the response in API Gateway’s format. |
| `app.mjs` | The API dispatcher. It handles the public health check, reads the token from SSM for protected requests, validates input, and calls the appropriate module. |
| `guidance.mjs` | Defines the allowed browser checks, cleans semantic targets, and generates route keys from the site, task, starting state, and normalized goal. |
| `planner.mjs` | Sends the goal and visible control information to Bedrock. It checks the model’s answer against the supplied control IDs and supported verification checks. |
| `bedrock.mjs` | Calls Bedrock for the separate Ask Blush feature. |
| `routes.mjs` | Reads and writes DynamoDB. It tracks planning calls, saves routes, and records successful runs without double-counting retries. |
| `voice.mjs` | Holds the optional ElevenLabs adapter for speech. Live voice is deferred while your teammate works on it. |

In the extension, `config.js` holds the AWS API URL. `manifest.json` grants permission to call that exact host. `background.js` coordinates requests and task state. The page reader identifies controls, and the content script and verifiers check what happened after the user acted.

### The four endpoints to remember

1. **`GET /health`** returns `{"ok":true}` when API Gateway can reach the Lambda handler.
2. **`POST /path`** looks for a saved route. `route: null` is a normal result for a new goal.
3. **`POST /next`** plans one step from the visible control candidates when there is no usable saved step.
4. **`POST /complete`** records a successful run after the extension verifies the outcome. A repeated request with the same run ID cannot increment the verified count twice.

`POST /ask` answers a short question and is a separate way to test Bedrock. `POST /voice` is the optional speech endpoint.

## 4. What you did, in order

1. **Built the AWS backend source.** The SAM template, Lambda modules, and AWS SDK dependencies gave us a separate backend to deploy. The original Cloudflare backend was kept for rollback.
2. **Used `sam build` to package Lambda.** The build creates a template and bundles the handler with its dependencies. When Windows denied access to the old build directory, you built into a fresh directory under `%LOCALAPPDATA%\BlushSAM`.
3. **Checked AWS identity and set the region.** `aws sts get-caller-identity` showed which IAM identity the CLI was using. You used Sydney for deployment.
4. **Found the Bedrock inference profile.** IAM initially blocked the profile lookup. You granted the list permission and used that same list command to retrieve the profile ARN and its destination model ARNs.
5. **Stored the backend token.** You created a Standard SecureString at `/blush/demo-token`. The extension sends the same value as a bearer token. Chrome keeps its copy in extension session storage, which clears on extension reload or browser restart.
6. **Prepared a deployment preview.** SAM’s attempt to create a managed staging bucket hit a CloudFormation permission error. You created a private S3 bucket in Sydney, granted scoped upload and preview permissions, and supplied the bucket explicitly. A change set showed what CloudFormation planned to create.
7. **Fixed the first rollout.** API Gateway rejected the `chrome-extension://` value in the CORS configuration. We removed it from the template and used Chrome’s background service worker with an exact API host permission. We also let CloudFormation name the DynamoDB table to avoid a naming conflict with a table retained after rollback.
8. **Deployed the corrected build.** You rebuilt, created a new change set, and executed it. CloudFormation reported `CREATE_COMPLETE`. The public endpoint returned `{"ok":true}`.
9. **Connected and checked Chrome.** We set the API URL and host permission, then you authenticated from the extension and called `/path`. You got `200` and `{route: null, verifiedRuns: 0, planningCalls: 0}`. That confirms Chrome could reach the API, Lambda accepted the token, and DynamoDB returned the lookup result.

## 5. How route learning works

On the first run, Chrome sends the site, goal, and starting page state to `/path`. If the lookup misses, Chrome can send the visible controls to `/next`. Bedrock selects a candidate control, and Lambda validates the result. Chrome highlights the control and verifies the outcome after the user acts.

Once the run is verified, DynamoDB stores reusable descriptions such as a control’s role and label. A temporary ID such as `c1` is only meaningful for one page scan. On a later run, Chrome tries to match the saved descriptions against the current page. If the match is usable, replay skips Bedrock. If the target is missing or ambiguous, the extension can ask the backend to plan again.

**Idempotency** means retrying completion with the same run ID has the same effect on the verified count as submitting it once. DynamoDB writes the completion marker and updates the route and count in one transaction.

## 6. What is proven and what remains

| Check | Status |
|---|---|
| SAM build and CloudFormation deployment | Passed |
| Public Lambda health endpoint through API Gateway | Passed |
| Authenticated Chrome route lookup against DynamoDB | Passed |
| Planning, replay, and provider limits with local stubs | Passed in local tests |
| Live Bedrock response from Chrome | Pending. The deployed allowance was set to zero. |
| Complete and replay a real website goal | Pending live end-to-end verification. |
| ElevenLabs speech | Pending separate integration and live playback testing. |

The live API base is `https://vkie9ekrr3.execute-api.ap-southeast-2.amazonaws.com`. You can close your local apps and resume later. Re-enter the token in Chrome’s extension session storage if it cleared.

The call limit is shared by Ask and planning. Set it to one if you only want to test a short Ask request, or allow enough attempts for a guidance task if you want to test the full flow. Bedrock inference can use eligible AWS credits. S3 and other AWS services have their own billing, so check the AWS Billing console for the account’s actual usage.

## 7. Judge questions to practice

**What did you build?**  
“I built and deployed the AWS backend for Blush. API Gateway and Lambda handle requests, Bedrock plans steps, and DynamoDB stores verified routes so repeat tasks can reuse them.”

**What does AI do, and what does the browser do?**  
“Bedrock suggests a next step using the visible controls supplied by Chrome. Lambda checks that the suggested control and verification rule are valid. The user performs the action and Chrome checks the outcome.”

**Why DynamoDB?**  
“We usually look up a route by a specific site, starting state, and goal. That fits a key-based lookup. DynamoDB also lets us record completion and update the verified count together.”

**What broke during deployment, and how did you fix it?**  
“API Gateway rejected the Chrome extension origin in the CORS configuration. I removed that configuration and connected the extension through its background service worker with permission for the exact API host. The corrected stack deployed, and Chrome successfully made an authenticated DynamoDB lookup.”

**How do you control cost and protect secrets?**  
“We reuse verified routes to avoid repeated model calls and cap Bedrock attempts in DynamoDB. Lambda reads the backend token from encrypted Parameter Store. The Chrome client sends the token as a bearer credential, and Lambda uses its own IAM role to reach AWS services. The shared token is intended for this hackathon deployment.”

**What would you test next?**  
“I’d enable a small Bedrock allowance, complete a goal on a real website, then repeat it from the same starting page. I’d check that replay adds a verified run without making a new planning call.”

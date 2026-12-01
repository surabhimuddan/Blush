
import {
  GetParameterCommand,
  SSMClient,
} from "@aws-sdk/client-ssm";

import {
  handleRoutes,
  countPlannerCall,
  reserveBedrockCall,
  reserveProviderCall,
  validRunId,
} from "./routes.mjs";

import { planGuidance, planReturnsStep } from "./planner.mjs";
import { answerQuestion, modelConfigured } from "./bedrock.mjs";
import { allowedGuidanceChecks, boundedText, cleanTarget, guidanceKey } from "./guidance.mjs";
import { synthesizeHint } from "./voice.mjs";

const POST_ENDPOINTS = new Set([
  "/ask",
  "/next",
  "/path",
  "/complete",
  "/voice",
]);

const ssm = new SSMClient({
  region: process.env.AWS_REGION || "ap-south-1",
});

const secretReads = new Map();

// Short reason for a failed AWS call, shown in the panel so problems are visible.
function errorDetail(error) {
  const name = typeof error?.name === "string" ? error.name : "Error";
  const message = typeof error?.message === "string" ? error.message.slice(0, 90) : "";
  return `(${name}: ${message})`;
}

function json(body, status = 200) {
  return Response.json(body, {
    status,
    headers: {
      "cache-control": "no-store",
    },
  });
}

async function readSecret(name) {
  if (!name) throw new Error("SecureString parameter is not configured");
  if (!secretReads.has(name)) {
    const pending = (async () => {
      const { Parameter } = await ssm.send(
        new GetParameterCommand({ Name: name, WithDecryption: true }),
        { abortSignal: AbortSignal.timeout(3000) }
      );
      const token = Parameter?.Value?.trim();
      if (Parameter?.Type !== "SecureString" || !token) {
        throw new Error("A non-empty SecureString is required");
      }
      return token;
    })().catch((error) => {
      secretReads.delete(name);
      throw error;
    });
    secretReads.set(name, pending);
  }

  return secretReads.get(name);
}

function validPlannerRequest(body) {
  if (
    body?.site !== "127.0.0.1:8787" ||
    body.task !== "find_returns" ||
    !validRunId(body.runId) ||
    !Array.isArray(body.allowedChecks) ||
    !body.allowedChecks.includes("policy_visible") ||
    !Array.isArray(body.controls) ||
    body.controls.length === 0 ||
    body.controls.length > 30
  ) {
    return false;
  }

  for (const control of body.controls) {
    if (
      typeof control?.id !== "string" ||
      typeof control.role !== "string" ||
      typeof control.label !== "string" ||
      control.id.length > 40 ||
      control.role.length > 40 ||
      control.label.length > 120
    ) {
      return false;
    }
  }

  return true;
}

export async function handleRequest(request, dependencies = {}) {
  const { pathname } = new URL(request.url);

  if (request.method === "GET" && pathname === "/health") {
    return json({ ok: true });
  }

  if (
    request.method !== "POST" ||
    !POST_ENDPOINTS.has(pathname)
  ) {
    return json({ error: "Unknown endpoint" }, 404);
  }

  let demoToken;

  const getSecret = dependencies.readSecret || readSecret;

  try {
    demoToken = await getSecret(process.env.DEMO_TOKEN_PARAMETER_NAME);
  } catch {
    return json(
      { error: "Authentication is not configured" },
      503
    );
  }

  if (
    request.headers.get("Authorization") !==
    `Bearer ${demoToken}`
  ) {
    return json({ error: "Unauthorized" }, 401);
  }

  const body = await request.json().catch(() => null);

  if (pathname === "/voice") {
    const hint = typeof body?.hint === "string" ? body.hint.trim() : "";
    if (!hint || hint.length > 200) return json({ error: "Enter a hint up to 200 characters." }, 400);
    const { ELEVENLABS_KEY_PARAMETER, ELEVENLABS_VOICE_ID, ELEVENLABS_CALL_LIMIT } = process.env;
    if (!ELEVENLABS_KEY_PARAMETER || !ELEVENLABS_VOICE_ID) {
      return json({ error: "Voice is unavailable." }, 503);
    }
    try {
      const apiKey = await getSecret(ELEVENLABS_KEY_PARAMETER);
      const reserveCall = dependencies.reserveProviderCall || reserveProviderCall;
      if (!await reserveCall("ELEVENLABS", ELEVENLABS_CALL_LIMIT)) {
        return json({ error: "Voice limit reached." }, 429);
      }
      const speak = dependencies.synthesizeHint || synthesizeHint;
      return json(await speak(hint, apiKey, ELEVENLABS_VOICE_ID));
    } catch {
      return json({ error: "Voice synthesis failed." }, 502);
    }
  }

  if (pathname === "/ask") {
    const question =
      typeof body?.question === "string"
        ? body.question.trim()
        : "";

    if (!question || question.length > 300) {
      return json(
        { error: "Enter a question up to 300 characters." },
        400
      );
    }

    const site =
      typeof body.site === "string"
        ? body.site.slice(0, 253)
        : "";

    if (!modelConfigured()) {
      return json({ error: "Question answering is unavailable (AI_MODEL_ID or AI_KEY_PARAMETER is not set)." }, 503);
    }

    try {
      if (!await reserveBedrockCall()) {
        return json({ error: "Demo inference limit reached." }, 429);
      }
      const answer = await answerQuestion(question, site);
      return json({ answer });
    } catch (error) {
      console.error("ask failed", error);
      if (error?.status === 429) {
        return json(
          { error: "The model is busy. Try again shortly." },
          429
        );
      }

      if (error?.status === 503) {
        return json(
          { error: `Question answering is unavailable. ${errorDetail(error.cause || error)}` },
          503
        );
      }

      return json(
        { error: `Could not answer the question. ${errorDetail(error)}` },
        502
      );
    }
  }

  if (pathname === "/path" || pathname === "/complete") {
    try {
      const result = await handleRoutes(pathname, body);

      return json(result.body, result.status);
    } catch {
      return json(
        { error: "Route storage failed" },
        500
      );
    }
  }

  const generalKey = guidanceKey(body, body?.start?.state ?? body?.state);
  const generalChecks = allowedGuidanceChecks(body?.task, body?.allowedChecks);
  const generalControls = generalKey && Array.isArray(body.controls) && body.controls.length <= 150
    ? body.controls.flatMap(control => {
        const target = cleanTarget(control);
        return target && typeof control.id === "string" && /^c\d{1,5}$/.test(control.id)
          ? [{ id: control.id, role: target.role, label: target.label, heading: target.nearbyHeading, area: target.context,
              href: boundedText(control.href, 80), hint: boundedText(control.hint, 60) }] : [];
      })
    : [];
  if (generalKey
    ? !validRunId(body.runId) || !generalChecks.length || !generalControls.length
    : !validPlannerRequest(body)) {
    return json(
      { error: "Invalid planner request" },
      400
    );
  }

  if (!modelConfigured()) {
    return json(
      { error: "Planner is unavailable (AI_MODEL_ID or AI_KEY_PARAMETER is not set)" },
      503
    );
  }

  const controls = body.controls.map((control) => ({
    id: control.id,
    role: control.role,
    label: control.label,
  }));

  try {
    if (!await reserveBedrockCall()) {
      return json({ error: "Demo inference limit reached." }, 429);
    }
    const planningCalls = await countPlannerCall(body.runId, generalKey ?? undefined);
    const step = generalKey
      ? await planGuidance({ ...body, allowedChecks: generalChecks }, generalControls)
      : await planReturnsStep(controls);

    return json({
      ...step,
      source: "planner",
      planningCalls,
    });
  } catch (error) {
    console.error("planner failed", error);
    return json(
      { error: `Planner request failed. ${errorDetail(error.cause || error)}` },
      502
    );
  }
}

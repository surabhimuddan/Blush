import assert from "node:assert/strict";
import test from "node:test";

import { handleRequest } from "./app.mjs";
import { synthesizeHint } from "./voice.mjs";

const ENV_KEYS = [
  "DEMO_TOKEN_PARAMETER_NAME",
  "ELEVENLABS_KEY_PARAMETER",
  "ELEVENLABS_VOICE_ID",
  "ELEVENLABS_CALL_LIMIT",
];

function withVoiceEnvironment(run) {
  const previous = Object.fromEntries(ENV_KEYS.map((key) => [key, process.env[key]]));
  Object.assign(process.env, {
    DEMO_TOKEN_PARAMETER_NAME: "/blush/test/demo-token",
    ELEVENLABS_KEY_PARAMETER: "/blush/test/elevenlabs-key",
    ELEVENLABS_VOICE_ID: "TestVoice01",
    ELEVENLABS_CALL_LIMIT: "2",
  });

  return Promise.resolve()
    .then(run)
    .finally(() => {
      for (const key of ENV_KEYS) {
        if (previous[key] === undefined) delete process.env[key];
        else process.env[key] = previous[key];
      }
    });
}

function voiceRequest(body = { hint: "Click the Settings button." }) {
  return new Request("https://local.test/voice", {
    method: "POST",
    headers: {
      authorization: "Bearer local-demo-token",
      "content-type": "application/json",
    },
    body: JSON.stringify(body),
  });
}

test("voice adapter sends text using the configured voice and returns MP3 as base64", async () => {
  const mp3Bytes = Buffer.from([0x49, 0x44, 0x33, 0x04]);
  let captured;

  const result = await synthesizeHint(
    "  Click the Settings button.  ",
    "test-api-key",
    "voice/id",
    {
      fetchImpl: async (url, options) => {
        captured = { url, options };
        return new Response(mp3Bytes, {
          status: 200,
          headers: { "content-type": "audio/mpeg" },
        });
      },
    }
  );

  assert.equal(captured.url, "https://api.elevenlabs.io/v1/text-to-speech/voice%2Fid?output_format=mp3_22050_32");
  assert.equal(captured.options.method, "POST");
  assert.equal(captured.options.headers["xi-api-key"], "test-api-key");
  assert.deepEqual(JSON.parse(captured.options.body), {
    text: "Click the Settings button.",
    model_id: "eleven_flash_v2_5",
  });
  assert.deepEqual(result, {
    audioBase64: mp3Bytes.toString("base64"),
    mime: "audio/mpeg",
  });
});

test("voice adapter rejects a provider response that is not MP3 audio", async () => {
  await assert.rejects(
    synthesizeHint("Say hello", "test-api-key", "TestVoice01", {
      fetchImpl: async () => new Response("not audio", {
        status: 200,
        headers: { "content-type": "application/json" },
      }),
    }),
    /did not return MP3 audio/
  );
});

test("POST /voice reads both secrets through the injected local mock and returns audio JSON", async () => {
  await withVoiceEnvironment(async () => {
    const namesRead = [];
    const result = await handleRequest(voiceRequest(), {
      readSecret: async (name) => {
        namesRead.push(name);
        return name === "/blush/test/demo-token" ? "local-demo-token" : "mock-elevenlabs-key";
      },
      reserveProviderCall: async (provider, limit) => provider === "ELEVENLABS" && limit === "2",
      synthesizeHint: async (hint, apiKey, voiceId) => {
        assert.equal(hint, "Click the Settings button.");
        assert.equal(apiKey, "mock-elevenlabs-key");
        assert.equal(voiceId, "TestVoice01");
        return { audioBase64: "SUQz", mime: "audio/mpeg" };
      },
    });

    assert.equal(result.status, 200);
    assert.deepEqual(await result.json(), { audioBase64: "SUQz", mime: "audio/mpeg" });
    assert.deepEqual(namesRead, ["/blush/test/demo-token", "/blush/test/elevenlabs-key"]);
  });
});

test("POST /voice rejects long text before reserving a call", async () => {
  await withVoiceEnvironment(async () => {
    let reservations = 0;
    const result = await handleRequest(voiceRequest({ hint: "x".repeat(201) }), {
      readSecret: async () => "local-demo-token",
      reserveProviderCall: async () => { reservations += 1; return true; },
      synthesizeHint: async () => { throw new Error("must not synthesize"); },
    });

    assert.equal(result.status, 400);
    assert.equal(reservations, 0);
  });
});

test("POST /voice returns quota exhaustion without calling ElevenLabs", async () => {
  await withVoiceEnvironment(async () => {
    let synthesized = false;
    const result = await handleRequest(voiceRequest(), {
      readSecret: async () => "local-demo-token",
      reserveProviderCall: async () => false,
      synthesizeHint: async () => { synthesized = true; },
    });

    assert.equal(result.status, 429);
    assert.equal(synthesized, false);
  });
});

export async function synthesizeHint(
  hint,
  apiKey,
  voiceId,
  { fetchImpl = globalThis.fetch, timeoutMs = 10_000 } = {}
) {
  if (typeof hint !== "string" || !hint.trim() || hint.trim().length > 200) {
    throw new Error("Voice text must contain 1 to 200 characters");
  }
  if (typeof apiKey !== "string" || !apiKey.trim()) {
    throw new Error("ElevenLabs API key is missing");
  }
  if (typeof voiceId !== "string" || !voiceId.trim()) {
    throw new Error("ElevenLabs voice ID is missing");
  }
  if (typeof fetchImpl !== "function") {
    throw new Error("Fetch is not available");
  }

  const response = await fetchImpl(
    "https://api.elevenlabs.io/v1/text-to-speech/" + encodeURIComponent(voiceId) + "?output_format=mp3_22050_32",
    {
      method: "POST",
      headers: { "xi-api-key": apiKey, "Content-Type": "application/json", Accept: "audio/mpeg" },
      body: JSON.stringify({ text: hint.trim(), model_id: "eleven_flash_v2_5" }),
      signal: AbortSignal.timeout(timeoutMs),
    }
  );
  if (!response.ok || !response.headers.get("content-type")?.startsWith("audio/mpeg")) {
    await response.body?.cancel();
    throw new Error("Voice provider did not return MP3 audio");
  }
  const audio = Buffer.from(await response.arrayBuffer());
  if (!audio.length || audio.length > 512_000) throw new Error("Invalid voice response size");
  return { audioBase64: audio.toString("base64"), mime: "audio/mpeg" };
}

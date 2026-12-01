export async function synthesizeHint(hint, apiKey, voiceId) {
  const response = await fetch(
    "https://api.elevenlabs.io/v1/text-to-speech/" + encodeURIComponent(voiceId) + "?output_format=mp3_22050_32",
    {
      method: "POST",
      headers: { "xi-api-key": apiKey, "Content-Type": "application/json", Accept: "audio/mpeg" },
      body: JSON.stringify({ text: hint, model_id: "eleven_flash_v2_5" }),
      signal: AbortSignal.timeout(10_000),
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

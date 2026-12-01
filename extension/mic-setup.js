// One-time microphone permission for the extension. Side panels can't show Chrome's
// permission prompt, so this tab asks once; the panel's speech input works afterwards.
const status = document.querySelector("#mic-status");

document.querySelector("#allow").addEventListener("click", async () => {
  status.textContent = "Waiting for Chrome's permission prompt…";
  try {
    const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
    stream.getTracks().forEach((track) => track.stop()); // permission only; nothing is recorded
    status.textContent = "Microphone allowed. You can close this tab and press 🎤 in the KoiPilot panel.";
    setTimeout(() => window.close(), 2500);
  } catch (error) {
    status.textContent = error && error.name === "NotAllowedError"
      ? "The microphone was blocked. Click the icon at the left of the address bar, allow the microphone, then try again."
      : "No microphone was found. Plug one in and try again.";
  }
});

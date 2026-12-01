const tokenKey = "demoToken";
const form = document.querySelector("form");
const input = document.querySelector("#demo-token");
const status = document.querySelector("#status");
const remove = document.querySelector("#remove-token");

async function showSavedState() {
  try {
    const [session, local] = await Promise.all([
      chrome.storage.session.get(tokenKey),
      chrome.storage.local.get(tokenKey),
    ]);

    status.textContent = session[tokenKey] || local[tokenKey]
      ? "A demo token is saved."
      : "No demo token is saved.";
  } catch {
    status.textContent = "Couldn’t read extension storage.";
  }
}

form.addEventListener("submit", async (event) => {
  event.preventDefault();
  const token = input.value.trim();

  if (!token) {
    status.textContent = "Enter your demo token.";
    input.focus();
    return;
  }

  try {
    await chrome.storage.local.set({ [tokenKey]: token });
    await chrome.storage.session.remove(tokenKey);
    input.value = "";
    status.textContent = "Demo token saved.";
  } catch {
    status.textContent = "Couldn’t save the demo token.";
  }
});

remove.addEventListener("click", async () => {
  try {
    await Promise.all([
      chrome.storage.local.remove(tokenKey),
      chrome.storage.session.remove(tokenKey),
    ]);
    input.value = "";
    status.textContent = "Demo token removed.";
  } catch {
    status.textContent = "Couldn’t remove the demo token.";
  }
});

void showSavedState();
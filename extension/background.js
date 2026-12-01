import "./pond-worker.js";
import "./background-core.js";

const opening = new Set();

chrome.action.onClicked.addListener(async (tab) => {
  if (!Number.isInteger(tab.id) || opening.has(tab.id)) return;
  const tabId = tab.id;
  opening.add(tabId);

  try {
    if (!/^https?:\/\//i.test(tab.url || "")) throw new Error("Unsupported page");

    await chrome.scripting.executeScript({
      target: { tabId },
      files: ["pond-art.js", "pond.js"],
    });
    await chrome.action.setBadgeText({ tabId, text: "" });
    await chrome.action.setTitle({ tabId, title: "Show or hide Blush" });
  } catch {
    await Promise.allSettled([
      chrome.action.setBadgeText({ tabId, text: "!" }),
      chrome.action.setTitle({
        tabId,
        title: "Blush can’t open here. Try a normal webpage.",
      }),
    ]);
  } finally {
    opening.delete(tabId);
  }
});
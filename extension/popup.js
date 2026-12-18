const status = document.querySelector("#status");
const themeToggle = document.querySelector("#theme-toggle");

applyTheme();
chrome.runtime.sendMessage({ type: "getStatus" }, (result) => {
  if (chrome.runtime.lastError) {
    status.textContent = "Unable to read SyncLeet status.";
    return;
  }
  if (result?.lastError) {
    status.textContent = `Error: ${result.lastError}`;
  } else if (result?.historyProgress) {
    status.textContent = result.historyProgress.paused
      ? `Catch-up paused at ${result.historyProgress.scanned} submissions`
      : `Catching up: ${result.historyProgress.scanned} submissions scanned`;
  } else if (result?.lastSync) {
    status.textContent = `Last synced: ${result.lastSync.title}`;
  } else {
    status.textContent = "Ready. Solve and accept a LeetCode problem.";
  }
});

document.querySelector("#options").addEventListener("click", () => chrome.runtime.openOptionsPage());

themeToggle.addEventListener("click", async () => {
  const { theme } = await chrome.storage.local.get("theme");
  await chrome.storage.local.set({ theme: theme === "dark" ? "light" : "dark" });
  applyTheme();
});

async function applyTheme() {
  const { theme } = await chrome.storage.local.get("theme");
  const dark = theme === "dark";
  document.documentElement.dataset.theme = dark ? "dark" : "light";
  themeToggle.querySelector(".theme-icon").textContent = dark ? "☀" : "☾";
  themeToggle.querySelector(".theme-label").textContent = dark ? "Light mode" : "Dark mode";
  themeToggle.setAttribute("aria-label", dark ? "Switch to light mode" : "Switch to dark mode");
}

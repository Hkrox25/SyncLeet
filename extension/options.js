const form = document.querySelector("#settings");
const message = document.querySelector("#message");
const themeToggle = document.querySelector("#theme-toggle");

chrome.storage.local.get(["owner", "repo", "branch", "token", "autoSync", "includeReadme", "organization", "theme"], (settings) => {
  applyTheme(settings.theme);
  for (const field of ["owner", "repo", "branch", "token"]) {
    if (settings[field] !== undefined) form.elements[field].value = settings[field];
  }
  if (settings.organization !== undefined) {
    form.elements.organization.value = settings.organization;
  }
  for (const field of ["autoSync", "includeReadme"]) {
    if (settings[field] !== undefined) form.elements[field].checked = settings[field];
  }
});

themeToggle.addEventListener("click", async () => {
  const { theme } = await chrome.storage.local.get("theme");
  const nextTheme = theme === "dark" ? "light" : "dark";
  await chrome.storage.local.set({ theme: nextTheme });
  applyTheme(nextTheme);
});

form.addEventListener("submit", (event) => {
  event.preventDefault();
  const settings = {
    owner: form.elements.owner.value.trim(),
    repo: form.elements.repo.value.trim(),
    branch: form.elements.branch.value.trim(),
    token: form.elements.token.value.trim(),
    autoSync: form.elements.autoSync.checked,
    includeReadme: form.elements.includeReadme.checked,
    organization: form.elements.organization.value
  };
  if (!settings.owner || !settings.repo || !settings.branch || !settings.token) {
    showMessage("Complete all GitHub fields before saving.", false);
    return;
  }
  chrome.storage.local.set(settings, () => {
    showMessage("Settings saved.", true);
  });
});

document.querySelector("#test").addEventListener("click", async () => {
  message.textContent = "Testing…";
  message.className = "status";
  const settings = {
    owner: form.elements.owner.value.trim(),
    repo: form.elements.repo.value.trim(),
    branch: form.elements.branch.value.trim(),
    token: form.elements.token.value.trim()
  };
  await chrome.storage.local.set(settings);
  chrome.runtime.sendMessage({ type: "testConnection" }, (result) => {
    if (chrome.runtime.lastError) {
      showMessage("Could not contact SyncLeet. Reload the extension and try again.", false);
      return;
    }
    showMessage(result?.ok ? result.message : `Error: ${result?.error || "Connection failed."}`, result?.ok);
  });
});

function showMessage(text, success) {
  message.textContent = text;
  message.className = success ? "status success" : "status error";
}

function applyTheme(theme) {
  const dark = theme === "dark";
  document.documentElement.dataset.theme = dark ? "dark" : "light";
  themeToggle.querySelector(".theme-icon").textContent = dark ? "☀" : "☾";
  themeToggle.querySelector(".theme-label").textContent = dark ? "Light mode" : "Dark mode";
  themeToggle.setAttribute("aria-label", dark ? "Switch to light mode" : "Switch to dark mode");
}

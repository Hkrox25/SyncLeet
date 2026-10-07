const DEFAULT_SETTINGS = {
  owner: "",
  repo: "",
  branch: "main",
  token: "",
  autoSync: true,
  includeReadme: true
};

const LANGUAGE_EXTENSIONS = {
  java: "java",
  python: "py",
  python3: "py",
  javascript: "js",
  typescript: "ts",
  cpp: "cpp",
  c: "c",
  csharp: "cs",
  "c++": "cpp",
  kotlin: "kt",
  rust: "rs",
  go: "go",
  ruby: "rb",
  swift: "swift",
  php: "php",
  scala: "scala",
  dart: "dart",
  shell: "sh",
  sql: "sql"
};

const syncingSubmissionIds = new Set();

chrome.runtime.onInstalled.addListener(async () => {
  const current = await chrome.storage.local.get(DEFAULT_SETTINGS);
  await chrome.storage.local.set({ ...DEFAULT_SETTINGS, ...current });
});

chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {
  if (message?.type === "acceptedSubmission") {
    if (!sender.url || !new URL(sender.url).hostname.endsWith("leetcode.com")) {
      sendResponse({ ok: false, error: "Submission messages must come from LeetCode." });
      return false;
    }
    syncSubmission(message.submission, { automatic: true })
      .then(sendResponse)
      .catch(async (error) => {
        await chrome.storage.local.set({ lastError: error.message });
        sendResponse({ ok: false, error: error.message });
      });
    return true;
  }

  if (message?.type === "testConnection") {
    testConnection()
      .then(sendResponse)
      .catch((error) => sendResponse({ ok: false, error: error.message }));
    return true;
  }

  if (message?.type === "getStatus") {
    getStatus().then(sendResponse);
    return true;
  }
});

async function getSettings() {
  return { ...DEFAULT_SETTINGS, ...(await chrome.storage.local.get(DEFAULT_SETTINGS)) };
}

async function getStatus() {
  const { lastSync, lastError } = await chrome.storage.local.get(["lastSync", "lastError"]);
  return { lastSync: lastSync || null, lastError: lastError || null };
}

async function testConnection() {
  const settings = await getSettings();
  validateSettings(settings);
  const response = await githubRequest(`/repos/${encodeURIComponent(settings.owner)}/${encodeURIComponent(settings.repo)}`);
  if (!response.ok) {
    throw new Error(await githubError(response));
  }
  return { ok: true, message: `Connected to ${settings.owner}/${settings.repo}` };
}

async function syncSubmission(submission, { automatic }) {
  const settings = await getSettings();
  if (automatic && !settings.autoSync) {
    return { ok: true, skipped: true };
  }
  validateSettings(settings);
  validateSubmission(submission);
  const submissionId = String(submission.id);
  if (syncingSubmissionIds.has(submissionId)) {
    return { ok: true, duplicate: true };
  }
  syncingSubmissionIds.add(submissionId);

  try {
    const seen = (await chrome.storage.local.get("syncedSubmissionIds")).syncedSubmissionIds || [];
    if (seen.includes(submissionId)) {
      return { ok: true, duplicate: true };
    }

    const problemFolder = problemDirectory(submission);
    const folder = `${difficultyFolder(submission.difficulty)}/${problemFolder}`;
    const extension = LANGUAGE_EXTENSIONS[String(submission.lang).toLowerCase()] || "txt";
    const path = `${folder}/solution.${extension}`;
    const content = `${submission.code.trim()}\n`;

    const existing = await githubRequest(
      `/repos/${encodeURIComponent(settings.owner)}/${encodeURIComponent(settings.repo)}/contents/${githubPath(path)}?ref=${encodeURIComponent(settings.branch)}`
    );
    let sha;
    if (existing.ok) {
      sha = (await existing.json()).sha;
    } else if (existing.status !== 404) {
      throw new Error(await githubError(existing));
    }

    const saved = await githubRequest(
      `/repos/${encodeURIComponent(settings.owner)}/${encodeURIComponent(settings.repo)}/contents/${githubPath(path)}`,
      {
        method: "PUT",
        body: JSON.stringify({
          message: `${sha ? "Update" : "Add"} ${submission.title} (${submission.lang})`,
          content: encodeBase64(content),
          branch: settings.branch,
          ...(sha ? { sha } : {})
        })
      }
    );
    if (!saved.ok) {
      throw new Error(await githubError(saved));
    }

    if (settings.includeReadme) {
      await syncReadme(settings, folder, submission);
    }

    const nextSeen = [...seen, submissionId].slice(-500);
    await chrome.storage.local.set({
      syncedSubmissionIds: nextSeen,
      lastSync: { title: submission.title, path, at: new Date().toISOString() },
      lastError: null
    });
    return { ok: true, path };
  } finally {
    syncingSubmissionIds.delete(submissionId);
  }
}

async function syncReadme(settings, folder, submission) {
  const path = `${folder}/README.md`;
  const text = `# ${submission.title}\n\n` +
    `${submission.questionFrontendId ? `- **Problem number:** ${submission.questionFrontendId}\n` : ""}` +
    `- **Difficulty:** ${submission.difficulty || "Unknown"}\n` +
    `- **Language:** ${submission.lang}\n` +
    `- **LeetCode:** https://leetcode.com/problems/${encodeURIComponent(submission.titleSlug || slugify(submission.title))}/\n` +
    `- **Accepted:** ${submission.timestamp || new Date().toISOString()}\n`;
  const existing = await githubRequest(
    `/repos/${encodeURIComponent(settings.owner)}/${encodeURIComponent(settings.repo)}/contents/${githubPath(path)}?ref=${encodeURIComponent(settings.branch)}`
  );
  let sha;
  if (existing.ok) {
    sha = (await existing.json()).sha;
  } else if (existing.status !== 404) {
    throw new Error(await githubError(existing));
  }
  const saved = await githubRequest(
    `/repos/${encodeURIComponent(settings.owner)}/${encodeURIComponent(settings.repo)}/contents/${githubPath(path)}`,
    {
      method: "PUT",
      body: JSON.stringify({
        message: `${sha ? "Update" : "Add"} metadata for ${submission.title}`,
        content: encodeBase64(text),
        branch: settings.branch,
        ...(sha ? { sha } : {})
      })
    }
  );
  if (!saved.ok) throw new Error(await githubError(saved));
}

async function githubRequest(path, options = {}) {
  const settings = await getSettings();
  return fetch(`https://api.github.com${path}`, {
    ...options,
    headers: {
      Accept: "application/vnd.github+json",
      "X-GitHub-Api-Version": "2022-11-28",
      Authorization: `Bearer ${settings.token}`,
      ...(options.headers || {})
    }
  });
}

async function githubError(response) {
  let detail = "";
  try {
    const data = await response.json();
    detail = data.message || "";
  } catch {
    // Use the HTTP status when GitHub does not return JSON.
  }
  return detail || `GitHub request failed (${response.status})`;
}

function validateSettings(settings) {
  if (!/^[A-Za-z0-9](?:[A-Za-z0-9-]{0,38}[A-Za-z0-9])?$/.test(settings.owner)) {
    throw new Error("Enter a valid GitHub owner.");
  }
  if (!/^[A-Za-z0-9_.-]{1,100}$/.test(settings.repo)) {
    throw new Error("Enter a valid GitHub repository.");
  }
  if (!/^[A-Za-z0-9._/-]{1,255}$/.test(settings.branch) || settings.branch.includes("..")) {
    throw new Error("Enter a valid Git branch.");
  }
  if (!settings.token || settings.token.length < 20) {
    throw new Error("Enter a fine-grained GitHub token.");
  }
}

function validateSubmission(submission) {
  if (!Number.isInteger(Number(submission.id)) || !submission.title || !submission.code || !submission.lang) {
    throw new Error("The accepted submission data is incomplete.");
  }
}

function difficultyFolder(value) {
  const normalized = String(value || "unknown").toLowerCase();
  return ["easy", "medium", "hard"].includes(normalized) ? normalized : "unknown";
}

function slugify(value) {
  return String(value || "problem")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-|-$/g, "")
    .slice(0, 100) || "problem";
}

function problemDirectory(submission) {
  const slug = slugify(submission.titleSlug || submission.title);
  const number = String(submission.questionFrontendId || "").trim();
  return /^\d+$/.test(number) ? `${number}-${slug}` : slug;
}

function githubPath(value) {
  return value.split("/").map(encodeURIComponent).join("/");
}

function encodeBase64(value) {
  const bytes = new TextEncoder().encode(value);
  let binary = "";
  for (const byte of bytes) binary += String.fromCharCode(byte);
  return btoa(binary);
}

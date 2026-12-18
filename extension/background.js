const DEFAULT_SETTINGS = {
  owner: "",
  repo: "",
  branch: "main",
  token: "",
  autoSync: true,
  includeReadme: true,
  organization: "difficulty"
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

const syncingSubmissionIds = new Map();

chrome.runtime.onInstalled.addListener(async () => {
  const current = await chrome.storage.local.get(DEFAULT_SETTINGS);
  await chrome.storage.local.set({ ...DEFAULT_SETTINGS, ...current });
});

chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {
  if (message?.type === "leetcodeGraphql") {
    if (!isLeetCodeUrl(sender.url)) {
      sendResponse({ error: "LeetCode requests must come from LeetCode." });
      return false;
    }
    leetCodeGraphql(message, sender.tab?.id)
      .then(sendResponse)
      .catch((error) => sendResponse({ error: error.message }));
    return true;
  }

  if (message?.type === "acceptedSubmission") {
    if (!isLeetCodeUrl(sender.url)) {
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

function isLeetCodeUrl(value) {
  if (typeof value !== "string") return false;
  try {
    return new URL(value).origin === "https://leetcode.com";
  } catch {
    return false;
  }
}

async function getSettings() {
  return { ...DEFAULT_SETTINGS, ...(await chrome.storage.local.get(DEFAULT_SETTINGS)) };
}

async function leetCodeGraphql({ query, variables, csrfToken }, tabId) {
  if (typeof query !== "string" || query.length > 10000) {
    throw new Error("Invalid LeetCode GraphQL query.");
  }
  if (typeof csrfToken !== "string" || csrfToken.length > 500) {
    throw new Error("Invalid LeetCode CSRF token.");
  }
  if (!Number.isInteger(tabId)) {
    throw new Error("The LeetCode tab is no longer available.");
  }

  const [execution] = await chrome.scripting.executeScript({
    target: { tabId },
    world: "MAIN",
    func: async ({ query, variables, csrfToken }) => {
      const response = await fetch("/graphql/", {
        method: "POST",
        credentials: "same-origin",
        headers: {
          "Content-Type": "application/json",
          Accept: "application/json",
          ...(csrfToken ? { "X-CSRFToken": csrfToken } : {})
        },
        body: JSON.stringify({ query, variables })
      });

      let result;
      try {
        result = await response.json();
      } catch {
        return {
          ok: false,
          status: response.status,
          result: { message: "LeetCode returned an invalid response." }
        };
      }
      return { ok: response.ok, status: response.status, result };
    },
    args: [{ query, variables, csrfToken }]
  });
  if (execution?.error) {
    throw new Error(execution.error.message || "The LeetCode page request failed.");
  }
  if (!execution?.result) {
    throw new Error("LeetCode did not return a GraphQL response.");
  }
  return execution.result;
}

async function getStatus() {
  const { lastSync, lastError, historyProgress } = await chrome.storage.local.get([
    "lastSync",
    "lastError",
    "historyProgress"
  ]);
  return {
    lastSync: lastSync || null,
    lastError: lastError || null,
    historyProgress: historyProgress || null
  };
}

async function testConnection() {
  const settings = await getSettings();
  validateSettings(settings);
  const response = await githubRequest(
    `/repos/${encodeURIComponent(settings.owner)}/${encodeURIComponent(settings.repo)}`,
    {},
    settings
  );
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
  if (syncingSubmissionIds.has(submissionId)) return syncingSubmissionIds.get(submissionId);

  const syncing = performSubmissionSync(settings, submission, submissionId);
  syncingSubmissionIds.set(submissionId, syncing);
  try {
    return await syncing;
  } finally {
    if (syncingSubmissionIds.get(submissionId) === syncing) syncingSubmissionIds.delete(submissionId);
  }
}

async function performSubmissionSync(settings, submission, submissionId) {
  const seen = (await chrome.storage.local.get("syncedSubmissionIds")).syncedSubmissionIds || [];
  if (seen.includes(submissionId)) {
    return { ok: true, duplicate: true };
  }

  const folder = submissionDirectory(settings, submission);
  const extension = LANGUAGE_EXTENSIONS[String(submission.lang).toLowerCase()] || "txt";
  const content = `${submission.code.trim()}\n`;
  const fingerprint = await solutionFingerprint(content, submission.lang);
  const basePath = `${folder}/solution.${extension}`;
  const baseFile = await getGitHubFile(settings, basePath);
  let path = basePath;
  let existing;

  if (baseFile) {
    if (await solutionFingerprint(decodeGitHubContent(baseFile), submission.lang) === fingerprint) {
      if (settings.includeReadme) await syncReadme(settings, folder, submission);
      await markSubmissionSynced(submission, basePath, seen);
      return { ok: true, duplicate: true, path: basePath };
    }

    path = `${folder}/solution-v2-${fingerprint.slice(0, 16)}.${extension}`;
    existing = await getGitHubFile(settings, path);
    if (existing && await solutionFingerprint(decodeGitHubContent(existing), submission.lang) !== fingerprint) {
      path = `${folder}/solution-v2-${fingerprint}.${extension}`;
      existing = await getGitHubFile(settings, path);
    }
    if (existing) {
      if (await solutionFingerprint(decodeGitHubContent(existing), submission.lang) !== fingerprint) {
        throw new Error("A solution fingerprint collision prevented saving this approach.");
      }
      if (settings.includeReadme) await syncReadme(settings, folder, submission);
      await markSubmissionSynced(submission, path, seen);
      return { ok: true, duplicate: true, path };
    }
  }

  await writeGitHubFile(
    settings,
    path,
    content,
    `${existing ? "Update" : "Add"} ${submission.title} (${submission.lang})`,
    existing
  );

  if (settings.includeReadme) {
    await syncReadme(settings, folder, submission);
  }

  await markSubmissionSynced(submission, path, seen);
  return { ok: true, path };
}

async function markSubmissionSynced(submission, path, seen) {
  const submissionId = String(submission.id);
  await chrome.storage.local.set({
    syncedSubmissionIds: seen.includes(submissionId) ? seen : [...seen, submissionId].slice(-500),
    lastSync: { title: submission.title, path, at: new Date().toISOString() },
    lastError: null
  });
}

async function syncReadme(settings, folder, submission) {
  const path = `${folder}/README.md`;
  const text = `# ${submission.title}\n\n` +
    `${submission.questionFrontendId ? `- **Problem number:** ${submission.questionFrontendId}\n` : ""}` +
    `- **Difficulty:** ${submission.difficulty || "Unknown"}\n` +
    `- **Language:** ${submission.lang}\n` +
    `- **LeetCode:** https://leetcode.com/problems/${encodeURIComponent(submission.titleSlug || slugify(submission.title))}/\n` +
    `- **Accepted:** ${submission.timestamp || new Date().toISOString()}\n`;
  const existing = await getGitHubFile(settings, path);
  if (existing && decodeGitHubContent(existing) === text) return;
  await writeGitHubFile(
    settings,
    path,
    text,
    `${existing ? "Update" : "Add"} metadata for ${submission.title}`,
    existing
  );
}

async function getGitHubFile(settings, path) {
  const response = await githubRequest(
    `/repos/${encodeURIComponent(settings.owner)}/${encodeURIComponent(settings.repo)}/contents/${githubPath(path)}?ref=${encodeURIComponent(settings.branch)}`,
    {},
    settings
  );
  if (response.status === 404) return null;
  if (!response.ok) throw new Error(await githubError(response));
  return response.json();
}

function decodeGitHubContent(file) {
  if (file.encoding !== "base64" || typeof file.content !== "string") {
    throw new Error("GitHub did not return readable file content.");
  }
  const binary = atob(file.content.replace(/\s/g, ""));
  const bytes = Uint8Array.from(binary, (character) => character.charCodeAt(0));
  return new TextDecoder().decode(bytes);
}

async function writeGitHubFile(settings, path, content, message, existing) {
  const response = await githubRequest(
    `/repos/${encodeURIComponent(settings.owner)}/${encodeURIComponent(settings.repo)}/contents/${githubPath(path)}`,
    {
      method: "PUT",
      body: JSON.stringify({
        message,
        content: encodeBase64(content),
        branch: settings.branch,
        ...(existing ? { sha: existing.sha } : {})
      })
    },
    settings
  );
  if (!response.ok) throw new Error(await githubError(response));
}

async function githubRequest(path, options = {}, settings = null) {
  const requestSettings = settings || await getSettings();
  return fetch(`https://api.github.com${path}`, {
    ...options,
    headers: {
      Accept: "application/vnd.github+json",
      "X-GitHub-Api-Version": "2022-11-28",
      Authorization: `Bearer ${requestSettings.token}`,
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
  if (!["difficulty", "language"].includes(settings.organization)) {
    throw new Error("Choose a supported file organization.");
  }
}

function validateSubmission(submission) {
  if (!submission || typeof submission !== "object" ||
      !Number.isInteger(Number(submission.id)) || !submission.title || !submission.code || !submission.lang) {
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

function submissionDirectory(settings, submission) {
  const problem = problemDirectory(submission);
  const difficulty = difficultyFolder(submission.difficulty);
  if (settings.organization === "language") {
    return `${slugify(submission.lang)}/${difficulty}/${problem}`;
  }
  return `${difficulty}/${problem}`;
}

function githubPath(value) {
  return value.split("/").map(encodeURIComponent).join("/");
}

const CODE_KEYWORDS = new Set(
  "if else elif for while do switch case default break continue return yield throw try catch finally class struct enum interface extends implements import from as namespace using new delete this self super static const let var function def lambda async await public private protected internal virtual override abstract void null none nil true false and or not in is instanceof typeof sizeof auto int long short byte char bool boolean float double unsigned signed".split(" ")
);
const SLASH_COMMENT_LANGUAGES = new Set([
  "java", "javascript", "typescript", "cpp", "c++", "c", "csharp", "kotlin",
  "rust", "go", "php", "scala", "dart", "swift"
]);
const HASH_COMMENT_LANGUAGES = new Set(["python", "python3", "ruby", "shell", "sh"]);
const CODE_OPERATORS = [
  ">>>=", "===", "!==", "**=", ">>=", "<<=", ">>>", "=>", "->", "::", "==", "!=",
  "<=", ">=", "&&", "||", "++", "--", "+=", "-=", "*=", "/=", "%=", "**", "<<", ">>",
  "&=", "|=", "^=", "??", "?.", "...", "//"
];

async function solutionFingerprint(code, language) {
  const canonical = canonicalizeSolution(code, language);
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(canonical));
  return Array.from(new Uint8Array(digest), (byte) => byte.toString(16).padStart(2, "0")).join("");
}

function canonicalizeSolution(code, language) {
  const source = String(code).replace(/\r\n?/g, "\n");
  const normalizedLanguage = String(language || "").toLowerCase();
  const tokens = [];
  const identifierNames = new Map();
  let index = 0;

  while (index < source.length) {
    const character = source[index];
    if (/\s/.test(character)) {
      index++;
      continue;
    }
    if (source.startsWith("/*", index)) {
      const end = source.indexOf("*/", index + 2);
      index = end < 0 ? source.length : end + 2;
      continue;
    }
    if (SLASH_COMMENT_LANGUAGES.has(normalizedLanguage) && source.startsWith("//", index)) {
      index = skipLine(source, index + 2);
      continue;
    }
    if (normalizedLanguage === "sql" && source.startsWith("--", index)) {
      index = skipLine(source, index + 2);
      continue;
    }
    if (HASH_COMMENT_LANGUAGES.has(normalizedLanguage) && character === "#") {
      index = skipLine(source, index + 1);
      continue;
    }
    if (character === "'" || character === '"' || character === "`") {
      const start = index;
      index = skipQuoted(source, index, character);
      tokens.push(`literal:${source.slice(start, index)}`);
      continue;
    }
    if (/[A-Za-z_$]/.test(character)) {
      const start = index++;
      while (index < source.length && /[A-Za-z0-9_$]/.test(source[index])) index++;
      const identifier = source.slice(start, index);
      const lower = identifier.toLowerCase();
      const next = nextNonWhitespace(source, index);
      const previous = tokens[tokens.length - 1];
      if (CODE_KEYWORDS.has(lower)) {
        tokens.push(`keyword:${lower}`);
      } else if (next === "(" || previous === "." || previous === "->" || previous === "::") {
        tokens.push(`name:${identifier}`);
      } else {
        if (!identifierNames.has(identifier)) {
          identifierNames.set(identifier, `variable:${identifierNames.size}`);
        }
        tokens.push(identifierNames.get(identifier));
      }
      continue;
    }
    if (/[0-9]/.test(character)) {
      const start = index;
      index++;
      while (index < source.length && /[A-Za-z0-9_.]/.test(source[index])) index++;
      tokens.push(`literal:${source.slice(start, index)}`);
      continue;
    }
    const operator = CODE_OPERATORS.find((candidate) => source.startsWith(candidate, index));
    const token = operator || character;
    tokens.push(token);
    index += token.length;
  }

  return JSON.stringify(tokens);
}

function skipLine(source, index) {
  const end = source.indexOf("\n", index);
  return end < 0 ? source.length : end + 1;
}

function skipQuoted(source, index, quote) {
  const tripleQuoted = source.startsWith(quote.repeat(3), index);
  const delimiter = tripleQuoted ? quote.repeat(3) : quote;
  index += delimiter.length;
  while (index < source.length) {
    if (source[index] === "\\") {
      index += 2;
    } else if (source.startsWith(delimiter, index)) {
      return index + delimiter.length;
    } else {
      index++;
    }
  }
  return index;
}

function nextNonWhitespace(source, index) {
  while (index < source.length && /\s/.test(source[index])) index++;
  return source[index] || "";
}

function encodeBase64(value) {
  const bytes = new TextEncoder().encode(value);
  let binary = "";
  for (const byte of bytes) binary += String.fromCharCode(byte);
  return btoa(binary);
}

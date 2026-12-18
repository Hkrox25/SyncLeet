# SyncLeet

> **A security-first, ultra-lightweight LeetCode-to-GitHub repository syncer.**

SyncLeet is a lightweight Manifest V3 Chrome extension that pushes accepted LeetCode submissions into any GitHub repository you choose.

I built SyncLeet with data security as a top priority. Your solutions stay in your browser until they are sent directly to the GitHub repository you choose. There is no SyncLeet backend, no analytics pipeline, and no request for your LeetCode password. The extension is intentionally small, transparent, and easy to inspect.

## What users get

- **Your repository, your rules:** Sync directly to a GitHub repository you control.
- **Privacy first:** Use a fine-grained token limited to one repository.
- **Zero busywork:** Accepted solutions are organized automatically by difficulty and problem.
- **A record of growth:** Look back at old solutions and see how your thinking has evolved.

## Why choose SyncLeet over LeetSync?

LeetSync is a widely used solution for this workflow. SyncLeet follows the same useful idea while taking a deliberately different approach. The advantages below describe SyncLeet's design and current implementation; browser extensions can change over time, so review each project's permissions and privacy policy before choosing one.

- **Security-first by default:** SyncLeet is designed around a fine-grained token that can be limited to one repository.
- **No companion backend:** The extension has no SyncLeet server, database, analytics service, or account system. GitHub receives the solution directly from the browser.
- **Minimal permissions:** The extension requests local storage, scripting to run authenticated GraphQL requests in the LeetCode page, and access only to LeetCode and the GitHub API.
- **Lightweight and transparent:** There is no build system, framework, or runtime service to operate. The complete extension is small and straightforward to inspect.
- **Your repository, your structure:** Choose your GitHub owner, repository, branch, language organization, and optional metadata README behavior.
- **No LeetCode credentials:** SyncLeet relies on the authenticated LeetCode session already open in the browser and never asks for a LeetCode password.
- **Open and adaptable:** The source is available for inspection, self-hosting, and future improvements.

These are the reasons SyncLeet may be a better fit for users who prioritize privacy, minimalism, and control. LeetSync may still be the better choice for users who prefer its existing ecosystem, features, or distribution model.

## Setup and installation

### Prerequisites

- Google Chrome, Brave, or another Chromium-based browser
- A LeetCode account
- A GitHub repository where you can push solutions
- A fine-grained GitHub personal access token

### 1. Create a restricted GitHub token

1. Open **GitHub → Settings → Developer settings → Personal access tokens → Fine-grained tokens**.
2. Select **Generate new token**.
3. Give it a name such as `SyncLeet`.
4. Select your GitHub account as the resource owner.
5. Under **Repository access**, choose **Only select repositories** and select the repository you want SyncLeet to update.
6. Under **Repository permissions**, set **Contents** to **Read and write**.
7. Generate the token and copy it immediately. GitHub normally shows it only once.

Do not use a classic token, share the token, or commit it to a repository. If it is exposed, revoke it and create a replacement.

### 2. Load SyncLeet in Chrome or Brave

1. Clone or download this repository.
2. Open `chrome://extensions` in Chrome or `brave://extensions` in Brave.
3. Enable **Developer mode**.
4. Click **Load unpacked**.
5. Select the `extension` directory inside this project.
6. Pin SyncLeet from Chrome's Extensions menu for easy access.

### 3. Configure SyncLeet

1. Click the SyncLeet icon.
2. Select **Details**.
3. Scroll down and select **Extension options**.
4. Enter:
   - **GitHub owner:** your GitHub username or organization
   - **Repository:** the repository you selected for your solutions
   - **Branch:** usually `main`
   - **Fine-grained token:** the token created in step 1
5. Choose whether to enable automatic syncing and metadata README files.
6. Click **Save settings**.
7. Click **Test connection** and confirm that the repository connection succeeds.

### 4. Sync an accepted solution

1. Sign in to the intended LeetCode account.
2. Keep an authenticated LeetCode tab open. Reload it after enabling or reloading SyncLeet so the content script starts.
3. SyncLeet incrementally scans your submission history and pushes accepted solutions to GitHub, including submissions made while the extension was disabled or not installed.

No LeetCode username, password, cookie, or separate profile configuration is required. SyncLeet uses the currently authenticated LeetCode browser session.

Keep an authenticated LeetCode tab open while the initial history catch-up runs. Progress appears in the SyncLeet popup, and the scan resumes if the tab or extension is restarted.

The **File organization** setting controls the directory layout:

```text
Difficulty / problem:
<difficulty>/<problem-number>-<problem-slug>/solution.<language-extension>

Language / difficulty / problem:
<language>/<difficulty>/<problem-number>-<problem-slug>/solution.<language-extension>
```

The first distinct solution uses `solution.<language-extension>`. Further distinct approaches are saved as versioned files in the same directory. SyncLeet fingerprints normalized code (ignoring formatting, comments, and local variable names) to avoid adding the same solution again, including after reinstalling the extension. This is a source-structure heuristic: it cannot reliably determine that two substantially different programs are semantically the same algorithm.

Metadata is optionally written to the same directory as `README.md`.

For example:

```text
easy/1-two-sum/solution.java
easy/1-two-sum/README.md
```

Each generated problem README also includes the LeetCode problem number when it is available. If LeetCode does not return a number for a submission, SyncLeet falls back to the problem slug.

### After updating the extension

When you change any extension files, return to `chrome://extensions` and click the **Reload** button on SyncLeet before testing the changes.

## Security model

- No SyncLeet server, database, analytics, or LeetCode password is used.
- LeetCode requests use the existing authenticated page session and stay in the browser.
- The GitHub token is stored in Chrome extension storage and requests are sent only to `api.github.com`.
- The extension uses `storage`, `scripting` for same-origin LeetCode GraphQL requests, and host access to LeetCode and the GitHub API.
- Submission IDs and history-scan progress are remembered locally so catch-up can resume.
- Stable solution fingerprints prevent duplicate solution files in the selected GitHub repository.
- Only accepted submissions are sent to GitHub.

LeetCode can change its GraphQL schema or frontend behavior. If accepted submissions stop syncing, inspect the browser extension service-worker console for the current API response.

## Troubleshooting

- **Connection test fails:** verify the owner, repository, branch, and that the fine-grained token is restricted to the repository with `Contents: Read and write`.
- **History catch-up is not progressing:** keep an authenticated LeetCode tab open and check the popup for the current error or scan progress.
- **LeetCode request fails:** make sure you are signed in, allow LeetCode cookies, reload the SyncLeet extension, then reload the LeetCode tab. The extension service worker runs GraphQL requests in the LeetCode page context so its same-origin and CSRF checks succeed; returned errors are shown in the popup.
- **A solution is duplicated:** check that only one copy of SyncLeet is loaded in your browser's extensions page. Identical normalized code is deduplicated; semantically equivalent code with a different structure may be saved as another version.

## Before publishing

- Update the version in `extension/manifest.json` for each release.
- Review Chrome Web Store privacy disclosures.
- Test with a dedicated repository and a short-lived fine-grained token.
- Never commit tokens, screenshots containing tokens, or local browser profile data.

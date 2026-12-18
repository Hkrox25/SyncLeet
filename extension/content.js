const POLL_INTERVAL = 5000;
const HISTORY_PAGE_SIZE = 20;
const MAX_ACCEPTED_PER_POLL = 3;
const HISTORY_QUERY = `
  query SubmissionHistory($offset: Int!, $limit: Int!) {
    submissionList(offset: $offset, limit: $limit) {
      hasNext
      submissions {
        id
        title
        titleSlug
        lang
        timestamp
        statusDisplay
      }
    }
  }
`;
const DETAIL_QUERY = `
  query SubmissionDetail($submissionId: Int!) {
    submissionDetails(submissionId: $submissionId) {
      code
      lang
      question {
        title
        titleSlug
        difficulty
        questionFrontendId
      }
    }
  }
`;

let polling = false;
const processedSubmissionIds = new Set();

setInterval(checkForAcceptedSubmissions, POLL_INTERVAL);
checkForAcceptedSubmissions();

async function checkForAcceptedSubmissions() {
  if (polling || !isLeetCodePage()) return;
  polling = true;
  try {
    const stored = await chrome.storage.local.get([
      "autoSync",
      "historyScanOffset",
      "historyScanIndex",
      "historyScanBoundaryId",
      "historyScanTopId"
    ]);
    if (stored.autoSync === false) {
      if (stored.historyProgress && !stored.historyProgress.paused) {
        await chrome.storage.local.set({
          historyProgress: { ...stored.historyProgress, paused: true }
        });
      }
      return;
    }

    let offset = Number(stored.historyScanOffset) || 0;
    let index = Number(stored.historyScanIndex) || 0;
    const boundaryId = Number(stored.historyScanBoundaryId) || 0;
    let topId = Number(stored.historyScanTopId) || 0;
    if ((offset > 0 || index > 0) && topId > 0) {
      const headResponse = await leetCodeQuery(HISTORY_QUERY, { offset: 0, limit: 1 });
      const head = headResponse?.data?.submissionList?.submissions;
      if (!Array.isArray(head)) {
        throw new Error("LeetCode returned an unexpected submission-history response.");
      }
      const newestId = head.reduce(
        (maximum, submission) => Math.max(maximum, Number(submission.id) || 0),
        0
      );
      if (newestId > topId) {
        offset = 0;
        index = 0;
        topId = newestId;
      }
    }

    const response = await leetCodeQuery(HISTORY_QUERY, {
      offset,
      limit: HISTORY_PAGE_SIZE
    });
    const page = response?.data?.submissionList;
    if (!Array.isArray(page?.submissions) || typeof page.hasNext !== "boolean") {
      throw new Error("LeetCode returned an unexpected submission-history response.");
    }

    if (offset === 0 && !topId) {
      topId = page.submissions.reduce(
        (maximum, submission) => Math.max(maximum, Number(submission.id) || 0),
        boundaryId
      );
    }

    let reachedBoundary = false;
    let batchPaused = false;
    let processedThisPoll = 0;
    while (index < page.submissions.length) {
      const submission = page.submissions[index];
      const submissionId = String(submission.id);
      const numericId = Number(submission.id);
      if (boundaryId > 0 && numericId <= boundaryId) {
        reachedBoundary = true;
        break;
      }
      if (submission.statusDisplay === "Accepted" && !processedSubmissionIds.has(submissionId)) {
        const detail = await leetCodeQuery(DETAIL_QUERY, { submissionId: numericId });
        const submissionDetail = detail?.data?.submissionDetails;
        if (!submissionDetail?.code) {
          throw new Error(`LeetCode did not return code for accepted submission ${submissionId}.`);
        }
        const question = submissionDetail.question || {};
        const result = await chrome.runtime.sendMessage({
          type: "acceptedSubmission",
          submission: {
            ...submission,
            ...question,
            code: submissionDetail.code,
            timestamp: submission.timestamp
              ? new Date(Number(submission.timestamp) * 1000).toISOString()
              : new Date().toISOString()
          }
        });
        if (result?.skipped) {
          await chrome.storage.local.set({
              historyScanOffset: offset,
              historyScanIndex: index,
              historyScanBoundaryId: boundaryId,
              historyScanTopId: topId,
              historyProgress: { scanned: offset + index, paused: true }
          });
          return;
        }
        if (!result?.ok) {
          throw new Error(result?.error || "The SyncLeet service did not confirm the submission.");
        }

        processedSubmissionIds.add(submissionId);
        if (processedSubmissionIds.size > 500) {
          processedSubmissionIds.delete(processedSubmissionIds.values().next().value);
        }
        processedThisPoll++;
      }
      index++;
      if (processedThisPoll >= MAX_ACCEPTED_PER_POLL && index < page.submissions.length) {
        batchPaused = true;
        break;
      }
    }

    if (batchPaused) {
      await chrome.storage.local.set({
        historyScanOffset: offset,
        historyScanIndex: index,
        historyScanBoundaryId: boundaryId,
        historyScanTopId: topId,
        historyProgress: { scanned: offset + index, paused: false }
      });
    } else if (reachedBoundary || !page.hasNext || page.submissions.length === 0) {
      const completedBoundary = topId || boundaryId;
      await chrome.storage.local.set({
        historyScanOffset: 0,
        historyScanIndex: 0,
        historyScanBoundaryId: completedBoundary,
        historyScanTopId: null,
        historyProgress: null,
        lastError: null
      });
    } else {
      const nextOffset = offset + page.submissions.length;
      await chrome.storage.local.set({
        historyScanOffset: nextOffset,
        historyScanIndex: 0,
        historyScanBoundaryId: boundaryId,
        historyScanTopId: topId,
        historyProgress: { scanned: nextOffset, paused: false }
      });
    }
  } catch (error) {
    if (error?.message?.includes("Extension context invalidated")) return;
    await chrome.storage.local.set({ lastError: error.message });
    console.warn("SyncLeet could not inspect submission history:", error.message);
  } finally {
    polling = false;
  }
}

function isLeetCodePage() {
  const hostname = location.hostname;
  return hostname === "leetcode.com" || hostname.endsWith(".leetcode.com");
}

async function leetCodeQuery(query, variables = {}) {
  const csrfToken = getCsrfToken();
  const headers = {
    "Content-Type": "application/json",
    Accept: "application/json"
  };
  if (csrfToken) headers["X-CSRFToken"] = csrfToken;

  const response = await fetch("https://leetcode.com/graphql", {
    method: "POST",
    credentials: "include",
    headers,
    body: JSON.stringify({ query, variables })
  });

  let result;
  try {
    result = await response.json();
  } catch {
    if (!response.ok) throw new Error(`LeetCode request failed (${response.status})`);
    throw new Error("LeetCode returned an invalid response.");
  }
  if (!result || typeof result !== "object") {
    throw new Error("LeetCode returned an unexpected response.");
  }
  if (!response.ok) {
    const detail = Array.isArray(result?.errors)
      ? result.errors.map((item) => item?.message).filter(Boolean).join("; ")
      : result?.message;
    throw new Error(`LeetCode request failed (${response.status})${detail ? `: ${detail.slice(0, 200)}` : ""}`);
  }
  if (result.errors?.length) throw new Error(result.errors[0].message);
  return result;
}

function getCsrfToken() {
  const cookie = document.cookie.split(";").map((value) => value.trim())
    .find((value) => value.startsWith("csrftoken="));
  return cookie ? cookie.slice("csrftoken=".length) : "";
}

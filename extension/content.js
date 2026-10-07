const POLL_INTERVAL = 5000;
const QUERY = `
  query RecentAccepted {
    recentAcSubmissionList(limit: 10) {
      id
      title
      titleSlug
      lang
      timestamp
      statusDisplay
      difficulty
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

setInterval(checkForAcceptedSubmissions, POLL_INTERVAL);
checkForAcceptedSubmissions();

async function checkForAcceptedSubmissions() {
  if (polling || !location.hostname.endsWith("leetcode.com")) return;
  polling = true;
  try {
    const response = await leetCodeQuery(QUERY);
    const submissions = response?.data?.recentAcSubmissionList || [];
    for (const submission of submissions.filter((item) => item.statusDisplay === "Accepted")) {
      const detail = await leetCodeQuery(DETAIL_QUERY, { submissionId: Number(submission.id) });
      const code = detail?.data?.submissionDetails?.code;
      if (!code) continue;
      const question = detail.data.submissionDetails.question || {};
      chrome.runtime.sendMessage({
        type: "acceptedSubmission",
        submission: {
          ...submission,
          ...question,
          code,
          timestamp: submission.timestamp
            ? new Date(Number(submission.timestamp) * 1000).toISOString()
            : new Date().toISOString()
        }
      });
    }
  } catch (error) {
    // Retry on the next poll without exposing cookies, source, or response bodies.
    console.warn("SyncLeet could not inspect recent submissions:", error.message);
  } finally {
    polling = false;
  }
}

async function leetCodeQuery(query, variables = {}) {
  const response = await fetch("https://leetcode.com/graphql", {
    method: "POST",
    credentials: "include",
    headers: {
      "Content-Type": "application/json",
      Accept: "application/json"
    },
    body: JSON.stringify({ query, variables })
  });
  if (!response.ok) throw new Error(`LeetCode request failed (${response.status})`);
  const result = await response.json();
  if (result.errors?.length) throw new Error(result.errors[0].message);
  return result;
}

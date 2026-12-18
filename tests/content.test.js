const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const test = require("node:test");
const vm = require("node:vm");

test("history scan requests the LanguageNode name and sends a language string", async () => {
  const messages = [];
  let resolveAccepted;
  const acceptedSubmission = new Promise((resolve) => {
    resolveAccepted = resolve;
  });
  const context = {
    chrome: {
      storage: {
        local: {
          get: async () => ({ autoSync: true }),
          set: async () => {}
        }
      },
      runtime: {
        sendMessage: async (message) => {
          messages.push(message);
          if (message.type === "acceptedSubmission") {
            resolveAccepted(message.submission);
            return { ok: true };
          }
          if (message.query.includes("SubmissionHistory")) {
            return {
              ok: true,
              result: {
                data: {
                  submissionList: {
                    hasNext: false,
                    submissions: [{
                      id: "123",
                      title: "Sort Colors",
                      titleSlug: "sort-colors",
                      lang: { name: "python3" },
                      timestamp: "1704067200",
                      statusDisplay: "Accepted"
                    }]
                  }
                }
              }
            };
          }
          return {
            ok: true,
            result: {
              data: {
                submissionDetails: {
                  code: "print('sorted')",
                  question: {
                    title: "Sort Colors",
                    titleSlug: "sort-colors",
                    difficulty: "Medium",
                    questionFrontendId: "75"
                  }
                }
              }
            }
          };
        }
      }
    },
    document: { cookie: "csrftoken=test-token;" },
    location: { hostname: "leetcode.com" },
    setInterval: () => {},
    console: { warn: () => {} }
  };
  const source = fs.readFileSync(
    path.join(__dirname, "..", "extension", "content.js"),
    "utf8"
  );
  vm.runInNewContext(
    `${source}\nglobalThis.testQueries = { HISTORY_QUERY, DETAIL_QUERY };`,
    context
  );

  const submission = await acceptedSubmission;
  assert.match(context.testQueries.HISTORY_QUERY, /lang\s*\{\s*name\s*\}/);
  assert.equal(submission.lang, "python3");
  assert.equal(submission.timestamp, "2024-01-01T00:00:00.000Z");
  assert.equal(messages.some((message) =>
    message.type === "leetcodeGraphql" && message.query.includes("SubmissionDetail")
  ), true);
});

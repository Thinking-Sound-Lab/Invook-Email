import assert from "node:assert/strict";
import { test } from "node:test";

import { ApplicationFailure } from "@temporalio/common";

import {
  GmailApiError,
  GOOGLE_REAUTHENTICATION_REQUIRED_ERROR_CODE,
} from "@invook/gmail";

import {
  classifyGmailWorkflowFailure,
  failGmailActivityForReconnect,
} from "./workflow-failure";

test("permanent Google authentication failure stops retries immediately", () => {
  const failure = classifyGmailWorkflowFailure(
    new GmailApiError("Google rejected the refresh token.", 400, "redacted", {
      path: "https://oauth2.googleapis.com/token",
      code: "invalid_grant",
    }),
    { attempt: 1, maxAttempts: 5 },
  );

  assert.deepEqual(failure, {
    isTerminal: true,
    isReconnectRequired: true,
    persistedMessage: GOOGLE_REAUTHENTICATION_REQUIRED_ERROR_CODE,
  });
});

test("transient Google provider failure remains retryable", () => {
  const failure = classifyGmailWorkflowFailure(
    new GmailApiError("Google is unavailable.", 503, "redacted"),
    { attempt: 1, maxAttempts: 5 },
  );

  assert.deepEqual(failure, {
    isTerminal: false,
    isReconnectRequired: false,
    persistedMessage: "Google is unavailable.",
  });
});

test("transient Google provider failure becomes terminal at the retry limit", () => {
  const failure = classifyGmailWorkflowFailure(
    new GmailApiError("Google is unavailable.", 503, "redacted"),
    { attempt: 5, maxAttempts: 5 },
  );

  assert.equal(failure.isTerminal, true);
  assert.equal(failure.isReconnectRequired, false);
});

test("revoked grants persist reconnect before the Activity becomes non-retryable", async () => {
  const marked: Array<{ accountId: string; errorCode: string }> = [];

  await assert.rejects(
    () =>
      failGmailActivityForReconnect("11111111-1111-4111-8111-111111111111", {
        markReconnect: async (input) => {
          marked.push(input);
          return true;
        },
      }),
    (error: unknown) => {
      assert.ok(error instanceof ApplicationFailure);
      assert.equal(error.type, "GmailReconnectRequired");
      assert.equal(error.nonRetryable, true);
      assert.equal(error.message, "gmail_reconnect_required");
      return true;
    },
  );

  assert.deepEqual(marked, [
    {
      accountId: "11111111-1111-4111-8111-111111111111",
      errorCode: GOOGLE_REAUTHENTICATION_REQUIRED_ERROR_CODE,
    },
  ]);
});

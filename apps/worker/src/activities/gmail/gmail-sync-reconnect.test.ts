import assert from "node:assert/strict";
import { test } from "node:test";

import { ApplicationFailure } from "@temporalio/common";

import {
  GmailApiError,
  GOOGLE_REAUTHENTICATION_REQUIRED_ERROR_CODE,
} from "@invook/gmail";

import { runWithGmailSyncReconnect } from "./gmail-sync-reconnect";

function googleRefreshRejected(): GmailApiError {
  return new GmailApiError("Google rejected the refresh token.", 400, "redacted", {
    path: "https://oauth2.googleapis.com/token",
    code: "invalid_grant",
  });
}

test("a revoked Google grant persists reconnect and stops Gmail sync retries", async () => {
  const marked: Array<{ accountId: string; errorCode: string }> = [];
  await assert.rejects(
    () =>
      runWithGmailSyncReconnect(
        "account-1",
        async () => {
          throw googleRefreshRejected();
        },
        async (input) => {
          marked.push(input);
          return true;
        },
      ),
    (error: unknown) => {
      assert.equal(error instanceof ApplicationFailure, true);
      const failure = error as ApplicationFailure;
      assert.equal(failure.type, "GmailReconnectRequired");
      assert.equal(failure.nonRetryable, true);
      return true;
    },
  );
  assert.deepEqual(marked, [
    {
      accountId: "account-1",
      errorCode: GOOGLE_REAUTHENTICATION_REQUIRED_ERROR_CODE,
    },
  ]);
});

test("a Gmail 401 during mailbox listing persists reconnect", async () => {
  const marked: Array<{ accountId: string; errorCode: string }> = [];
  await assert.rejects(
    () =>
      runWithGmailSyncReconnect(
        "account-1",
        async () => {
          throw new GmailApiError("Gmail listing failed with status 401.", 401, "redacted");
        },
        async (input) => {
          marked.push(input);
          return true;
        },
      ),
    (error: unknown) =>
      error instanceof ApplicationFailure && error.type === "GmailReconnectRequired",
  );
  assert.equal(marked.length, 1);
});

test("a transient Gmail failure stays retryable and does not mark reconnect", async () => {
  const marked: Array<{ accountId: string; errorCode: string }> = [];
  const transient = new GmailApiError("Gmail is unavailable.", 503, "redacted");
  await assert.rejects(
    () =>
      runWithGmailSyncReconnect(
        "account-1",
        async () => {
          throw transient;
        },
        async (input) => {
          marked.push(input);
          return true;
        },
      ),
    (error: unknown) => error === transient,
  );
  assert.deepEqual(marked, []);
});

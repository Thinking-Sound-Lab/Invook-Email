import assert from "node:assert/strict";
import test from "node:test";

import { shouldRelocateGmailMessage } from "./gmail-message-relocation";

test("a message stays put when Gmail still names the stored thread", () => {
  assert.equal(
    shouldRelocateGmailMessage({
      storedProviderThreadId: "thread-a",
      incomingProviderThreadId: "thread-a",
      incomingHistoryId: "200",
      storedHistoryId: "100",
    }),
    false,
  );
});

test("a newer Gmail snapshot moves a message that changed threads", () => {
  assert.equal(
    shouldRelocateGmailMessage({
      storedProviderThreadId: "thread-a",
      incomingProviderThreadId: "thread-b",
      incomingHistoryId: "200",
      storedHistoryId: "100",
    }),
    true,
  );
});

test("a stale snapshot does not move a message back to its old thread", () => {
  assert.equal(
    shouldRelocateGmailMessage({
      storedProviderThreadId: "thread-b",
      incomingProviderThreadId: "thread-a",
      incomingHistoryId: "100",
      storedHistoryId: "200",
    }),
    false,
  );
});

test("a rethread without history IDs still moves to the fetched thread", () => {
  assert.equal(
    shouldRelocateGmailMessage({
      storedProviderThreadId: "thread-a",
      incomingProviderThreadId: "thread-b",
      incomingHistoryId: null,
      storedHistoryId: "100",
    }),
    true,
  );
});

import assert from "node:assert/strict";
import test from "node:test";

import { GmailApiError } from "@invook/gmail";

import { listRepairOrphanMessageIdsToDelete } from "./repair-orphan-messages";

test("repair finalize keeps Gmail-present mail missing from the discovered set", async () => {
  const lookedUp: string[] = [];
  const goneMessageIds = await listRepairOrphanMessageIdsToDelete({
    storedMessageIds: ["kept-on-listed-thread", "still-at-gmail", "gone-at-gmail"],
    discoveredProviderMessageIds: new Set(["kept-on-listed-thread"]),
    concurrency: 2,
    lookupGmailMessage: async (providerMessageId) => {
      lookedUp.push(providerMessageId);
      if (providerMessageId === "gone-at-gmail") {
        throw new GmailApiError("Not Found", 404, "not found");
      }
    },
  });

  assert.deepEqual(lookedUp, ["still-at-gmail", "gone-at-gmail"]);
  assert.deepEqual(goneMessageIds, ["gone-at-gmail"]);
});

test("repair finalize does not treat a Gmail outage as a deleted message", async () => {
  await assert.rejects(
    () =>
      listRepairOrphanMessageIdsToDelete({
        storedMessageIds: ["still-at-gmail"],
        discoveredProviderMessageIds: new Set(),
        concurrency: 1,
        lookupGmailMessage: async () => {
          throw new GmailApiError("Gmail unavailable", 503, "unavailable");
        },
      }),
    /Gmail unavailable/,
  );
});

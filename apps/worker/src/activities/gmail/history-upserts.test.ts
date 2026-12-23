import assert from "node:assert/strict";
import test from "node:test";

import { planHistoryUpsertFetches } from "./history-upserts";

test("unknown history threads are fetched in full so skipped conversations are backfilled", () => {
  assert.deepEqual(
    planHistoryUpsertFetches({
      upserts: [
        { messageId: "reply", threadId: "skipped-thread" },
        { messageId: "second-reply", threadId: "skipped-thread" },
        { messageId: "known-reply", threadId: "stored-thread" },
      ],
      storedProviderThreadIds: ["stored-thread"],
    }),
    {
      fullThreadIds: ["skipped-thread"],
      messageIds: ["known-reply"],
    },
  );
});

test("upserts without a thread id stay on the per-message fetch", () => {
  assert.deepEqual(
    planHistoryUpsertFetches({
      upserts: [{ messageId: "orphan", threadId: "   " }],
      storedProviderThreadIds: [],
    }),
    {
      fullThreadIds: [],
      messageIds: ["orphan"],
    },
  );
});

test("unknown threads keep first-seen order and leave stored threads on the message path", () => {
  assert.deepEqual(
    planHistoryUpsertFetches({
      upserts: [
        { messageId: "new-one", threadId: "thread-a" },
        { messageId: "stored-one", threadId: "thread-b" },
        { messageId: "new-two", threadId: "thread-c" },
      ],
      storedProviderThreadIds: new Set(["thread-b"]),
    }),
    {
      fullThreadIds: ["thread-a", "thread-c"],
      messageIds: ["stored-one"],
    },
  );
});

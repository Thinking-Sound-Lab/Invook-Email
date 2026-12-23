/**
 * `threads.list` is not a mailbox snapshot. A thread that receives mail during
 * the walk can jump onto an already-ingested page and never appear on a later
 * one. History then reports only the new message, whose older siblings predate
 * the run baseline.
 *
 * Fetch the full Gmail thread when an upsert names a thread the replica does
 * not yet store. Known threads keep the per-message fetch.
 */
export function planHistoryUpsertFetches(input: {
  upserts: Array<{ messageId: string; threadId: string }>;
  storedProviderThreadIds: Iterable<string>;
}): {
  fullThreadIds: string[];
  messageIds: string[];
} {
  const storedProviderThreadIds = new Set(input.storedProviderThreadIds);
  const fullThreadIds: string[] = [];
  const seenFullThreadIds = new Set<string>();
  const messageIds: string[] = [];

  for (const upsert of input.upserts) {
    const threadId = upsert.threadId.trim();
    if (threadId && !storedProviderThreadIds.has(threadId)) {
      if (!seenFullThreadIds.has(threadId)) {
        seenFullThreadIds.add(threadId);
        fullThreadIds.push(threadId);
      }
      continue;
    }
    messageIds.push(upsert.messageId);
  }

  return { fullThreadIds, messageIds };
}

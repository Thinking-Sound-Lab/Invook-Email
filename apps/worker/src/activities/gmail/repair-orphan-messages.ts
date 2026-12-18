import { GmailApiError } from "@invook/gmail";

/**
 * Repair finalize may only drop replica messages that Gmail itself no longer
 * has. Incremental history cannot report deletions that predate the repair
 * baseline, so the run's discovered threads are a candidate filter — not
 * provider truth.
 *
 * A later reply can move a still-present thread onto an already ingested
 * `threads.list` page, and live catch-up can store mail on threads this run
 * never listed. History replay from the repair baseline cannot resurrect the
 * pre-baseline messages on those threads, so a present Gmail message must be
 * kept even when its thread is missing from `gmail_sync_items`.
 */
export async function listRepairOrphanMessageIdsToDelete(input: {
  storedMessageIds: readonly string[];
  discoveredProviderMessageIds: ReadonlySet<string>;
  concurrency: number;
  lookupGmailMessage: (providerMessageId: string) => Promise<void>;
}): Promise<string[]> {
  if (!Number.isInteger(input.concurrency) || input.concurrency < 1) {
    throw new Error(
      "Repair orphan lookup concurrency must be a positive integer.",
    );
  }

  const candidates = input.storedMessageIds.filter(
    (providerMessageId) =>
      !input.discoveredProviderMessageIds.has(providerMessageId),
  );
  const goneMessageIds: string[] = [];

  for (let start = 0; start < candidates.length; start += input.concurrency) {
    const batch = candidates.slice(start, start + input.concurrency);
    const results = await Promise.all(
      batch.map(async (providerMessageId) => {
        try {
          await input.lookupGmailMessage(providerMessageId);
          return null;
        } catch (error) {
          if (error instanceof GmailApiError && error.status === 404) {
            return providerMessageId;
          }
          throw error;
        }
      }),
    );
    for (const providerMessageId of results) {
      if (providerMessageId) goneMessageIds.push(providerMessageId);
    }
  }

  return goneMessageIds;
}

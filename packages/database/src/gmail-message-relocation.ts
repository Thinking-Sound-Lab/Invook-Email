import { isOlderGmailHistoryId } from "./gmail-history-id";

/**
 * Gmail message IDs are stable per mailbox; thread IDs are not. Splitting or
 * merging a conversation fetches the same message under a new thread id. The
 * replica must move that row instead of inserting a second copy. A strictly
 * older history ID is a stale snapshot of the previous thread and must not
 * steal the message back.
 */
export function shouldRelocateGmailMessage(input: {
  storedProviderThreadId: string;
  incomingProviderThreadId: string;
  incomingHistoryId: string | null | undefined;
  storedHistoryId: string | null | undefined;
}): boolean {
  if (input.storedProviderThreadId === input.incomingProviderThreadId) {
    return false;
  }
  return !isOlderGmailHistoryId(
    input.incomingHistoryId,
    input.storedHistoryId,
  );
}

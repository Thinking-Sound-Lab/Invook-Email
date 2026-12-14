/**
 * Gmail history IDs are unsigned integers encoded as decimal strings. A
 * snapshot is older only when both IDs are present and the incoming value is
 * strictly less; a missing ID is treated as current so an incomplete record
 * cannot freeze a later fetch.
 */
export function isOlderGmailHistoryId(
  incomingHistoryId: string | null | undefined,
  storedHistoryId: string | null | undefined,
): boolean {
  if (!incomingHistoryId || !storedHistoryId) return false;
  return BigInt(incomingHistoryId) < BigInt(storedHistoryId);
}

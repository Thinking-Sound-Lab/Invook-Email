/** RFC 822 Message-ID Invook writes into Gmail drafts it creates or updates. */
export function composeOperationMessageId(operationId: string): string {
  return `invook-compose-${operationId}@invook.invalid`;
}

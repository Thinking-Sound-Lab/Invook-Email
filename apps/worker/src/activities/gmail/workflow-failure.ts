import { ApplicationFailure } from "@temporalio/common";

import { markGmailAccountReconnectRequired } from "@invook/database";
import {
  GOOGLE_REAUTHENTICATION_REQUIRED_ERROR_CODE,
  isGoogleReauthenticationRequired,
} from "@invook/gmail";

export type GmailWorkflowFailure = {
  isTerminal: boolean;
  isReconnectRequired: boolean;
  persistedMessage: string;
};

/**
 * Persists reconnect before the Activity fails so the account stops looking
 * connected after Temporal records a non-retryable grant failure.
 */
export async function failGmailActivityForReconnect(
  accountId: string,
  options?: {
    markReconnect?: typeof markGmailAccountReconnectRequired;
  },
): Promise<never> {
  const markReconnect =
    options?.markReconnect ?? markGmailAccountReconnectRequired;
  await markReconnect({
    accountId,
    errorCode: GOOGLE_REAUTHENTICATION_REQUIRED_ERROR_CODE,
  });
  throw ApplicationFailure.nonRetryable(
    "gmail_reconnect_required",
    "GmailReconnectRequired",
  );
}

export function classifyGmailWorkflowFailure(
  error: unknown,
  input: { attempt: number; maxAttempts: number },
): GmailWorkflowFailure {
  const isReconnectRequired = isGoogleReauthenticationRequired(error);
  return {
    isTerminal: isReconnectRequired || input.attempt >= input.maxAttempts,
    isReconnectRequired,
    persistedMessage: isReconnectRequired
      ? GOOGLE_REAUTHENTICATION_REQUIRED_ERROR_CODE
      : error instanceof Error
        ? error.message
        : "Unknown worker failure",
  };
}

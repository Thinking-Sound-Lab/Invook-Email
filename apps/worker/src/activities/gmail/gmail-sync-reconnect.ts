/**
 * Initial and repair sync Activities are not workflow steps, so a revoked
 * Google grant must persist reconnect locally before Temporal stops retrying.
 */
import { ApplicationFailure } from "@temporalio/common";

import { markGmailAccountReconnectRequired } from "@invook/database";
import {
  GOOGLE_REAUTHENTICATION_REQUIRED_ERROR_CODE,
  isGoogleReauthenticationRequired,
} from "@invook/gmail";

export async function runWithGmailSyncReconnect<T>(
  accountId: string,
  operation: () => Promise<T>,
  markReconnectRequired: typeof markGmailAccountReconnectRequired = markGmailAccountReconnectRequired,
): Promise<T> {
  try {
    return await operation();
  } catch (error) {
    if (!isGoogleReauthenticationRequired(error)) throw error;
    await markReconnectRequired({
      accountId,
      errorCode: GOOGLE_REAUTHENTICATION_REQUIRED_ERROR_CODE,
    });
    throw ApplicationFailure.nonRetryable(
      "gmail_reconnect_required",
      "GmailReconnectRequired",
    );
  }
}

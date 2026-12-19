import { createHash } from "node:crypto";

import type { GmailComposeSendResponse } from "@invook/contracts";
import {
  abandonUnpreparedGmailDraftSend,
  beginGmailDraftWrite,
  completeGmailDraftWrite,
  enqueueGmailHistoryCatchup,
  getLatestCompletedGmailDraftWriteOperationId,
  prepareGmailDraftSend,
  withGmailDraftSendLock,
  type BeginGmailDraftWriteResult,
  type GmailDraftWriteResult,
} from "@invook/database";
import {
  getGmailDraft,
  getGmailMessageState,
  getGmailThread,
  GmailApiError,
  sendGmailDraft,
  type GmailDraft,
  type GmailFullMessage,
  type GmailMessageState,
} from "@invook/gmail";

import { composeOperationMessageId } from "./compose-operation-message-id";
import type { GmailProviderAccess } from "./gmail-provider";

export class GmailDraftSendPendingError extends Error {
  constructor() {
    super("The previous Gmail draft send is still being resolved.");
    this.name = "GmailDraftSendPendingError";
  }
}

export class GmailDraftChangedError extends Error {
  constructor() {
    super("The Gmail draft changed after its content was approved.");
    this.name = "GmailDraftChangedError";
  }
}

export interface SendComposeDraftInput {
  userId: string;
  access: GmailProviderAccess;
  idempotencyKey: string;
  providerDraftId: string;
  /**
   * The draft message the caller approved. Gmail sends a draft by ID, so a
   * draft edited after approval is refused instead of sent.
   */
  expectedProviderMessageId?: string;
}

export interface ComposeSendDependencies {
  withSendLock: typeof withGmailDraftSendLock;
  beginWrite: typeof beginGmailDraftWrite;
  prepareSend: typeof prepareGmailDraftSend;
  completeWrite: typeof completeGmailDraftWrite;
  abandonUnpreparedSend: typeof abandonUnpreparedGmailDraftSend;
  getLatestDraftWriteOperationId: typeof getLatestCompletedGmailDraftWriteOperationId;
  getDraft: typeof getGmailDraft;
  getMessageState: typeof getGmailMessageState;
  getThread: typeof getGmailThread;
  sendDraft: typeof sendGmailDraft;
  enqueueCatchup: typeof enqueueGmailHistoryCatchup;
}

const defaultDependencies: ComposeSendDependencies = {
  withSendLock: withGmailDraftSendLock,
  beginWrite: beginGmailDraftWrite,
  prepareSend: prepareGmailDraftSend,
  completeWrite: completeGmailDraftWrite,
  abandonUnpreparedSend: abandonUnpreparedGmailDraftSend,
  getLatestDraftWriteOperationId: getLatestCompletedGmailDraftWriteOperationId,
  getDraft: getGmailDraft,
  getMessageState: getGmailMessageState,
  getThread: getGmailThread,
  sendDraft: sendGmailDraft,
  enqueueCatchup: enqueueGmailHistoryCatchup,
};

function requestFingerprint(providerDraftId: string): string {
  return createHash("sha256").update(providerDraftId, "utf8").digest("hex");
}

function draftTarget(draft: GmailDraft): GmailDraftWriteResult {
  return {
    providerDraftId: draft.id,
    providerMessageId: draft.message.id,
    providerThreadId: draft.message.threadId,
  };
}

function sentResult(
  providerDraftId: string,
  message: GmailMessageState,
): GmailDraftWriteResult {
  return {
    providerDraftId,
    providerMessageId: message.id,
    providerThreadId: message.threadId,
  };
}

async function completedResponse(
  input: SendComposeDraftInput,
  operationId: string,
  result: GmailDraftWriteResult,
  dependencies: ComposeSendDependencies,
): Promise<GmailComposeSendResponse> {
  const stepId = await dependencies.enqueueCatchup({
    userId: input.userId,
    accountId: input.access.accountId,
    reason: "provider_write",
    sourceId: `compose-send:${operationId}`,
  });
  return {
    message: {
      providerMessageId: result.providerMessageId,
      providerThreadId: result.providerThreadId,
    },
    stepId,
  };
}

async function completeSend(
  input: SendComposeDraftInput,
  operationId: string,
  result: GmailDraftWriteResult,
  dependencies: ComposeSendDependencies,
): Promise<GmailComposeSendResponse> {
  await dependencies.completeWrite({
    operationId,
    userId: input.userId,
    result,
  });
  return completedResponse(input, operationId, result, dependencies);
}

function normalizeRfc822MessageId(value: string): string {
  return value.replace(/^<|>$/g, "").trim().toLowerCase();
}

function rfc822MessageIdFromRaw(raw: string): string | null {
  let decoded: string;
  try {
    decoded = Buffer.from(raw, "base64url").toString("latin1");
  } catch {
    return null;
  }
  const headerBlock = decoded.split(/\r?\n\r?\n/, 1)[0] ?? "";
  const unfolded = headerBlock.replace(/\r?\n[ \t]+/g, " ");
  const match = unfolded.match(/^message-id:\s*(.+)$/im);
  const value = match?.[1]?.trim();
  if (!value) return null;
  return normalizeRfc822MessageId(value) || null;
}

function rfc822MessageIdFromPayload(message: GmailFullMessage): string | null {
  const header = message.payload.headers?.find(
    (candidate) => candidate.name?.toLowerCase() === "message-id",
  );
  const value = header?.value?.trim();
  if (!value) return null;
  return normalizeRfc822MessageId(value) || null;
}

function isRecoveredSentMessage(
  message: GmailMessageState,
  target: GmailDraftWriteResult,
): boolean {
  return (
    message.threadId === target.providerThreadId &&
    Boolean(message.labelIds?.includes("SENT"))
  );
}

async function resolveRfc822MessageId(
  input: SendComposeDraftInput,
  target: GmailDraftWriteResult,
  draftRaw: string | undefined,
  dependencies: ComposeSendDependencies,
): Promise<string | null> {
  if (draftRaw) {
    const fromDraft = rfc822MessageIdFromRaw(draftRaw);
    if (fromDraft) return fromDraft;
  }
  const writeOperationId = await dependencies.getLatestDraftWriteOperationId({
    userId: input.userId,
    accountId: input.access.accountId,
    providerDraftId: target.providerDraftId,
  });
  return writeOperationId ? composeOperationMessageId(writeOperationId) : null;
}

async function performPreparedSend(
  input: SendComposeDraftInput,
  operationId: string,
  target: GmailDraftWriteResult,
  dependencies: ComposeSendDependencies,
  draftRaw?: string,
): Promise<GmailComposeSendResponse> {
  let message: GmailMessageState;
  try {
    message = await dependencies.sendDraft(
      input.access.accessToken,
      target.providerDraftId,
    );
  } catch (error) {
    if (error instanceof GmailApiError && error.status === 404) {
      return recoverSentMessage(
        input,
        operationId,
        target,
        dependencies,
        draftRaw,
      );
    }
    throw error;
  }
  return completeSend(
    input,
    operationId,
    sentResult(target.providerDraftId, message),
    dependencies,
  );
}

async function recoverSentMessage(
  input: SendComposeDraftInput,
  operationId: string,
  target: GmailDraftWriteResult,
  dependencies: ComposeSendDependencies,
  draftRaw?: string,
): Promise<GmailComposeSendResponse> {
  try {
    const message = await dependencies.getMessageState(
      input.access.accessToken,
      target.providerMessageId,
    );
    if (isRecoveredSentMessage(message, target)) {
      return completeSend(
        input,
        operationId,
        sentResult(target.providerDraftId, message),
        dependencies,
      );
    }
  } catch (error) {
    if (!(error instanceof GmailApiError) || error.status !== 404) throw error;
  }

  const rfc822MessageId = await resolveRfc822MessageId(
    input,
    target,
    draftRaw,
    dependencies,
  );
  if (!rfc822MessageId) throw new GmailDraftSendPendingError();

  try {
    const thread = await dependencies.getThread(
      input.access.accessToken,
      target.providerThreadId,
    );
    const matches = (thread.messages ?? []).filter(
      (message) =>
        isRecoveredSentMessage(message, target) &&
        rfc822MessageIdFromPayload(message) === rfc822MessageId,
    );
    const message = matches.length === 1 ? matches[0] : undefined;
    if (!message) throw new GmailDraftSendPendingError();
    return completeSend(
      input,
      operationId,
      sentResult(target.providerDraftId, message),
      dependencies,
    );
  } catch (error) {
    if (error instanceof GmailDraftSendPendingError) throw error;
    if (error instanceof GmailApiError && error.status === 404) {
      throw new GmailDraftSendPendingError();
    }
    throw error;
  }
}

async function prepareAndSend(
  input: SendComposeDraftInput,
  operationId: string,
  dependencies: ComposeSendDependencies,
): Promise<GmailComposeSendResponse> {
  let draft: GmailDraft;
  try {
    draft = await dependencies.getDraft(
      input.access.accessToken,
      input.providerDraftId,
    );
  } catch (error) {
    if (error instanceof GmailApiError && error.status === 404) {
      const wasAbandoned = await dependencies.abandonUnpreparedSend({
        operationId,
        userId: input.userId,
      });
      if (!wasAbandoned) throw new GmailDraftSendPendingError();
    }
    throw error;
  }
  const target = draftTarget(draft);
  if (target.providerDraftId !== input.providerDraftId) {
    throw new Error("Gmail returned a different draft than the requested send target.");
  }
  if (
    input.expectedProviderMessageId &&
    target.providerMessageId !== input.expectedProviderMessageId
  ) {
    const wasAbandoned = await dependencies.abandonUnpreparedSend({
      operationId,
      userId: input.userId,
    });
    if (!wasAbandoned) throw new GmailDraftSendPendingError();
    throw new GmailDraftChangedError();
  }
  await dependencies.prepareSend({
    operationId,
    userId: input.userId,
    result: target,
  });
  return performPreparedSend(
    input,
    operationId,
    target,
    dependencies,
    draft.message.raw,
  );
}

async function recoverPreparedSend(
  input: SendComposeDraftInput,
  pending: Extract<BeginGmailDraftWriteResult, { outcome: "pending" }> & {
    result: GmailDraftWriteResult;
  },
  dependencies: ComposeSendDependencies,
): Promise<GmailComposeSendResponse> {
  try {
    const draft = await dependencies.getDraft(
      input.access.accessToken,
      pending.result.providerDraftId,
    );
    const currentTarget = draftTarget(draft);
    if (
      currentTarget.providerMessageId !== pending.result.providerMessageId ||
      currentTarget.providerThreadId !== pending.result.providerThreadId
    ) {
      throw new GmailDraftSendPendingError();
    }
    return performPreparedSend(
      input,
      pending.operationId,
      pending.result,
      dependencies,
    );
  } catch (error) {
    if (!(error instanceof GmailApiError) || error.status !== 404) throw error;
  }

  return recoverSentMessage(
    input,
    pending.operationId,
    pending.result,
    dependencies,
  );
}

async function sendComposeDraftWithLock(
  input: SendComposeDraftInput,
  dependencies: ComposeSendDependencies,
): Promise<GmailComposeSendResponse> {
  const write = await dependencies.beginWrite({
    userId: input.userId,
    accountId: input.access.accountId,
    operation: "send",
    idempotencyKey: input.idempotencyKey,
    requestFingerprint: requestFingerprint(input.providerDraftId),
  });
  if (write.outcome === "complete") {
    return completedResponse(input, write.operationId, write.result, dependencies);
  }
  if (write.outcome === "claimed") {
    return prepareAndSend(input, write.operationId, dependencies);
  }
  if (!write.result) {
    return prepareAndSend(input, write.operationId, dependencies);
  }
  return recoverPreparedSend(
    input,
    { ...write, result: write.result },
    dependencies,
  );
}

export async function sendComposeDraft(
  input: SendComposeDraftInput,
  dependencies: ComposeSendDependencies = defaultDependencies,
): Promise<GmailComposeSendResponse> {
  return dependencies.withSendLock(
    { userId: input.userId, idempotencyKey: input.idempotencyKey },
    () => sendComposeDraftWithLock(input, dependencies),
  );
}

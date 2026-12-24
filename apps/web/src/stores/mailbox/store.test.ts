import assert from "node:assert/strict";
import { test } from "node:test";

import type { MailboxThreadPage, MailboxThreadSummary } from "@invook/contracts";

import { useMailboxStore } from "./store";

function createThread(id: string): MailboxThreadSummary {
  return {
    accountId: "account-1",
    accountEmail: "person@example.com",
    id,
    subject: `Subject ${id}`,
    snippet: "",
    participants: [],
    latestMessageAt: "2026-12-24T10:00:00.000Z",
    messageCount: 1,
    isUnread: false,
    isStarred: false,
    isDraft: false,
    invookLabel: null,
  };
}

function createPage(threads: MailboxThreadSummary[]): MailboxThreadPage {
  return { pagination: { newerCursor: null, olderCursor: null }, threads };
}

test("invalidating one account marks that account and All Mail stale", () => {
  useMailboxStore.getState().reset();
  useMailboxStore.getState().hydratePage({
    key: "account-1:all",
    page: createPage([createThread("a")]),
  });
  useMailboxStore.getState().hydratePage({
    key: "account-2:all",
    page: createPage([createThread("b")]),
  });
  useMailboxStore.getState().hydratePage({
    key: "all:all",
    page: createPage([createThread("a"), createThread("b")]),
  });

  useMailboxStore.getState().invalidateAccountPages("account-1");

  const pages = useMailboxStore.getState().pagesByKey;
  assert.equal(pages["account-1:all"]?.isStale, true);
  assert.equal(pages["all:all"]?.isStale, true);
  assert.equal(pages["account-2:all"]?.isStale, false);
  useMailboxStore.getState().reset();
});

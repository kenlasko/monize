---
title: "Going to a transfer's other side clears the other filters, and Back works because a URL change waits its turn behind an unfinished one"
author: Node
date: 2026-12-29
branch: claude/issue-3395
cost: { minutes: 25, tokens: 339956 }
id: l-cb0d1a1a
scope: repo
status: active
src: agent
touches:
  - frontend/src/i18n/messages/de/transactions.json
  - frontend/src/i18n/messages/es/transactions.json
  - frontend/src/i18n/messages/fr/transactions.json
  - frontend/src/i18n/messages/hi/transactions.json
  - frontend/src/i18n/messages/id/transactions.json
  - frontend/src/i18n/messages/it/transactions.json
  - frontend/src/i18n/messages/ja/transactions.json
  - frontend/src/i18n/messages/ko/transactions.json
  - frontend/src/i18n/messages/nl/transactions.json
  - frontend/src/i18n/messages/pl/transactions.json
---

## Decided
- Issue #3395: the transfer label and the right-click / long-press entry behave as a link to one transaction does. All other filters go, because the two sides can differ in date, category or status and any filter left on could hide the row. Back brings them back.
- An account the reader cannot open offers no way there. The server renames it "Hidden account" but still sends its id, so the page checks its own list of accounts.
- Only the Transactions page has it; other lists pass no handler and keep plain text.

## Tried and ruled out
- Resetting the page number in the same step as the filters, to keep Back working. It fixed the jump from page 2 but not the first jump: the page the row is on is learned later, and that second URL write still replaced the reader's entry.

## Watch out
- Next drops a push that has not landed when a replace follows, and the replace overwrites the entry before it. It looks like a flaky test. Delaying the `_rsc` request in Playwright by 1.5s makes it fail every time.
- `next dev` writes an `AGENTS.md` into frontend/; delete it.

In the code: `updateUrl` and `handleTransferClick` in `frontend/src/hooks/useTransactionFilters.ts`; `openableAccountIds` on `TransactionList`.

---
title: "Incremental KMyMoney import (#2977): what exists and what a sync can key on"
author: Node
date: 2026-12-11
branch: claude/issue-2977
cost: { minutes: 1, tokens: 63562 }
touches:
  - docs/specs/kmymoney-import.md
---

## Decided
- Nothing built yet: issue #2977 asks for an incremental re-import of a full KMyMoney file; the design was put to the maintainer as questions (sync mode on the existing screen, a new key table, first sync after a pre-feature import, edits, deletions, investments, non-transaction entities) before writing a spec in docs/specs/ and a plan in docs/future-plans/.
- Proposed key: kmm-id (file UUID, created by fixFile_3, so fix version >= 4) plus the KMyMoney transaction id, stored in a new table modelled on bank_sync_imported_transactions, with a per-row content hash to detect edits (transactions carry no last-modified date).

## Tried and ruled out
- Reusing transactions.external_id: it is the API idempotency key (unique per account) and cannot carry the file id or a hash.
- Relying on the content_sha256 duplicate-file refusal: KMyMoney re-gzips on every save, so it only catches a file that was not re-saved.

## Watch out
- Today a second KMyMoney import reuses accounts by name (write-reference.ts writeAccounts) but inserts every transaction again, so the result is duplicates.
- docs/specs/kmymoney-import.md section 2 lists transaction-level dedupe into a populated profile as a v1 non-goal; a sync feature must amend that line.
- Books imported before the feature have no stored keys; their first sync cannot match exactly.

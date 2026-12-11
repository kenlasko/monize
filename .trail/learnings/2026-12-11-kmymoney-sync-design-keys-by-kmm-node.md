---
title: "KMyMoney sync design: keys by kmm-id and KMyMoney ids, update in place only for an untouched same-shape group"
author: Node
date: 2026-12-11
branch: claude/issue-2977
cost: { minutes: 9, tokens: 160435 }
touches:
  - docs/future-plans/kmymoney-sync-tasks.md
  - docs/future-plans/kmymoney-sync.md
  - docs/specs/kmymoney-import.md
  - docs/specs/kmymoney-sync.md
  - docs/verification-contract.md
---

## Decided
- docs/specs/kmymoney-sync.md (issue #2977, draft for approval): four Direct-RLS tables (kmy_sync_files, kmy_sync_entities, kmy_sync_transactions, kmy_sync_transaction_rows); a group = the Monize rows one KMyMoney transaction produced.
- Change detection: a versioned source hash of the raw transaction after file and name fixes, plus a Monize fingerprint read from the DB (numerics as text) taken after the rules pass. Update only when the fingerprint matches, no row is RECONCILED, no investment row, same shape; otherwise a conflict, acknowledged on commit so it is reported once.
- Sync jobs record no content_sha256 and are exempt from the committed-bytes refusal; the key unique index is their retry guarantee.

## Tried and ruled out
- Delete and re-create a changed group: loses the row ids and every Monize link to them (attachments, posted bill occurrences, shared expenses).
- updated_at as the "edited in Monize" signal: balance and rule bookkeeping touch it.
- Keying on MappedAccount.key or TRN handles: they are file ordinals and move when anything is added before them.

## Watch out
- docs/specs/* must not backtick a file that does not exist yet (doc-paths.spec.ts is strict there); planned files go only in docs/future-plans/.
- pairShareTransfers pairs across two KMyMoney transactions, so a share transfer can straddle two uploads (spec 5.6).
- A new INV id needs a docs/verification-contract.md matrix row too (invariant-catalog-parity.spec.ts).

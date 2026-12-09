---
title: "Moving an own transaction into a joint account (#2954): design question before code"
author: Node
date: 2026-12-09
branch: claude/issue-2954
cost: { minutes: 1, tokens: 53443 }
touches:
  - docs/specs/joint-accounts.md
---

## Decided
- Nothing implemented yet; asked the maintainer to choose between (a) supporting the move and (b) refusing it with a clean 400 and filtering the edit form's Account picker.
- Root cause confirmed: the controller's PATCH routes an OWNED row to TransactionsService.update, whose owner-scoped account lookup 404s on a joint account. JointRegisterService.update already refuses moves OUT of a joint account (errors.transactions.jointAccountMoveLocked); moving IN has no handling.

## Tried and ruled out
- Just widening the account lookup in TransactionsService.update: a joint row must carry user_id = owner and the owner's payee/category ids (docs/specs/joint-accounts.md invariant 1), so a move changes the row's owner.
- A nested withScopedDb under a different identity: scoped-db.ts refuses an identity change while joining an ambient transaction. An atomic move would have to run under one withSystemContext in JointRegisterService (already allowlisted), with delete-as-B and create-as-owner inside it.

## Watch out
- TransactionForm.tsx (~612-730) already swaps the payee/category pickers to the owner's lists when the selected account isJoint, so the client can send owner-valid ids.
- Open points for (a): B's tags and attachments (spec bars them on joint rows), whether B's Deleted-transactions audit should record the move, and that the moved row gets a new id.

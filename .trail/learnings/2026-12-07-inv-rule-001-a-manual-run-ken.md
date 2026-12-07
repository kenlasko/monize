---
title: "INV-RULE-001: a manual run refuses a target closed since its plan; how to race two runs"
author: Ken
date: 2026-12-07
branch: fix/inv-rule-001-manual-run-closed-target
cost: { minutes: 4, tokens: 25642 }
id: l-e5837dc3
scope: repo
status: active
src: agent
touches:
  - backend/src/transaction-rules/transaction-rules-run.service.ts
  - backend/src/transactions/convert-to-transfer.ts
  - backend/test/integration/transaction-rules-run-target-lock.integration.spec.ts
---

decided: TransactionRulesRunService.run locks its plan's targets through lockRuleTargetsFindUnavailable and, when one is closed or gone, throws 409 PREVIEW_CHANGED with reason target_account_unavailable and the fingerprint of plan(..., lock=false). The run commits only the previewed plan (INV-RULE-003), so it refuses instead of re-planning into a skip the way the create path (openRuleTargetsPlanner) does. The refusal's re-plan reads without locks so it takes no row lock after the account locks. convertRowToTransfer also takes the target's balance-write lock and refuses isClosed for every date, as a backstop (recalculateCurrentBalance has no open check); rule-structure-write-sites.guard.spec.ts makes every writeEffects caller re-read targets first so the backstop never fires on a create.
ruled out: a lock-order race between two runs of one user over the default scan: loadCandidateUnits row-locks every row in the scan before evaluating the condition, so the two runs serialize on transaction rows and never reach their accounts together (the test passed with the account locks removed). Gating on the lower account FOR UPDATE was not deterministic either: the FK insert of a split line or counterpart takes FOR KEY SHARE, compatible with the balance UPDATE's FOR NO KEY UPDATE, so who deadlocks depends on timing.
watch out: to prove the run's account-lock order, give each run its own source account (filters.accountIds) and hold both at their first AccountsService.updateBalance with a bounded rendezvous (1.5 s): with the up-front locks removed one run gets 40P01, with them the second run never arrives and the first proceeds after the grace.

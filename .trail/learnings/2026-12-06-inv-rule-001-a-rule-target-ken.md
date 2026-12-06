---
title: "INV-RULE-001: a rule target closed mid-create is a skip, via one locked re-read"
author: Ken
date: 2026-12-06
branch: fix/inv-rule-001-closed-target-skips-action
cost: { minutes: 2, tokens: 33071 }
id: l-ef5acc57
scope: repo
status: active
src: agent
touches:
  - backend/src/transaction-rules/rule-target-accounts.ts
  - backend/src/transaction-rules/transaction-rules-applier.service.ts
---

decided: applyToNew plans through openRuleTargetsPlanner (rule-target-accounts.ts). The first time a row's plan has a structure, it row-locks EVERY open target the rules name in one ascending lockAccountsForBalanceWrite statement, re-reads is_closed (lockRuleTargetsFindUnavailable), and plans the row once more without any account that closed, so the planner skips with transfer_account_unavailable. The spec (transaction-rules-structural-actions.md section 2) says a refused structural action never throws on a create or import path, so skipping rather than refusing was the documented intent.
ruled out: locking only the plan's own targets and looping. A re-plan that moved to another rule's target took a second lock out of id order (review finding: deadlock against a run). Also ruled out: putting the check inside writeEffects, because the payee, patch, tags and trace are already written by then.
watch out: on main, AccountsService.updateBalance (openOnly) is what threw 'Cannot modify balance of a closed account'. recalculateCurrentBalance does not check is_closed, so a manual run converting a future-dated row can still write a counterpart into an account closed between its plan and its lock (the run is not re-planned, INV-RULE-003). The race test puts the close itself in the raceTwo gate: a single UPDATE accounts SET is_closed with params, because pg refuses multi-statement SQL with parameters.

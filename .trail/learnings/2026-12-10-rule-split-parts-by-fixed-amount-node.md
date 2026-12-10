---
title: Rule split parts by fixed amount or percentage (issue 2961)
author: Node
date: 2026-12-10
branch: claude/issue-2961
cost: { minutes: 31, tokens: 400351 }
touches:
  - frontend/src/lib/rule-split-amount.ts
  - backend/src/ai/query/rule-language.spec.ts
  - backend/src/ai/query/rule-language.ts
  - frontend/src/i18n/messages/de/rules.json
  - frontend/src/i18n/messages/es/rules.json
  - frontend/src/i18n/messages/fr/rules.json
  - frontend/src/i18n/messages/hi/rules.json
  - frontend/src/i18n/messages/id/rules.json
  - frontend/src/i18n/messages/it/rules.json
  - frontend/src/i18n/messages/ja/rules.json
---

## Decided
- A split part's `amount` string gained two shapes beside `{capture}` and `rest`: a fixed magnitude `"120.5"` (dot decimal, up to 8 places) and a percentage `"25%"` (0 < p <= 100, at most 2 decimals so the editor's 2-place NumericInput round-trips every stored value). Parser is `parseSplitPartAmount` (backend/src/transaction-rules/rule-split-amount.ts), mirrored in frontend/src/lib/rule-split-amount.ts.
- Percentages: all-percent parts must total exactly 100; otherwise < 100 with a `rest` part (validation code SPLIT_PERCENT_TOTAL on `parts`, mirrored client-side).
- Percent magnitude is computed in bigint units and rounded half-up at the row currency's own `decimal_places` (not moneyDecimalsFor's 4), so thirds of 100 USD are 33.33/33.33/33.34; with all-percent parts the last one absorbs the rounding difference. Places reach the pure planner through `RulePlanContext.currencyPlaces`, loaded by `loadRuleSplitPlaces` (own module rule-split-places.ts) only when a rule splits by percent; unknown places fall back to 2.
## Tried and ruled out
- Putting `loadRuleSplitPlaces` in rule-target-accounts.ts: several run specs `jest.mock("./rule-target-accounts")` wholesale, so a new export there is undefined in them.
- A fuller split description in RULE_LANGUAGE_GUIDE: the MCP rule tool description has a hard 2,000-char contract (tools-list-budget.spec.ts) and RULE_ACTIONS_HELP sits at 299/300; keep additions to a few chars and let validation hints explain.
## Watch out
- `${x}%` anywhere in frontend production code trips number-locale.guard.test.ts even for a wire format; the stored suffix is a named constant.
- Don't run prettier in frontend/ (no config): it rewrites whole files.

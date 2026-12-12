---
title: "AI/MCP investment confirm 400: reverse-pair FX rate had float noise past ten places (#3005)"
author: Node
date: 2026-12-12
branch: claude/issue-3005
cost: { minutes: 8, tokens: 103980 }
touches:
  - backend/src/ai/actions/ai-actions.service.spec.ts
  - backend/src/ai/actions/ai-actions.service.ts
  - backend/src/securities/investment-transactions.service.spec.ts
  - backend/src/securities/investment-transactions.service.ts
  - docs/financial-semantics.md
---

## Decided
- `InvestmentTransactionsService.resolveCashExchangeRateOrNull` rounds every rate it returns (market and supplied) with `roundFxRate`. The single, update and bulk AI/MCP investment previews and `create()` all resolve through it, so one fix covers every surface.
- `AiActionsService.toValidatedDto` logs `<DtoClass> rejected a confirmed AI action: prop: constraint; ...` via `describeValidationFailure` (names only, never values) before the generic `errors.ai.actionConfirmFailed`.

## Tried and ruled out
- Rounding only in `buildCreateInvestmentTransaction`: the preview's `cashAmount` and the committed row would then use a different rate from the one signed.

## Watch out
- `resolveFxRate` returns `1 / observedRate` for a pair stored in the reverse orientation (`fx-rate-resolver.ts`), so any rate a preview signs and a DTO with `@IsFxRate()` re-validates must be rounded first, or the confirm fails with no detail.
- A rate whose inverse rounds to 0 at ten places is unknown (null), not 0.

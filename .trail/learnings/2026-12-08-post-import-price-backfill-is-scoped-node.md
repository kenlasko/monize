---
title: "Post-import price backfill is scoped to the import's own securities (#2931)"
author: Node
date: 2026-12-08
branch: claude/issue-2931
cost: { minutes: 11, tokens: 127899 }
touches:
  - backend/src/import/import-context.ts
  - backend/src/import/import-post-processing.service.spec.ts
  - backend/src/import/import-post-processing.service.ts
  - backend/src/import/import.service.spec.ts
  - backend/src/import/import.service.ts
  - backend/src/import/mny/mny-import.service.spec.ts
  - backend/src/import/mny/mny-import.service.ts
  - backend/src/securities/security-price.service.spec.ts
  - backend/src/securities/security-price.service.ts
  - docs/backend/securities-and-providers.md
---

## Decided
- ImportPostProcessingService.run takes the imported security ids (5th arg) and calls backfillHistoricalPrices(undefined, { securityIds }). QIF/OFX/CSV pass mappedSecurityIds(securityMap) (import-context.ts); the processor adds auto-created securities to securityMap, so it names every security the file touched. The Money import passes securityIdByHandle values.
- Scoped the existing sweep rather than calling backfillSecurity per security: backfillSecurity fetches 1y only, the sweep also fetches `max` when the first trade is older than a year, which an import of old trades needs.
## Tried and ruled out
- Defaulting an empty scope to the full sweep: an empty set returns a zero summary and runs no query.
## Watch out
- run()'s importedSecurityIds defaults to an empty set, so a new importer that forgets to pass it gets no historical backfill at all, silently.
- The multi-account QIF path declares securityMap inside the withScopedDb callback; the ids are copied out into a set hoisted above it.

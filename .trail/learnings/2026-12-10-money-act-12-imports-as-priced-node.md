---
title: Money act 12 imports as priced ADD_SHARES
author: Node
date: 2026-12-10
branch: claude/issue-2966
cost: { minutes: 6, tokens: 58479 }
touches:
  - backend/src/import/mny/README.md
  - backend/src/import/mny/map/map-investments.spec.ts
  - backend/src/import/mny/map/map-investments.ts
  - backend/src/import/mny/model/mny-actions.ts
  - backend/src/import/mny/model/mny-model.spec.ts
  - docs/ms-money-data-model.md
  - docs/specs/mny-import.md
  - website/docs/importing-from-microsoft-money.html
  - website/docs/importing-from-microsoft-money.md
  - website/docs/search-index.json
---

## Decided
- act 12 maps to ADD_SHARES with price = |amt| / qty; zero amt leaves it unpriced. It left MNY_UNCONFIRMED_ACTIONS. Priced in map-investments.ts (contributionPrice), keyed on row.action, since ADD_SHARES also comes from act 15.
- Followed the issue's |amt|/qty rule, not the plan example's 10.422481 (Money's dPrice); the quotient is 10.422418 and basis still equals amt.

## Tried and ruled out
- Keeping the stored dPrice: it does not multiply back to amt exactly.

## Watch out
- Never run prettier --write on backend/src/import/mny: it rewrites README files. Revert them.
- Fresh worktree needs npm ci --ignore-scripts in backend and frontend; docs:build regenerates website .html and search-index.json.

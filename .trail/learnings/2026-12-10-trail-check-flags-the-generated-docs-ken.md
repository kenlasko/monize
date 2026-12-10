---
title: Trail check flags the generated docs search index as a conflict whenever a user guide page changes
author: Ken
date: 2026-12-10
branch: fix/mny-confirm-act-27-29
cost: { minutes: 3, tokens: 23831 }
id: l-d2cfae20
scope: repo
status: active
src: agent
touches:
  - backend/src/import/mny/map/map-investments.spec.ts
  - backend/src/import/mny/model/mny-actions.ts
  - backend/src/import/mny/model/mny-model.spec.ts
  - docs/ms-money-data-model.md
  - website/docs/importing-from-microsoft-money.html
  - website/docs/importing-from-microsoft-money.md
  - website/docs/search-index.json
  - docs/future-plans/add-shares-cost-basis-tasks.md
  - docs/future-plans/add-shares-cost-basis.md
---

## Decided
- Treat a `trail check` conflict on the docs search index as a false positive and say so in the PR description, rather than editing the generated file to dodge it.

## Watch out
- The generated search index holds each user guide page's entire text on one line. Any edit to a page regenerates that line, so it matches learnings about unrelated topics on the same page (here, Money category listing and duplicate grouping on the Money import page). Check whether the matched learning is about what you changed before acting on it.

In the code: website/docs/search-index.json (written by `npm run docs:build` in frontend/), seen on PR #2967 at line 156.

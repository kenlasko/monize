---
title: "The budget wizard's draft lives on the server, and a used draft leaves an empty closed row behind"
author: Node
date: 2026-12-29
branch: claude/issue-3407
cost: { minutes: 111, tokens: 720370 }
id: l-fdcb2669
scope: repo
status: active
src: agent
touches:
  - backend/src/budgets/budget-wizard-drafts.controller.spec.ts
  - backend/src/budgets/budget-wizard-drafts.controller.ts
  - backend/src/budgets/budget-wizard-drafts.service.spec.ts
  - backend/src/budgets/budget-wizard-drafts.service.ts
  - backend/test/integration/budget-wizard-draft.integration.spec.ts
  - docs/images/readme/budget-wizard.png
  - docs/specs/budget-wizard-draft.md
  - e2e/docs-screenshots/budgets.spec.ts
  - e2e/readme/03-desktop-features.spec.ts
  - e2e/readme/04-mobile.spec.ts
---

## Decided
Ken agreed on issue #3407 to one draft per person, kept on the server, never shared with delegates, never in a backup, with no expiry. Creating the budget closes the draft in the same transaction, so one draft makes one budget.
A used or discarded draft keeps its row, emptied, until the next draft replaces it. A first save delayed on the way would otherwise find no draft and bring the used one back.
A resumed draft keeps the figures it was made from, with the date of the analysis.
## Tried and ruled out
A browser-only draft: an expired session runs the same logout that clears personal data from the browser, which is one of the cases the draft is for.
Deleting the row when the draft is used: see the delayed first save above.
Offering an automatic retry after the person has left the wizard: it could store the old draft over a new wizard's start. A lost last save is said in a toast instead.
Treating every failed save as "try again": content the server rejects (too large, or text PostgreSQL cannot store) never succeeds, and it blocked creating the budget for good.
## Watch out
The connection banner reloads the page as soon as the server answers, faster than the draft's own retry. Anything that holds unsaved work has to register to finish first.
Resuming must read categories and accounts past the client cache, with closed accounts and the ones other people share, or it calls existing ones deleted. A transfer to an account neither owned by nor shared with the person is still reported as unavailable on resume.
In the code: docs/specs/budget-wizard-draft.md, INV-BUDGET-008, frontend/src/lib/before-reload.ts, utils/wizard-draft-saver.ts.

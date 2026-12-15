---
title: "A tax form line with no treatment of its own follows its category's, and stays following"
author: Node
date: 2026-12-15
branch: claude/issue-3047
cost: { minutes: 49, tokens: 224746 }
id: l-ba82962d
scope: repo
status: active
src: agent
touches:
  - backend/src/categories/category-classification.ts
  - backend/src/built-in-reports/tax-summary-sections.ts
  - frontend/src/components/categories/categoryFormSchema.ts
  - website/docs/categories-and-payees.html
  - website/docs/categories-and-payees.md
  - website/docs/images/categories-edit-dialog.light.png
  - website/docs/images/categories-edit-dialog.png
  - website/docs/images/taxes-line-categories.light.png
  - website/docs/images/taxes-line-categories.png
  - frontend/src/components/categories/CategoryForm.test.tsx
---

## Decided
Issue #3047 (Ken approved): each category_tax_lines link has its own tax_treatment and tax_percentage, backfilled from the category; the category's own columns stay. NULL on a link means "follow the category's treatment and percentage", which keeps links written by the previous release, old backups and legacy restores meaningful with no normalization.
- Writes: a request line with taxTreatment absent keeps the stored link's (same form|line|copy); a new link takes the category's treatment as the write leaves it (after a move's clear). A percentage sent alone claims under the treatment the line keeps.
- The category form shows a NULL link as its "Same as the category (X)" option, never pre-filled with the category's values, because a pre-filled row saves as a fixed copy and the line stops following the category.
- CT-7 (deductible/credit transfers only into a tax-advantaged account) is decided per line, not per category: the Tax Summary read returns from_tax_advantaged / to_tax_advantaged and transferRefusal applies each placement's treatment.
A change to what a form shows retakes its user-guide picture (both themes) and its alt text in the same PR; a reviewer sent #3047 back for leaving the old Edit Category picture beside text that described the new layout. Pictures must come from a stack built from the branch, so the published images behind the prod/demo compose files will not do.
When merging main's payee-rule card tests (#3044) into the per-line treatment branch (#3047), the card-text tests were fixed by passing the branch's `text` object ({ t, formatPercent }) instead of a bare `t`, and by expecting the values the branch's echoing translator appends (`key {"payees":"Red Cross"}`).

## Tried and ruled out
- Keeping the CT-7 filter in SQL on categories.tax_treatment: an informational category with a deductible line counted RRSP withdrawals as deductible.
- Dropping the category-level treatment: a category on no line and every older writer still need it.
- `docker compose -f docker-compose.e2e.yml up --build`: building backend and frontend in parallel dropped the rootless build daemon (EOF). Build them one at a time.
- Setting DEMO_MODE=true on the e2e backend: it switches on demo mode but seeds nothing, and the login page then shows "Try Demo", which the docs capture's login cannot drive.

## Watch out
- A move clears unfit link treatments (clearUnfitLinkTreatments); the preview (withoutUnfitTreatment), the response's taxLines/clearedValues (field taxLineTreatment) and the undo (restoreClearedDescendants, keyed by form/line/copy) must all show the same clear.

In the code: backend/src/categories/category-classification.ts (keepStoredLinkFields, resolveLinkTreatment, clearUnfitLinkTreatments), backend/src/built-in-reports/tax-summary-sections.ts (linkTreatment, transferRefusal, taxRowOutcome), frontend/src/components/categories/categoryFormSchema.ts (taxLinesToFormValues).
- Seed the demo user by running the seeder inside the running backend container with demo mode on, then keep the backend itself at DEMO_MODE=false for the capture.
- Captures run in the pinned Playwright image as container root (see the rootless-Docker screenshot learning); recompress with oxipng and rerun docs:build afterwards.

In the code: override file adding backend NODE_OPTIONS=--max-old-space-size=4096 and DISABLE_HTTPS_HEADERS=true on both services; `docker compose -p issue-<n> -f docker-compose.e2e.yml -f <override> build backend` then `build frontend`, then `up -d --wait`; `docker exec -e DEMO_MODE=true <backend container> node dist/database/seed.js`; capture with `npx playwright test --config playwright.docs.config.ts --project=dark --project=light docs-screenshots/<page>.spec.ts -g "<picture>"` (DOCS_RUN set, BASE_URL=http://localhost:3001).
- The frontend type-check passed while the tests called the card-row builder with the wrong second argument: the test's translator stub is declared `as never`, which fits any parameter type, so only Vitest catches a changed signature. After a merge, run the related Vitest files even when type-check is clean.
- Resolving a doc-comment conflict as "both sides" can drop the second `/**` opener, because the shared opener sits outside the conflict markers. tsc catches it in .ts sources; scan merged files for a ` * ` line that follows a non-comment line.

In the code:
- frontend/src/components/ai/category-tax-line-card-text.test.ts: `const t = (...) as never; const text = { t, formatPercent }`
- categoryTaxLineCardRows(p, text: CardText) in category-tax-line-card-text.ts

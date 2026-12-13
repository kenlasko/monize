---
title: "Tag-gated category tax lines (#3021): category_tax_line_tags, the Tax Summary and manage_category_tax_lines"
author: Node
date: 2026-12-13
branch: claude/issue-3021
cost: { minutes: 2, tokens: 91757 }
touches:
  - backend/src/categories/category-tax-lines.ts
  - backend/src/built-in-reports/tax-summary-query.ts
  - backend/src/built-in-reports/tax-summary-sections.ts
  - backend/src/built-in-reports/tax-recurring-reports.service.ts
  - backend/src/tax-forms/category-tax-line-tool-prep.service.ts
  - backend/src/mcp/tools/category-tax-lines.tool.ts
  - frontend/src/components/taxes/TaxLineCategoryTags.tsx
---

## Decided
- Ken approved the recommendations on the issue: required tags per `category_tax_lines` link (`category_tax_line_tags`, composite same-owner FKs, both cascade); any-of match on the transaction's or split line's tags (the report tag filter's rule); set from the category form row and from Tools > Taxes > Tax forms & lines; a tag delete names the count and widens a link left with none; a new `manage_category_tax_lines` tool.
- The API field is `requiredTagIds` on each `taxLines` item. A link resent WITHOUT it keeps its stored tags (`keepStoredRequiredTags`), so an old client cannot wipe them. An update may carry `expectedTaxLines` (REST) or `options.expectedTaxLines` (AI card), and is refused with 409 before any write (`assertTaxLinesUnchanged`).
- Tax Summary: rows that no link admits are dropped in `summarizeTaxRows` BEFORE `wholeGroups`, so they cannot withhold a currency group (INV-FX-001). They are counted in `untaggedRowCount`, one per transaction or split line. Investment postings take their settlement row's tags (`postingTagIdsSql`). A transfer leg takes only its own tags, as `tagFilterExistsSql` does, so a register drill shows the same rows.
- Undo of a tag delete re-requires the tag on the links still there (`beforeData.taxLineIds` -> `restoreTaxLinesRequiringTag`).

## Tried and ruled out
- A second `CategoryTaxLineTag` repository read in `loadCategoryTaxLines`: every spec that mocks repositories would have needed one. A `requiredTags` OneToMany relation on `CategoryTaxLine` loads the tags in the same `find`.
- Counting distinct transactions for `untaggedRowCount`: a split with one admitted and one dropped line then read as "not counted". Rows are counted instead, and the copy says "transactions or split lines".

## Watch out
- `foreignKeysTo` (`src/common/schema-references.test-helpers.ts`) now sees composite `(x_id, user_id) REFERENCES t(id, user_id)` keys. That is why `category_tax_lines.category_id` is now in `CATEGORY_REFERENCES` as `part`.
- `investment-void-classification.guard` flags any new `FROM investment_transactions`. Put an "includes VOID" comment beside a lookup by id.
- Specs that run `getTaxSummary` need a `Tag` repository mock, because `loadTaxReference` reads tag names.
- Locally, `backup-restore*` and the budget alert spec fail outside `TZ=UTC`. CI runs in UTC.
- After merging #3015/#3017: `manage_categories` also adds and removes tax lines. It adds them with `requiredTagIds: []` and keeps stored links as read. Required tags stay `manage_category_tax_lines`' job. The refusals reuse `manage_categories`' error keys (`unknownName`, `nameAmbiguous`, `taxLineAlreadyOnCategory`, `taxLineNotOnCategory`, `tooManyTaxLines`, `taxLinesChanged`). `CategoriesService.update`'s `expectedTaxLines` check lives in `updateUnderLock`. `confirmAction.categoryTaxLineCopy` is main's string, so the card label is `categoryTaxLineCopyLabel`.

---
title: "Tag-gated category tax lines (#3021): open design questions"
author: Node
date: 2026-12-13
branch: claude/issue-3021
cost: { minutes: 2, tokens: 91757 }
touches:
  - backend/src/transactions/tag-key-filter.util.ts
  - backend/src/built-in-reports/tax-summary-sections.ts
---

## Decided
- Nothing built yet; asked the owner first (issue #3021). Proposed: required tags per `category_tax_lines` link (new `category_tax_line_tags` table), editable from the category form's tax line rows and from Tools > Taxes per line; any-of tag match on the transaction or the split line, as `tagFilterExistsSql` (`backend/src/transactions/tag-key-filter.util.ts`) does for reports.
- Proposed Tax Summary rule: a row reaching no line of a category whose every link is tag-gated is left out and counted, like `uncountedTransferCount`.

## Tried and ruled out
- Nothing implemented, so nothing ruled out by testing.

## Watch out
- No AI/MCP tool writes category tax settings today: `list_categories` only reads them and `manage_tax_forms` edits forms and lines. "Do it via AI/MCP" means a new write path (and a tools-list budget increase that needs owner review).
- Tax Summary sections fold a category once per line, form and section (`backend/src/built-in-reports/tax-summary-sections.ts`); per-link filtering has to keep that rule.
- Tag deletion cascades through join tables, so a link whose last required tag is deleted would quietly widen to every row unless that is handled.

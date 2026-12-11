---
title: "A paginated list's page size cannot be unbounded (TypeORM binds every page id)"
author: Node
date: 2026-12-11
branch: claude/issue-2993
cost: { minutes: 24, tokens: 147115 }
touches:
  - backend/src/common/dto/pagination-query.dto.spec.ts
  - backend/src/common/dto/pagination-query.dto.ts
  - backend/src/i18n/locales/de/errors.json
  - backend/src/i18n/locales/en/errors.json
  - backend/src/i18n/locales/es/errors.json
  - backend/src/i18n/locales/fr/errors.json
  - backend/src/i18n/locales/hi/errors.json
  - backend/src/i18n/locales/id/errors.json
  - backend/src/i18n/locales/it/errors.json
  - backend/src/i18n/locales/ja/errors.json
---

## Decided
Issue #2993, agreed by the maintainer: API callers choose their page size on the `{ data, pagination }` lists (transactions, investment transactions, deleted transactions, warranties) up to PAGINATION_MAX_LIMIT = 10000. Default stays 50. A larger `limit` is refused with a 400, through `assertPageLimitWithinMax` in the two controllers that parse it by hand and through `@Max` in the DTOs; the message is `errors.params.mustNotExceed`. `page` is bounded by PAGINATION_MAX_PAGE (`assertPageWithinMax`, DTO `@Max`, and a clamp in clampPagination as a backstop). The web app keeps paging at 200 (API_MAX_PAGE_LIMIT); the guard now requires it to be at most the server ceiling, where it used to require equality. Email receipts and the AI review inbox were left at 200.

## Tried and ruled out
An effectively unlimited ceiling. TransactionsService.findAll and InvestmentTransactionsService.findAll page a joined query with `.skip().take()`. For UUID keys TypeORM then runs a second query with `IN (:...orm_distinct_ids)`, binding one parameter per row (node_modules/typeorm/query-builder/SelectQueryBuilder.js). PostgreSQL takes at most 65,535 bind parameters, so a page of roughly 65k rows or more is a 500. A raw-SQL list (deleted transactions) has no such limit.

## Watch out
- frontend/src/test/api-page-limits.test.ts pins the client's API_MAX_PAGE_LIMIT equal to PAGINATION_MAX_LIMIT, read with `(\d+)`, so `1_000_000` reads as 1. It also reads the investment controller's hand-written `limitNum > N` check.
- API_MAX_PAGE_LIMIT is also the warranty link dialog's visible page size and the page-walk size of getAllPages, so raising the server cap does not mean the client should follow.
- `page` has no upper bound, so `(page - 1) * limit` can overflow PostgreSQL's bigint; a larger limit makes that easier to reach.
- Removing the limitMax200 keys means deleting them from every locale, xx included, to keep locales.parity.spec.ts green.
- Running `npx prettier --write` on frontend files applies prettier's defaults (double quotes): the frontend has no prettier config and its hook runs only ESLint. Do not run prettier there.
- DTO `@Max` refusals come back as class-validator's English text everywhere in the codebase; only `tr()` messages are translated.

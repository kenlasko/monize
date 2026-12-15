---
title: A bulk write that loops a query per selected row times out in production because the database is a network hop away
author: Node
date: 2026-12-15
branch: claude/issue-3067
cost: { minutes: 27, tokens: 222061 }
id: l-3d4e922e
scope: repo
status: active
src: agent
touches:
  - frontend/src/i18n/messages/de/transactions.json
  - frontend/src/i18n/messages/es/transactions.json
  - frontend/src/i18n/messages/fr/transactions.json
  - frontend/src/i18n/messages/hi/transactions.json
  - frontend/src/i18n/messages/id/transactions.json
  - frontend/src/i18n/messages/it/transactions.json
  - frontend/src/i18n/messages/ja/transactions.json
  - frontend/src/i18n/messages/ko/transactions.json
  - frontend/src/i18n/messages/nl/transactions.json
  - frontend/src/i18n/messages/pl/transactions.json
---

## Decided
Issue #3067: a bulk Transfer category on 714 split parents spun about 30 s and came back to its dialog with nothing said. Locally the same run took about 4 s, so it looked fine in tests. The live backend reaches Postgres over a Tailscale link to a cloud CNPG cluster, so every sequential query pays a network round trip. writeCategoryPartners did four per transfer line and four per linked row: about 5,700 round trips for 714 splits. The fix batches the partner find and write into a fixed number of statements (`= ANY($1::uuid[])`): 35 queries and 0.34 s locally for 714 splits. The frontend gives bulk update/delete a 120 s timeout and catches the failure.

## Tried and ruled out
Trusting local timings. A per-row loop that costs 4 s against a local container costs 30 s or more in production. Count the queries instead: patch `PostgresQueryRunner.prototype.query` in a scratch integration spec and group by SQL prefix. That showed every per-row query in a single helper.

## Watch out
A client timeout is invisible twice over: api.ts does not raise the backend-down banner for ECONNABORTED, and showErrorToast returns early for any error with no response. A caller has to check `isRequestTimeout` itself, or the person sees nothing. Many other showErrorToast callers still swallow timeouts.
A toast `duration: 10000` trips money-precision.guard.test.ts (a literal 10000 reads as a money scale). Use another value.
backend/CLAUDE.md is 8 bytes under its 16 KiB ceiling, so a new backend rule goes only in docs/backend/*.md.

In the code: backend/src/transactions/transfer-category-partner.ts (findCategoryPartners, writeCategoryPartners); TransactionBulkUpdateService.planCategoryWrite and writePartnersWithSnapshot; frontend/src/lib/transactions.ts BULK_WRITE_TIMEOUT_MS; frontend/src/lib/errors.ts isRequestTimeout. The integration DB for a scratch run: `docker run -p 55432:5432 mirror.gcr.io/library/postgres:18-alpine` with monize_user/monize_password, then `DATABASE_PORT=55432 npm run test:integration -- <pattern>`.

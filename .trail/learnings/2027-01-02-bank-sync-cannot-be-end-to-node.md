---
title: Bank sync cannot be end-to-end tested with a stubbed provider without changing the test compose stack
author: Node
date: 2027-01-02
branch: claude/issue-3497
cost: { minutes: 21, tokens: 286525 }
id: l-df618646
scope: repo
status: active
src: agent
touches:
  - frontend/src/i18n/messages/de/import.json
  - frontend/src/i18n/messages/es/import.json
  - frontend/src/i18n/messages/fr/import.json
  - frontend/src/i18n/messages/hi/import.json
  - frontend/src/i18n/messages/id/import.json
  - frontend/src/i18n/messages/it/import.json
  - frontend/src/i18n/messages/ja/import.json
  - frontend/src/i18n/messages/ko/import.json
  - frontend/src/i18n/messages/nl/import.json
  - frontend/src/i18n/messages/pl/import.json
---

## Decided
- Issue #3497 asks for end-to-end tests with a stubbed provider and says to ask the maintainer if stubbing needs a production or compose change. It does, so the question was put to the maintainer before writing any spec.

## Tried and ruled out
- Stubbing in the browser only: it replaces the server's answers, so it cannot prove that a skipped row stays out of the next sync. It is fine for documentation pictures.
- Enable Banking alone as the stub: it stores no download, so "review opens without a new request" cannot be shown with it.

## Watch out
- Both providers' hosts are fixed in code, and the SimpleFIN client refuses private and reserved addresses, so a stub container needs a public-looking subnet, the bank's host name as a network alias and a test certificate authority trusted by the backend. This was read from the code, not tried.

In the code: `ENABLE_BANKING_BASE_URL`, `simplefin.urls.ts`, `simplefin.lookup.ts`, `docker-compose.e2e.yml`.

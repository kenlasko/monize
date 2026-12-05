---
title: The Europe batch leaves Warsaw without a benchmark and was finished by hand after the worker could not read the child specs
author: Ken
date: 2026-12-05
branch: feat/exchanges-europe
cost: { minutes: 10, tokens: 44288 }
id: l-a9b58b02
scope: repo
status: active
src: agent
touches:
  - frontend/src/i18n/messages/de/marketIndexes.json
  - frontend/src/i18n/messages/es/marketIndexes.json
  - frontend/src/i18n/messages/fr/marketIndexes.json
  - frontend/src/i18n/messages/hi/marketIndexes.json
  - frontend/src/i18n/messages/id/marketIndexes.json
  - frontend/src/i18n/messages/it/marketIndexes.json
  - frontend/src/i18n/messages/ja/marketIndexes.json
  - frontend/src/i18n/messages/ko/marketIndexes.json
  - frontend/src/i18n/messages/nl/marketIndexes.json
  - frontend/src/i18n/messages/pl/marketIndexes.json
---

## Decided
- The 14 European exchanges (#2752-#2765) were done in a local session after the worker paused with a question; the owner chose that over answering it.
- Warsaw has no benchmark although its child spec names one. Prague and Budapest have none per their specs.
- A row's country must be the COUNTRY_OPTIONS spelling ("Czech Republic"), while the frontend region map says "Czechia"; that mismatch is left in place.
- In the code: backend/src/securities/exchange-table.ts, no-benchmark list in market-indexes.spec.ts.

## Tried and ruled out
- WIG20.WA as a benchmark: a year of 1d bars answers one bar (checked 2026-12-04). The other eleven symbols had about 250.

## Watch out
- Worker pods have no GitHub access to sub-issue bodies, so a batch issue that only links its specs pauses; the Asia-Pacific and Americas batches (#2785, #2786) will too unless the specs are inlined.
- Stop a worker with the claude-stop label; any comment from the owner on a claude-question issue resumes it.

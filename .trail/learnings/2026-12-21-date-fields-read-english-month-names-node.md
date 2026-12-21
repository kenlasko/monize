---
title: "Date fields read English month names only, so translated copy must not show localized month names"
author: Node
date: 2026-12-21
branch: claude/issue-3182
cost: { minutes: 18, tokens: 205703 }
id: l-1b996ac1
scope: repo
status: active
src: agent
touches:
  - frontend/src/i18n/messages/de/tours.json
  - frontend/src/i18n/messages/es/tours.json
  - frontend/src/i18n/messages/fr/tours.json
  - frontend/src/i18n/messages/hi/tours.json
  - frontend/src/i18n/messages/id/tours.json
  - frontend/src/i18n/messages/it/tours.json
  - frontend/src/i18n/messages/ja/tours.json
  - frontend/src/i18n/messages/ko/tours.json
  - frontend/src/i18n/messages/nl/tours.json
  - frontend/src/i18n/messages/pl/tours.json
---

## Decided
The "Getting the most out of Monize" tour's typed-date tip shows English month abbreviations ("Feb 4", "4 feb") in every locale where the local month name does not parse, with a short note that the month is written in English. A test checks every locale's examples against the real parser.

## Tried and ruled out
Translating the example the natural way (pt "4 fev", ru "4 фев", zh "2月4日", ko "2월 4일", vi "4 tháng 2"): the date field rejects all of them, so the tip would teach an entry that fails. Translators (human or AI) do this by default.

## Watch out
Only English full or 3-letter month names are accepted. Some local words happen to match ("4 oct", "4 abr", "4 ago", de "4. Feb"), most do not. Localized month parsing would be a parser change, not a copy fix.

In the code: frontend/src/lib/date-parse.ts monthFromName (MONTH_ABBREVS); guard in frontend/src/lib/tours/definitions/getting-the-most.test.ts ("shows only date examples the date field can read, in every locale").

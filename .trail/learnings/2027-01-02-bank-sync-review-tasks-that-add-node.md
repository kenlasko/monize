---
title: "Bank sync review tasks that add screen text translate it in every language in the same PR, despite the English-only rule"
author: Node
date: 2027-01-02
branch: claude/issue-3492
cost: { minutes: 13, tokens: 152351 }
id: l-f60455f4
scope: repo
status: active
src: agent
touches:
  - frontend/src/i18n/messages/de/settings.json
  - frontend/src/i18n/messages/es/settings.json
  - frontend/src/i18n/messages/fr/settings.json
  - frontend/src/i18n/messages/hi/settings.json
  - frontend/src/i18n/messages/id/settings.json
  - frontend/src/i18n/messages/it/settings.json
  - frontend/src/i18n/messages/ja/settings.json
  - frontend/src/i18n/messages/ko/settings.json
  - frontend/src/i18n/messages/nl/settings.json
  - frontend/src/i18n/messages/pl/settings.json
---

## Decided
- On issue #3492 Ken agreed that a task of the bank sync review (#3485) which adds strings translates them into every full locale in its own PR. The sub-issues and the task list still say "English strings only", with translations left to 10/10, but the locale parity test fails on any key the other locales lack, so CI could not pass.

In the code: `frontend/src/i18n/messages.parity.test.ts`; `docs/future-plans/bank-sync-review-tasks.md`, "How to use this list".

## Tried and ruled out
- English text in the other locales as a placeholder: CI passes, but those users read English until 10/10.
- Leaving CI failing until 10/10: the PR could not merge cleanly.

## Watch out
- The task list asks each task to agree this with the maintainer first. The answer was given on #3492; for a later task, cite it rather than assume English only.
- en-GB and en-US hold only the keys that differ, so they usually need nothing.

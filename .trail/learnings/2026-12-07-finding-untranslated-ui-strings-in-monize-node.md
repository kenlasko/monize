---
title: Finding untranslated UI strings in monize
author: Node
date: 2026-12-07
branch: claude/issue-2904
cost: { minutes: 30, tokens: 338496 }
touches:
  - frontend/src/i18n/messages/de/settings.json
  - frontend/src/i18n/messages/nl/settings.json
  - frontend/src/i18n/messages/pt-BR/settings.json
  - frontend/src/i18n/messages/pt/settings.json
  - backend/src/i18n/locales/de/errors.json
  - backend/src/i18n/locales/es/errors.json
  - backend/src/i18n/locales/fr/errors.json
  - backend/src/i18n/locales/hi/errors.json
  - backend/src/i18n/locales/id/errors.json
  - backend/src/i18n/locales/it/errors.json
---

## Decided
- Key parity across locales was already complete; the gaps were English literals in code and English values copied into locale files. An AST scan of .tsx files (JsxText, user-facing attributes, string literals inside JSX expressions) found most of them; a grep for `label: 'Xxx'` and `|| 'Unknown'` in .ts files found the rest.
- Plural suffixes passed in as arguments (`{plural}`, `{accountsPlural}` with 's'/'ies') broke every non-English locale. They are now ICU plurals, and `frontend/src/i18n/messages.plural-suffix.guard.test.ts` rejects that placeholder shape.
- Pure modules (compareMetricRows, investment-report columns, budget-labels, ai tool-labels) hold catalog keys and take a `t` argument, never English labels.
- Register and bills CSV exports stay English on purpose (see `bills-export.ts` / `transferCsvLabel`). Report CSVs are translated.

## Tried and ruled out
- Keyboard key names (Esc, PgUp, Cmd/Ctrl+Shift+Z) and the AI tool error messages in backend `transaction-tool-prep.service.ts` (written for the LLM) were left in English.

## Watch out
- `t('...', { direction })` with an English 'to'/'from' value is the same bug as plural suffixes: use an ICU `select`.
- Translating 150+ strings goes fastest with 3 parallel subagents, each writing `/tmp/.../out-<locale>.json` keyed `ns:key`, then one script that merges them into every catalog.

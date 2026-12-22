---
title: "Shared expense links: the link row names its group directly, and row-replacing paths wait for the next task"
author: Node
date: 2026-12-22
branch: claude/issue-3214
cost: { minutes: 51, tokens: 472089 }
id: l-b3792819
scope: repo
status: active
src: agent
touches:
  - backend/src/i18n/locales/de/sharedExpenses.json
  - backend/src/i18n/locales/es/sharedExpenses.json
  - backend/src/i18n/locales/fr/sharedExpenses.json
  - backend/src/i18n/locales/hi/sharedExpenses.json
  - backend/src/i18n/locales/id/sharedExpenses.json
  - backend/src/i18n/locales/it/sharedExpenses.json
  - backend/src/i18n/locales/ja/sharedExpenses.json
  - backend/src/i18n/locales/ko/sharedExpenses.json
  - backend/src/i18n/locales/nl/sharedExpenses.json
  - backend/src/i18n/locales/pl/sharedExpenses.json
---

## Decided
- The link table has its own foreign key to the shared group as well as the composite one to the entry, although the composite one already implies it. A restore remaps ids by reading single-column references, and the restore-references guard refuses a remapped column the schema does not declare.
- A date bound the reader leaves out is counted from the bound they gave when that lies further out than the record being linked, so one bound alone never makes an empty window.
## Tried and ruled out
- Relying on the composite foreign key alone, as the first design did: restore-references.spec fails with a declaration the schema does not have.
- Taking both default bounds from the record's own date: a start date more than 60 days after it gave a window ending before it began, and the picker answered with nothing.
## Watch out
- Moving a transaction between joint accounts, and the file-import and bank-sync replace paths, delete and re-insert the row, so the link goes with it by cascade. Carrying it across is issue #3215, not a defect in the storage task.
In the code: backend/src/shared-expenses/shared-transaction-links.ts, shared-link-candidates.ts (candidateWindow), backend/src/backup/restore-references.ts.

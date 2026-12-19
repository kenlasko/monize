---
title: "The Documents settings page is full width and uses the shared summary cards and row actions, not hand-built ones"
author: Ken
date: 2026-12-19
branch: main
cost: { minutes: 3, tokens: 292663 }
id: l-e9d815ae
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
- Ken (2026-12-18): the Settings > Documents page uses the full desktop width like the other list pages, not a narrow settings column.
- Its summary is the standard SummaryCard row (coloured SummaryIcons, SummaryCardGrid) with the breakdowns drawn as colour charts; its row actions are the shared RowActions in a sticky-right cell, with RowActionSheet on long-press for phones.

## Tried and ruled out
- Hand-built text buttons per row: four of them made Actions the widest column, the table overflowed its card, and on desktop the actions scrolled out of view behind a slim scrollbar.
- A free-form Card with a dl for the summary: docs/frontend/screens-and-dialogs.md forbids it, and Ken found it drab next to every other summary.

## Watch out
- A subagent building a new list page misses these unless its brief names them: point it at screens-and-dialogs.md (summary row, list page checklist) and tables-and-registers.md (RowActions, sticky actions, long-press sheet) explicitly.

In the code: frontend/src/components/settings/documents/ (DocumentsSummary, DocumentsTable, DocumentRowActions), components/ui/SummaryCard.tsx, components/accounts/shared/SummaryCardGrid.tsx, components/ui/row-actions/.

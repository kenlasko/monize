---
title: "A control hidden with aria-hidden cannot be found by its accessible name in a test, so query it by its aria-label attribute"
author: Node
date: 2026-12-17
branch: claude/issue-3097
cost: { minutes: 15, tokens: 177255 }
id: l-726ca91b
scope: repo
status: active
src: agent
touches:
  - frontend/src/i18n/messages/de/reports.json
  - frontend/src/i18n/messages/es/reports.json
  - frontend/src/i18n/messages/fr/reports.json
  - frontend/src/i18n/messages/hi/reports.json
  - frontend/src/i18n/messages/id/reports.json
  - frontend/src/i18n/messages/it/reports.json
  - frontend/src/i18n/messages/ja/reports.json
  - frontend/src/i18n/messages/ko/reports.json
  - frontend/src/i18n/messages/nl/reports.json
  - frontend/src/i18n/messages/pl/reports.json
---

## Decided
To check that a report control keeps its space while hidden (`invisible` + `aria-hidden` + disabled), the test finds it with a selector on its `aria-label` attribute instead of a role query.
The Bar/Table switch belongs on the first toolbar row, immediately left of the refresh/export buttons (`sm:ml-auto`, as on the other reports). Only the Security/Date grouping selector, with its Month/Year choice, sits on a second, left-aligned row. Ken's choice, so the view switch sits where it does on the other reports.

## Tried and ruled out
`getByRole('group', { name: 'Date grouping', hidden: true })` does not find it. `hidden: true` lets the role query see aria-hidden elements, but the accessible name of an aria-hidden element is computed as empty, so the `name` filter never matches.
A second row holding both the view switch and the grouping, as issue #3097 first described. Ken preferred the view switch next to the actions.

## Watch out
The `@/lib/utils` mock in the Realized Gains report test replaces the whole module. Any new import from it, such as `formatChartDate` via `useChartDateFormat`, has to be added to the mock (here through `importOriginal`), or the test fails with "No export is defined on the mock".

In the code: frontend/src/components/reports/RealizedGainsReport.test.tsx, `document.querySelector('[aria-label="Date grouping"]')`; RealizedGainsGroupingControl.tsx.
The Month/Year selector is rendered and hidden under Security grouping, so the second row does not reflow.

In the code: frontend/src/components/reports/RealizedGainsReport.tsx toolbar; RealizedGainsGroupingControl.tsx; layout test in RealizedGainsReport.test.tsx.

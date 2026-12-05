---
title: A dropdown sized to its longest option needs measuring to stay on screen; a max-width cap cannot do it
author: Ken
date: 2026-11-28
branch: feat/report-period-navigation
cost: { minutes: 34, tokens: 135403 }
id: l-ea224fe1
scope: repo
status: active
src: agent
touches:
  - frontend/src/components/ui/ReportPeriodNavigator.test.tsx
  - frontend/src/components/ui/ReportPeriodNavigator.tsx
  - backend/src/i18n/locales/de/errors.json
  - backend/src/i18n/locales/es/errors.json
  - backend/src/i18n/locales/fr/errors.json
  - backend/src/i18n/locales/hi/errors.json
  - backend/src/i18n/locales/id/errors.json
  - backend/src/i18n/locales/it/errors.json
  - backend/src/i18n/locales/ja/errors.json
  - backend/src/i18n/locales/ko/errors.json
---

## Decided
- The report period list keeps its left-edge anchor and, before paint, slides left by exactly what it overflows the window (8px margin), never past the left margin.
- The shift is written to the list's style through a ref in a layout effect, not React state: the list remounts on every open, so it is measured from its natural place each time, and no setState-in-effect is needed.

## Tried and ruled out
- Capping the list with max-w-[calc(100vw-1rem)]: CSS min-width wins over max-width, so beside min-w-max the cap never applies.
- Right-anchoring the list: it would move the start the user liked, and it overflows the left instead when the selector wraps to the start of a line.

## Watch out
- jsdom lays nothing out; a test of the shift must stub getBoundingClientRect on the listbox and document.documentElement.clientWidth.

In the code:
- frontend/src/components/ui/ReportPeriodNavigator.tsx (useLayoutEffect, VIEWPORT_MARGIN)
- frontend/src/components/ui/ReportPeriodNavigator.test.tsx ("near the right edge of the window")
- MultiSelect solves the same problem with a portal and fixed positioning (components/ui/MultiSelect.tsx updatePosition)

---
title: A list of button options sized with min-w-max comes out as wide as all its options side by side
author: Ken
date: 2026-11-28
branch: feat/report-period-navigation
cost: { minutes: 3, tokens: 24155 }
id: l-f1dbf966
scope: repo
status: active
replaces: l-ea224fe1
src: agent
touches:
  - frontend/src/components/ui/ReportPeriodNavigator.test.tsx
  - frontend/src/components/ui/ReportPeriodNavigator.tsx
---

## Decided
- Options rendered as <button> in a list sized to its content (min-w-max) must be `block`: a button is inline-block, so the list's max-content width is every option laid on one line (686px under a 188px selector for five short periods). `w-full` still stacks them visually, which hides the cause.
- The period list keeps a layout-effect shift that slides it left by any real overflow of the window (8px margin), written to its style through a ref, not state.

## Tried and ruled out
- Treating it as a positioning problem first: the shift alone spread the oversized list across the whole page.
- A max-width cap: CSS min-width wins over max-width, so beside min-w-max it never applies.

## Watch out
- jsdom has no layout, so unit tests cannot catch this; it was found by measuring a static replica (the dev server's compiled CSS plus the component's classes) in headless Chromium (mcr.microsoft.com/playwright image, playwright-core). The unit test pins the `block` class instead.

In the code:
- frontend/src/components/ui/ReportPeriodNavigator.tsx (OPTION_CLASS, useLayoutEffect, VIEWPORT_MARGIN)
- frontend/src/components/ui/ReportPeriodNavigator.test.tsx

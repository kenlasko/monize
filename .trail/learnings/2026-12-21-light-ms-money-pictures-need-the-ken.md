---
title: "Light MS Money pictures need the demo user's theme preference set to light, not only the browser's colour scheme"
author: Ken
date: 2026-12-21
branch: main
cost: { minutes: 14, tokens: 99419 }
id: l-ddf9b531
scope: repo
status: active
src: agent
touches:
  - e2e/readme/03-desktop-features.spec.ts
  - e2e/readme/seed-budget-notes.ts
  - frontend/src/app/ui-styles-money.css
  - website/docs/images/ui-style-folio.png
  - website/docs/images/ui-style-money.png
  - docs/images/readme/dashboard.png
  - website/docs/images/ui-style-pebble.png
  - website/docs/images/ui-style-money-register.png
---

## Decided
- The MS Money UI style pictures (dashboard, register, both entry pictures) are light; Standard, Folio and Pebble stay dark. The README's four-up UI style row shows MS Money light, as the user asked.

## Tried and ruled out
- Switching DESKTOP_CONTEXT colorScheme to "light" alone: the seed stores theme "dark" in the demo user's preferences, and the stored preference wins over prefers-color-scheme, so the pictures came out dark.

## Watch out
- For the run only, make useStyle patch `theme: uiStyle === 'money' ? 'light' : 'dark'` along with uiStyle and colorTheme, run `--grep "the money UI style"`, then revert the spec. The finally block's useStyle('standard', 'default') then puts dark back.
- MS Money's font stack starts Tahoma, Verdana, Segoe UI; on a Linux capture machine it renders in DejaVu Sans.

In the code: e2e/readme/03-desktop-features.spec.ts (useStyle), e2e/readme/seed-budget-notes.ts (theme: 'dark'), frontend/src/app/ui-styles-money.css (--font-sans).

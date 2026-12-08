---
title: "README and website pictures: the site shows the guide's own screenshots, and a capture run must stay under the 15-minute sign-in"
author: Ken
date: 2026-12-08
branch: docs/refresh-screenshots-ui-styles
cost: { minutes: 1, tokens: 2292 }
id: l-b7a88181
scope: repo
status: active
src: agent
touches:
  - e2e/readme/03-desktop-features.spec.ts
  - e2e/readme/seed-budget-notes.ts
  - website/assets/js/app.js
  - e2e/readme/README.md
  - docker-compose.prod.yml
---

## Decided
- The website home page loads every screenshot from the user guide's `website/docs/images/`, not from its own copies or the old wiki (which still serves as a fallback). Its 44 shots were wiki copies from August; the guide's are retaken with the app, so one set now serves both. The local copy folder and its fetch scripts were deleted.
- The Folio and Pebble pictures (`ui-style-*`) are taken by the README capture into `website/docs/images/`, shown in the guide's Theme and Colour Theme section, and linked from the README, so one file serves all three. The docs build refuses an image no guide page shows, which is why the guide references them.
- The README seed restores the demo seed's own dashboard order and widget sizes (imported from the backend demo seed), minus Insights. Keeping the current order left gaps once the demo seed started sizing widgets to 12-column rows.

## Tried and ruled out
- Running the whole capture (seed plus five spec files) in one go: on this machine it took 17 minutes, past the 15-minute access token, and the later specs failed with 401, "Missing CSRF token" or the sign-in page. Run 01-03 and 04-05 as two runs, deleting the saved session before each.
- Keeping the current dashboard widgets and only filtering out Insights: an earlier run had already replaced the order and the upcoming-bills size, so the damage stayed.

## Watch out
- The register remembers its search per browser context: the receipt picture leaves "Avenida" behind for later pictures in 03 unless cleared.
- "Coffee run" is a tag, and Pebble's register does not show tags.
- Pebble shows "Showing 1 - N of" twice, so the locator needs `.first()`.

In the code: e2e/readme/03-desktop-features.spec.ts (UI style tests), e2e/readme/seed-budget-notes.ts (seedPreferences), website/assets/js/app.js (LOCAL), e2e/readme/README.md. Capture against an image without building: `docker compose -p shots -f docker-compose.prod.yml -f <override with registry images, RATE_LIMIT_MAX=100000>` with DEMO_MODE=true to seed, then false; Playwright in mcr.microsoft.com/playwright:v1.65.1-noble with --network host, CI=1, BASE_URL=http://localhost:3001; ffmpeg and ImageMagick installed into that image for readme:gifs and readme:optimize.

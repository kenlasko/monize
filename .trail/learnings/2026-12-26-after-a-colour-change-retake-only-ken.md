---
title: "After a colour change, retake only the guide pictures it alters, found by putting the old colours back at capture time"
author: Ken
date: 2026-12-26
branch: fix/status-text-contrast
cost: { minutes: 1, tokens: 2442 }
id: l-5c3a9427
scope: repo
status: active
src: agent
touches:
  - e2e/readme/session.ts
  - e2e/docs-screenshots/capture.ts
  - e2e/docs-screenshots/import-files.ts
  - e2e/docs-screenshots/currency-management.spec.ts
  - e2e/readme/03-desktop-features.spec.ts
  - docker-compose.e2e.yml
  - website/README.md
---

## Decided
- A change to light-mode text colours touches some guide pictures and not others, and a plain before/after comparison with the committed files cannot tell which, because demo dates and data move between runs. So each picture is taken, then the old colours are put back on the same page and it is taken again; only pictures where the two differ belong in the PR. Repeat shots of an unchanged page came out identical on all but two of 265, so the signal is clean. About 76 of those 265 changed.
- The capture helper and any spec fixes for this live outside the repo and are mounted over the originals in the Playwright container, so the PR carries pictures only.

In the code: a copy of `e2e/readme/session.ts` whose `shoot()` also injects a style tag setting `--text-color-*` back to `var(--color-*)` under `html:not(.dark)`, and logs `differingPixels` for the two frames.

## Tried and ruled out
- Only running the guide capture: it misses the four light MS Money pictures, which the README capture takes into the guide's image folder. The README's own pictures and recordings are dark, so a light-only change leaves them alone.
- Restarting a stopped capture stack and carrying on: its database is in memory, so any restart of Docker or WSL empties it. Register the admin and run both seeds again; pictures already on disk are still good, but check the last few for zero-byte files.

In the code: `ui-style-money*.png` come from `e2e/readme/03-desktop-features.spec.ts`; the tmpfs is on `postgres` in `docker-compose.e2e.yml`.

## Watch out
- Fifteen guide pictures could not be retaken on 2026-12-26 because their specs had fallen behind the app, not because of the colour change. No CI job runs these specs, so they break silently. Causes read from the errors and the source; the fixes had not been run when this was written:
  - The import wizard steps and the stored-rates card look for the old `shadow` and `rounded-lg` classes. Cards now carry `ui-card`, which `cardOf` in `capture.ts` finds.
  - The currency pictures wait for a US dollar row, and the demo data has USD inactive.
  - The email warning on the emergency access page is not a `ui-card`, so `cardOf` finds nothing.
  - The Assets vs Liabilities widget is no longer in the demo layout, and the spec does not add it.
  - "Investment Income" and "Expected per paycheque" each match more than one element.
  - The Google Places picture clicks "Set up", which is hidden when `GOOGLE_PLACES_API_KEY` is set, as `website/README.md` says to do for the capture stack.
- A failure in the CSV wizard specs also skips the seven pictures after it, because they run in order.

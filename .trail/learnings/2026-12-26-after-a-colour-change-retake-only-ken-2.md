---
title: "After a colour change, retake only the guide pictures it alters, and expect some capture specs to have fallen behind the app"
author: Ken
date: 2026-12-26
branch: fix/status-text-contrast
cost: { minutes: 22, tokens: 105002 }
id: l-ca3aa008
scope: repo
status: active
replaces: l-5c3a9427
src: agent
touches:
  - e2e/readme/session.ts
  - e2e/docs-screenshots/capture.ts
  - e2e/docs-screenshots/import-files.ts
  - e2e/docs-screenshots/backup-and-restore.spec.ts
  - e2e/readme/03-desktop-features.spec.ts
  - website/README.md
---

## Decided
- Comparing new pictures with the committed ones cannot show what a colour change altered, because demo dates and data move between runs. So each picture is taken, the old colours are put back on the same page, and it is taken again; it is kept only when the two differ. 92 of 326 light pictures did. Identical repeats differed by at most 10 pixels and the smallest real change was 18, so 18 was the cut-off.
- The patched capture helper and specs were mounted over the originals in the Playwright container, so the PR carries pictures only.

In the code: a copy of `shoot()` in `e2e/readme/session.ts` that injects `--text-color-*: var(--color-*)` under `html:not(.dark)` and logs `differingPixels`.

## Tried and ruled out
- Running only the guide capture: the four light MS Money pictures come from the README capture (`e2e/readme/03-desktop-features.spec.ts`).
- Carrying on after Docker or WSL restarted: the capture stack's database is in memory, so the admin and both seeds have to be run again. Pictures on disk are good apart from zero-byte ones at the end.

## Watch out
No CI job runs these specs, so they break silently. On 2026-12-26 sixteen failed, and temporary fixes for fourteen of them worked:
- `stepCard` and the stored-rates card look for the old `shadow` and `rounded-lg` classes; cards carry `ui-card` now.
- The currency pictures wait for a US dollar row, but USD is inactive in the demo data. A BTC-CAD row works.
- The emergency access email warning is not a `ui-card`; use the heading's parent.
- `assets-liabilities` is no longer in the demo dashboard; add it to `OPT_IN_WIDGETS`.
- "Investment Income" and "Expected per paycheque" match several elements.
- The cross-currency split looks for its category option inside the row; the list opens outside it.
- Not retaken: the CSV type column (the "Sign" label now holds a help tooltip, so an exact match fails) and the Google Places dialog ("Set up" is hidden once `GOOGLE_PLACES_API_KEY` is set, as `website/README.md` asks).
- A pass is not proof: `backup-restore-form` passed but framed the whole settings card, because `cardOf` skips the amber box. Compare sizes with the committed pictures.

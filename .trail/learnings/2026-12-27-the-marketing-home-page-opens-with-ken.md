---
title: The marketing home page opens with the whole program and names both Microsoft Money and Quicken
author: Ken
date: 2026-12-27
branch: feat/website-hero
cost: { minutes: 41, tokens: 686237 }
id: l-c9d029d5
scope: repo
status: active
src: agent
touches:
  - website/index.html
  - website/assets/css/styles.css
  - website/assets/js/app.js
  - website/README.md
  - frontend/src/test/website-home-facts.test.ts
---

## Decided
On 2026-12-26 Ken asked for a new first section on the marketing home page. Ken did not like its look, and wanted it to show the overall functionality and to say that Monize replaces Quicken as well as Microsoft Money. So the headline names both, the picture is the whole dashboard, and a row of functions sits under it on the first screen. The Money import's balance check moved to the section about switching.

## Tried and ruled out
- Leading with the balance check: it proves the import, but it reads as a table of zeros and leaves Quicken users out.
- "The replacement for Microsoft Money and Quicken" as the headline: "The" ends up alone on a line and the functions fall below the first screen.

## Watch out
- Only a Money or KMyMoney file is checked against its balances. A Quicken export is not, and its scheduled transactions do not come across, so the page must not promise either.

In the code: `#top` and `a[data-tour]` in `website/index.html`; `.hero-art`, `.does` and `--field` in `styles.css`. Each `data-tour` has to name a tour screen (`website-home-facts.test.ts`).

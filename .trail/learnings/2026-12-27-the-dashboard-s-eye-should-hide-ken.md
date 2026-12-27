---
title: "The dashboard's eye should hide every amount in the top section, its automatic switching should stop once touched, and overdrawing bills should always be listed"
author: Ken
date: 2026-12-27
branch: feat/website-hero
cost: { minutes: 1, tokens: 2445 }
id: l-aa081fbb
scope: repo
status: active
src: agent
touches:
  - website/docs/dashboard.md
  - docker-compose.e2e.yml
  - website/README.md
---

## Decided
Ken (2026-12-27) chose these after a design critique of the dashboard.
- The bills card always lists a bill that takes its account below zero, whatever its reminder window, and names the account and the date. A reader told "nothing upcoming" before an overdraft leaves reassured and the payment bounces.
- The eye hides every amount in the top section, because assets less liabilities (or holdings plus cash) give away the hidden figure, and the user guide promises it cannot be read over your shoulder. Widgets keep showing their own amounts.
- The top section alternates between net worth and portfolio by default, but pauses on hover or focus and stops for good after a manual choice, because a swap drops keyboard focus and changes the figure being read.

In the code: `upcomingOccurrences` in `upcoming-occurrences.ts`, the per-style bills lists, `HeroHeadline` in `hero-parts.tsx`, `useHeroCycle.ts`; the guide text is in `website/docs/dashboard.md`.

## Tried and ruled out
Offered and not chosen: widgets following the eye too; hiding the headline alone and rewording the guide; turning the alternation off by default. Ken picked from options and gave no reasons.

## Watch out
- To review the dashboard with demo data beside a running dev stack, run `docker-compose.e2e.yml` under its own project name with an override for the ports (`!override`), `PUBLIC_APP_URL` and `CORS_ORIGIN`, then the seed steps in `website/README.md`.
- Dark mode emulation over a shared remote browser dropped back to light in some loads, so check the page is dark before trusting a dark measurement.

---
title: "The marketing home page's loud section sells the breadth of Monize, not reconciling"
author: Ken
date: 2026-12-31
branch: main
cost: { minutes: 6, tokens: 63065 }
id: l-441c348e
scope: repo
status: active
replaces: l-73183f3c
src: agent
touches:
  - website/index.html
  - website/assets/css/styles.css
  - website/README.md
  - frontend/src/test/website-home-facts.test.ts
---

## Decided
- Ken (2026-12-31) had the large "It has to match the statement" banner removed: reconciling is not one of the big selling points of Monize, and the focus should be on the breadth of its financial coverage.
- Claude chose how: the one loud teal section stays, but now carries the six main areas (accounts, investments, loans and mortgages, budgets, bills and forecast, taxes) because it is the page's peak and breadth is what it should sell. Supporting features sit in the quiet list below it. Reconciling is one linked sentence under Accounts.
- The four looks stay as cuts of one register side by side, because whole pictures at half width could not be read. No new font, and no motion that starts by itself.
- Ken (2026-12-31) had "Who wrote it, and should that worry you?" replaced. The section should say that AI wrote Monize, show how much care went into structure, layout and security, and make the same statement about security guarantees that all software makes.
- The README keeps its own fuller warning, and the section links to it. Only the home page changed.

## Tried and ruled out
- "Each account can be reconciled with its statement": brokerage accounts have no Reconcile action, so the page must not say every account does.
- Naming database-enforced isolation between users as proof of care: it is optional, so the page must not present it as always on.

## Watch out
- The areas in the hero's first sentence each need an entry in the teal section; the home facts test compares them.
- The offsets that place the four looks are pixels into a 1200px-wide picture (960px on a phone). A cut from the right edge alone showed "$470" for "$2,470" on narrow screens.

In the code: `#features`, `.ground`, `.cover`, `.index` and `.slice` in `website/index.html` and `styles.css`.
- Every claim of care has to stay true. The home facts test checks that the release job waits for the tests, the package audit and the security scan the section relies on. The third-party audit rests on the README's word; no report from it is in the repo.

In the code: `#made` in `website/index.html`, `prepare-release` in `.github/workflows/ci.yml`.

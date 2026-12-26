---
title: "Design work serves the meticulous record-keeper first, and new screens aim for WCAG 2.2 AA"
author: Ken
date: 2026-12-26
branch: main
cost: { minutes: 4, tokens: 130716 }
id: l-28f606ff
scope: repo
status: active
src: agent
touches:
  - PRODUCT.md
  - README.md
---

## Decided
Ken (2026-12-26) chose the meticulous record-keeper as the primary user: someone coming from Microsoft Money or Quicken who enters, categorizes and reconciles everything. When needs conflict, dense registers and exact figures win over guidance and simplicity. Self-hosters, households and desktop-only users are secondary.
Ken also chose WCAG 2.2 AA as the accessibility target for new and changed screens.

## Tried and ruled out
Ken picked from options and gave no reasons, so the notes below describe the options, not Ken's reasoning.
Self-hoster as the primary user: offered, not chosen.
Everyday household as the primary user: offered, not chosen. It would have put guidance and simplicity ahead of density.
No single priority: offered, not chosen. Each screen would have been weighed separately.
WCAG 2.1 AA: offered, not chosen. It lacks the 2.2 additions such as minimum target size, which the code already cites.
Recording current practice with no formal standard: offered, not chosen.

## Watch out
The accessibility target is a goal for future work. No full audit is on record, so do not write that the app conforms.
The secondary users, the voice notes and the five product principles were inferred from the repo and not confirmed one by one by Ken.

In the code: PRODUCT.md (Users, Product Principles, Accessibility & Inclusion), written by /impeccable init.

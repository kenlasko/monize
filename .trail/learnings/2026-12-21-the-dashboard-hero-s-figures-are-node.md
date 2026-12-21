---
title: "The dashboard hero's figures are hidden from an eye, together, and the choice is kept in this browser"
author: Node
date: 2026-12-21
branch: claude/issue-3198
cost: { minutes: 8, tokens: 112486 }
id: l-50f59bc8
scope: repo
status: active
replaces: l-6f0f31e0
src: agent
touches:
  - frontend/src/i18n/messages/de/dashboard.json
  - frontend/src/i18n/messages/es/dashboard.json
  - frontend/src/i18n/messages/fr/dashboard.json
  - frontend/src/i18n/messages/hi/dashboard.json
  - frontend/src/i18n/messages/id/dashboard.json
  - frontend/src/i18n/messages/it/dashboard.json
  - frontend/src/i18n/messages/ja/dashboard.json
  - frontend/src/i18n/messages/ko/dashboard.json
  - frontend/src/i18n/messages/nl/dashboard.json
  - frontend/src/i18n/messages/pl/dashboard.json
---

## Decided
Issue #3198 (kenlasko): the eye beside the hero's headline figure (or a tap on the figure or its dots) hides or shows it at any time, with no trip to Hero settings. One `hidden` flag in the browser store covers both sets, so hiding net worth hides the portfolio value and showing one shows the other. That flag is stored in localStorage and outlasts a reload or a logout. The Hero settings switch (`maskHeadline`, "Hide the figures at the start of every visit") is now only a default: when on, every dashboard mount sets hidden=true (startVisit, in a layout effect so nothing flashes), for a reader who showed the figures and forgot to hide them. Turning that default on hides at once; turning it off leaves the current state alone. Still per-browser, never sent to the account.

## Tried and ruled out
Keeping "revealed" as local state in each HeroHeadline (the #3195 design): the net worth and portfolio sets each had their own state, so revealing one left the other masked, and nothing survived a reload.

## Watch out
An entry stored before `hidden` existed rehydrates as hidden when its maskHeadline was on.
ToggleSwitch puts its label only in aria-label; a settings switch needs visible text beside it (here a <label> wrapping the switch and a span, so a tap on the text flips it).

In the code: frontend/src/store/heroMaskStore.ts (key monize-hero-mask), frontend/src/components/dashboard/hero-parts.tsx (HeroHeadline), DashboardHero.tsx (startVisit), DashboardHeroSettingsModal.tsx (HeroSwitch).

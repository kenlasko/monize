---
title: "The dashboard hero's headline mask is a per-browser choice, not an account setting"
author: Node
date: 2026-12-21
branch: claude/issue-3195
cost: { minutes: 3, tokens: 40745 }
id: l-6f0f31e0
scope: repo
status: active
src: agent
touches:
  - frontend/src/components/dashboard/DashboardHero.test.tsx
  - frontend/src/components/dashboard/DashboardHero.tsx
  - frontend/src/components/dashboard/DashboardHeroSettingsModal.test.tsx
  - frontend/src/components/dashboard/DashboardHeroSettingsModal.tsx
  - frontend/src/components/dashboard/widget-config.hero.test.ts
  - frontend/src/components/dashboard/widget-config.ts
  - frontend/src/i18n/messages/de/dashboard.json
  - frontend/src/i18n/messages/en/dashboard.json
  - frontend/src/i18n/messages/es/dashboard.json
  - frontend/src/i18n/messages/fr/dashboard.json
---

## Decided
Issue #3195: whether the hero's headline figure opens masked is kept in this browser's localStorage, not in user_preferences or the hero's dashboardWidgetConfig slice. kenlasko asked for it to be per-browser so a phone can hide the figure while a desktop shows it. The Hero settings dialog stages the switch and writes it to the browser store only after its Save succeeds; it is never sent to the server. There is no account-wide default. Whether the figure is revealed is local state in HeroHeadline and never stored, so every visit opens masked.

## Tried and ruled out
Storing it as dashboardWidgetConfig['dashboard-hero'].maskHeadline: that syncs to every device, which is what the maintainer did not want.

## Watch out
src/test/ui-conventions.test.ts bans any `role="tooltip"` literal outside InfoTooltip, even inside a CSS selector string. To tell a tap on the partial-total popover (portalled, but React bubbles its clicks) from a tap on the figure, check event.currentTarget.contains(target) instead.
Masked, the figure drops its red colour: the colour alone says the net worth is negative.

In the code: frontend/src/store/heroMaskStore.ts (key monize-hero-mask, listed in persisted-storage.guard.test.ts), frontend/src/components/dashboard/hero-parts.tsx (HeroHeadline, HeroHeadlineMaskContext), DashboardHero.tsx, DashboardHeroSettingsModal.tsx.

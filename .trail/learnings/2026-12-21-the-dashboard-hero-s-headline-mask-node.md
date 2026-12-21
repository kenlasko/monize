---
title: "The dashboard hero's headline mask is a hero setting, not a user preference column"
author: Node
date: 2026-12-21
branch: claude/issue-3195
cost: { minutes: 9, tokens: 136021 }
id: l-6f0f31e0
scope: repo
status: active
src: agent
touches:
  - frontend/src/components/dashboard/hero-parts.test.tsx
  - frontend/src/components/dashboard/hero-parts.tsx
  - frontend/src/i18n/messages/de/dashboard.json
  - frontend/src/i18n/messages/es/dashboard.json
  - frontend/src/i18n/messages/fr/dashboard.json
  - frontend/src/i18n/messages/hi/dashboard.json
  - frontend/src/i18n/messages/id/dashboard.json
  - frontend/src/i18n/messages/it/dashboard.json
  - frontend/src/i18n/messages/ja/dashboard.json
  - frontend/src/i18n/messages/ko/dashboard.json
---

## Decided
Issue #3195: the "hide the headline figure until tapped" switch lives in the hero's own settings slice (dashboardWidgetConfig['dashboard-hero'].maskHeadline), set from Hero settings, so it needed no migration or backend change. The revealed state is local to HeroHeadline and never stored; the mask is passed to both sets through a context DashboardHero provides, and the header copy of the figure is masked by handing the mask to useCollapsingHeaderTitle.

## Watch out
src/test/ui-conventions.test.ts bans any `role="tooltip"` literal outside InfoTooltip, even inside a CSS selector string. To tell a tap on the partial-total popover (portalled, but React bubbles its clicks) from a tap on the figure, check event.currentTarget.contains(target) instead.
Masked, the figure drops its red colour: the colour alone says the net worth is negative.

In the code: frontend/src/components/dashboard/hero-parts.tsx (HeroHeadline, HeroHeadlineMaskContext), widget-config.ts (maskHeadline).

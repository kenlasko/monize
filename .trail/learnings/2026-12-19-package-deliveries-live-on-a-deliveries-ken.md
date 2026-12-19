---
title: "Package deliveries live on a Deliveries tab in Email Receipts, not a report, and pie charts carry slice labels instead of a legend"
author: Ken
date: 2026-12-19
branch: feat/deliveries-tab-and-tour
cost: { minutes: 5, tokens: 94364 }
id: l-df3625fe
scope: repo
status: active
src: agent
touches:
  - frontend/src/i18n/messages/en/emailReceipts.json
  - frontend/src/components/transactions/ReferenceNumberInput.tsx
  - frontend/src/components/transactions/ReferenceNumberInput.test.tsx
  - frontend/src/components/dashboard/DonutCalloutChart.tsx
  - frontend/src/components/email-receipts/EmailReceiptsHub.tsx
---

## Decided
- Ken (2026-12-19): the Delivery Status report (Reports > Maintenance) is removed. Everything it showed (current and past packages with timelines, time in each status, unmatched emails with Link / Dismiss) moves to a Deliveries tab on the Email Receipts page, with stat tiles and charts.
- Ken (2026-12-19): the Email Receipts Overview should be colourful and use pie or bar charts where they fit. A pie or donut chart puts labels on its slices (callouts) instead of a legend.
- The Reference Number field in the transaction form carries a ? help saying the shop's order number there is how shipping emails find the purchase, with a Learn more link to the Email Receipts guide. The link opens the help panel, so an unsaved form is not left behind.

## Watch out
- Links that pointed at /reports/delivery-status now go to /email-receipts?tab=deliveries.

In the code:
- Donut with labels: DonutCalloutChart (frontend/src/components/dashboard/DonutCalloutChart.tsx) with view="callouts".
- Hub tabs: EMAIL_RECEIPTS_TABS in frontend/src/components/email-receipts/EmailReceiptsHub.tsx.
- Ref # help: frontend/src/components/transactions/ReferenceNumberInput.tsx, shared by the normal and split field layouts.

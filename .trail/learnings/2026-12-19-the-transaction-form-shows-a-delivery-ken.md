---
title: "The transaction form shows a Delivery section only when Monize detected a package, never a manual Track delivery prompt"
author: Ken
date: 2026-12-19
branch: main
cost: { minutes: 10, tokens: 99753 }
id: l-ce7aad88
scope: repo
status: active
src: agent
touches:
  - docs/specs/delivery-tracking.md
  - frontend/src/components/deliveries/DeliveryProgress.test.tsx
  - frontend/src/components/deliveries/DeliveryProgress.tsx
  - website/docs/deliveries.html
  - website/docs/deliveries.md
  - website/docs/search-index.json
---

## Decided
Ken (2026-12-18): delivery tracking is meant to be automatic, from what the transaction already carries (Ref #, payee, date) matched against the mailbox emails. The edit form shows the Delivery section only once a delivery is matched to the transaction. With none, the form renders nothing for it: no empty state, no loading skeleton, no "Track delivery" button.

## Tried and ruled out
The first build (spec section 10) always drew the section on a saved transaction, with "This purchase is not being tracked" and a manual "Track delivery" / "Start tracking" panel. Ken rejected it as clutter above the form's usual fields.

## Watch out
POST /deliveries (manual start) is kept: the docs-screenshot e2e spec seeds deliveries through it. It has no UI caller now. DeliveryStatusForm's `withPackageFields` and the en keys `none`, `actions.track`, `actions.startTracking`, `toasts.tracking`, `toasts.trackFailed`, `form.trackingNumber`, `form.carrier` are left unused by this change.
The matcher does not use the amount.

In the code: frontend/src/components/deliveries/DeliveryProgress.tsx returns null while loading or with zero deliveries; docs/specs/delivery-tracking.md section 10; website/docs/deliveries.md.

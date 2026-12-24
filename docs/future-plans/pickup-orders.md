# Pickup orders: plan

Companion files: [`pickup-orders-tasks.md`](./pickup-orders-tasks.md) (the task
list) and `docs/specs/pickup-orders.md` (the
specification every task is held to).

Status: **approved** by the maintainer on 2026-12-24, written against `main` at
`4b66b5b475`. One branch, `feat/pickup-orders`, and one PR.

## 1. Assumptions a fresh session must restate

- Delivery tracking is built and on `main`; its specification is
  `docs/specs/delivery-tracking.md`. A pickup is a delivery with two more
  statuses, not a second feature: same tables, pass, matcher, locks and API.
- Adding a status is felt in every place that compares one with `delivered`.
  Those comparisons mean one of two things: "is it finished" (now two statuses)
  or "did it reach the door" (still one). Each is decided on its own.
- The pass reads the newest email first, so no rule may depend on the order
  events arrive in, only on `occurred_at`.
- No row is rewritten by the upgrade, and no email is read again on its own.

## 2. Shape of the change

| Layer | What |
|---|---|
| `database/` | one migration that replaces `chk_deliveries_status` and `chk_delivery_events_status` with the eight-value lists; `schema.sql` in the same commit |
| `backend/src/deliveries/` | `delivery-status.ts` (the list, `FINISHED_STATUSES`, `isFinishedStatus`, `countedStatuses`, `computeDeliveryState`); both entities' `@Check`; `deliveries-read.ts`; `match/choose-delivery.ts`; `match/match-delivery-event.ts`; `delivery-recorder.ts` (`LockedDelivery` gains `statusAt`) |
| `backend/src/deliveries/detect/` | the 17 phrase tables, the `conditional` list and its rule in `read-delivery-status.ts`; the AI prompt in `delivery-status-ai.service.ts` |
| `backend/src/transactions/` | the register enrichment in `transactions.service.ts` |
| `frontend/` | `types/delivery.ts`; `components/deliveries/` (path, stepper, timeline, summary, tiles, badge, colours, card); `components/dashboard/DeliveriesWidget.tsx`; the `deliveries` and `dashboard` catalogs |
| `docs/`, `website/`, `e2e/` | INV-DELIVERY-001; `docs/specs/delivery-tracking.md` where it says six; `website/docs/deliveries.md` and its screenshots |

## 3. What to run and what should be observed

Per `AGENTS.md` "Required before you push". Expected signals, not flakes:

- `delivery-status.contract.spec.ts` is red until the constant, `schema.sql` and
  both entities agree.
- The type checker names every phrase table and colour map that lacks a status,
  because each is a `Record<DeliveryStatus, ...>`.
- "every language reads every status with at least one phrase"
  (`read-delivery-status.spec.ts`) is red until all 17 tables have both.

## 4. Risks

- **A shop's "we'll tell you when it's ready" read as ready.** Held by the
  conditional phrases and a case per language.
- **Marketing** ("ready for pickup in 2 hours"). Held by keeping the bare phrase
  to the start of the subject, the conditional list, and "reads nothing" cases.
- **The carrier's pickup read as the person's.** Held by never giving ambiguous
  wording to `collected`, and by the date rule of the specification's section 3.
- **A split order losing its shipped half.** Held by the added row of section 5.
- **A missed `delivered` comparison** leaves a collected order open for ever.
  Held by `isFinishedStatus` and by a grep of both layers in the review.

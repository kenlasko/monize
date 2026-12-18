# Delivery tracking: agent task list

> Companion to [`delivery-tracking.md`](./delivery-tracking.md) (the plan) and
> `docs/specs/delivery-tracking.md` (the spec).
> Do the tasks in dependency order and mark each one done.

## Task graph

| ID | Task | Depends on | Status |
|----|------|-----------|--------|
| S1 | Spec and plan committed | -- | [x] |
| D1 | Migration, `schema.sql`, entities, backup and RLS classification | S1 | [x] |
| B1 | Pure units: statuses, status rules, tracking number, sender domain, matcher, delivery choice | S1 | [x] |
| B2 | `DeliveriesService`: record, match, recompute, reads, manual override; controller and DTOs | D1, B1 | [x] |
| B3 | `DeliveryScanService` in the poll; AI fallback; rematch after a transaction create or update | B2 | [x] |
| B4 | Register enrichment: `deliveryStatus`, `deliveryCount` | D1 | [x] |
| F1 | Types, API client, `DeliveryStatusBadge` on the row, `DeliveryProgress` in the form | B2, B4 | [x] |
| F2 | Report `delivery-status` and widget `deliveries` | F1 | [x] |
| X1 | Invariants in `docs/system-invariants.md`, website page | B3, F2 | [x] |
| T1 | Translate every locale, backend and frontend | F2 | [x] |

Definition of done per layer: `AGENTS.md` "Required before you push".

# Delivery tracking: agent task list

> Companion to [`delivery-tracking.md`](./delivery-tracking.md) (the plan) and
> [`../specs/delivery-tracking.md`](../specs/delivery-tracking.md) (the spec).
> Do the tasks in dependency order and mark each one done.

## Task graph

| ID | Task | Depends on | Status |
|----|------|-----------|--------|
| S1 | Spec and plan committed | -- | [x] |
| D1 | Migration, `schema.sql`, entities, backup and RLS classification | S1 | [ ] |
| B1 | Pure units: statuses, status rules, tracking number, sender domain, matcher, delivery choice | S1 | [ ] |
| B2 | `DeliveriesService`: record, match, recompute, reads, manual override; controller and DTOs | D1, B1 | [ ] |
| B3 | `DeliveryScanService` in the poll; AI fallback; rematch after a transaction create or update | B2 | [ ] |
| B4 | Register enrichment: `deliveryStatus`, `deliveryCount` | D1 | [ ] |
| F1 | Types, API client, `DeliveryStatusBadge` on the row, `DeliveryProgress` in the form | B2, B4 | [ ] |
| F2 | Report `delivery-status` and widget `deliveries` | F1 | [ ] |
| X1 | Invariants in `docs/system-invariants.md`, website page | B3, F2 | [ ] |
| T1 | Translate every locale, backend and frontend | F2 | [ ] |

Definition of done per layer: `AGENTS.md` "Required before you push".

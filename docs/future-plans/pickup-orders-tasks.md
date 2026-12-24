# Pickup orders: agent task list

> Companion to [`pickup-orders.md`](./pickup-orders.md) (the plan) and
> `docs/specs/pickup-orders.md` (the spec, "S" below).
> Do the tasks in dependency order and mark each one done.

## Task graph

| ID | Task | Depends on | Deploy impact | Agent | Status |
|----|------|-----------|---------------|-------|--------|
| PU1 | Spec and plan committed | -- | none | -- | [x] |
| PU2 | Backend: the statuses, what an event counts as, matching, reads, register, migration | PU1 | neutral | `model:opus` `effort:high` | [ ] |
| PU3 | Backend: reading the emails in 17 languages, conditional phrases, AI prompt | PU1 | neutral | `model:opus` `effort:high` | [ ] |
| PU4 | Frontend: types, path, stepper, timeline, summary, names, colours, pill | PU2 | visible | `model:sonnet` `effort:high` | [ ] |
| PU5 | Frontend: the tile, waiting orders first, "Mark as picked up" on card and widget | PU4 | visible | `model:sonnet` `effort:high` | [ ] |
| PU6 | Invariants, the delivery specification, user page, screenshots | PU5 | none | `model:sonnet` `effort:medium` | [ ] |
| PU7 | Translate every locale | PU5 | none | `model:sonnet` `effort:medium` | [ ] |

Definition of done per layer: `AGENTS.md` "Required before you push".

## PU2: statuses, counting, matching, reads

Files: `backend/src/deliveries/delivery-status.ts`, both entities,
`deliveries-read.ts`, `delivery-recorder.ts`, `match/choose-delivery.ts`,
`match/match-delivery-event.ts`, the enrichment in
`backend/src/transactions/transactions.service.ts`, one migration,
`database/schema.sql`, `dto/delivery-response.ts` (comments), their specs and
`backend/test/integration/deliveries.integration.spec.ts`.

Acceptance: S 2, 3, 5, 6, 8 and their rows of S 12. No comparison with
`"delivered"` is left that means "finished". `FINISHED_STATUSES` reaches SQL as a
parameter, never as a second literal list.

## PU3: reading the emails

Files: `backend/src/deliveries/detect/` (tables, `language-phrases.ts`,
`read-delivery-status.ts`) and `delivery-status-ai.service.ts`, with their specs.

Acceptance: S 4 and its rows of S 12, in every language. The anchor prefilter
and its equality test cover the conditional phrases.

## PU4: the status model on the client

Files: `frontend/src/types/delivery.ts` and, in
`frontend/src/components/deliveries/`, the path, `DeliveryStepper.tsx`,
`DeliveryPackageDetails.tsx`, `DeliveryStatusBadge.tsx`, `DeliveryStatusForm.tsx`,
`delivery-timeline.ts`, `delivery-summary.ts`, `delivery-status-colors.ts`; the
English `deliveries` catalog and the pseudo-locale.

Acceptance: S 8 and 9 except the tile, the ordering and the button. Status names
come from one hook, so a store pickup's "Being prepared" is decided once.

## PU5: acting on a waiting order

Files: `DeliveriesTab.tsx`, `DeliveriesSummaryTiles.tsx`,
`DeliveryPackageCard.tsx`, `frontend/src/components/dashboard/DeliveriesWidget.tsx`,
one shared hook for the click, one shared ordering helper, the English catalogs.

Acceptance: the tile, the ordering and the button of S 9. A failed click says so
and leaves the row as it was; nothing interactive sits inside a link.

## PU6: documents

Files: INV-DELIVERY-001 in `docs/system-invariants.md`;
`docs/specs/delivery-tracking.md` sections 2, 3, 5, 6, 8, 9 and 10, each stating
the new fact or pointing to the pickup specification; `website/docs/deliveries.md`
and its built pages; `e2e/docs-screenshots/deliveries.spec.ts` with a waiting order.

## PU7: translations

Every key PU4 and PU5 added or changed in every locale but `en` and `xx`,
including the changed meaning of `status.picked_up` ("With carrier").

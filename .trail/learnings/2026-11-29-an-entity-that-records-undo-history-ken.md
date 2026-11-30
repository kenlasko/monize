---
title: "An entity that records undo history must have an undo handler, which the entity-type union now enforces"
author: Ken
date: 2026-11-29
branch: fix/undo-unsupported-entity-types
cost: { minutes: 1, tokens: 8637 }
id: l-d65b55ae
scope: repo
status: active
src: agent
touches:
  - backend/src/action-history/action-history-entity-type.ts
  - backend/src/action-history/action-history.institution-report.spec.ts
  - backend/src/action-history/action-history.service.ts
  - backend/src/action-history/institution-undo.ts
  - backend/src/action-history/undo-references.ts
  - backend/src/institutions/institutions.service.spec.ts
  - backend/src/institutions/institutions.service.ts
---

## Decided
- record() takes a string-literal union of entity types and executeUndo's switch is exhaustive over it, because the stored column is a plain string and two types (institution, investment_report) recorded history with no handler; undo always takes the newest entry, so one unhandled entry blocked every older undo.
- Institution logos stay out of history snapshots, because a logo up to 512 KB as base64 pushes the entry past the history size cap and the entry is then not recorded at all. A restored institution comes back without a logo; a replay that changes the website clears the cached one so the row never shows the other site's icon.
- Deleting an institution records the accounts it unlinks, read under a row lock in the same transaction, because ON DELETE SET NULL otherwise loses which accounts to relink; the relink is a compare-and-set that skips accounts reassigned since.
- A restore that would take a name another institution now holds refuses with the service's own name-conflict message before writing, because the raw unique violation otherwise surfaces as a generic error and blocks the undo stack again.

## Tried and ruled out
- Refusing undo of an old institution update that has no beforeData: it would block the undo stack, the failure this fixed. Such entries are marked undone without a change, as the simple replay already does.

## Watch out
- Any new entity type has to be added to the union and get a case, or tsc fails; the generic snapshot replay is enough when the snapshot holds every restorable column and nothing references the table.

In the code:
- backend/src/action-history/action-history-entity-type.ts, institution-undo.ts, undo-references.ts
- backend/src/institutions/institutions.service.ts: historySnapshot, remove()

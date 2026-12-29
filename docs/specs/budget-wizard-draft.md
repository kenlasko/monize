# Budget wizard draft

Issue #3407. Approved by the maintainer on 2026-12-29, all five
recommendations.

## 1. Goal

The Create Budget wizard saves what a person has done as they go, and offers it
again after a reload, an expired session, a closed browser or an upgrade.

A draft is not a budget. No report, figure or alert reads
`budget_wizard_drafts`; a budget exists only once the wizard is submitted.

## 2. Decisions

1. **On the server.** An expired session runs the same `logout()` as signing
   out, which clears the browser's own copy of anything personal, so a browser
   draft would be lost in one of the cases it is for.
2. **One draft per person** (`uq_budget_wizard_drafts_user`). Only the owner has
   one: a delegate reads budgets and never makes one, so the routes are not
   `@AllowDelegate`, and not `@AllowPat`.
3. **A resumed draft shows the figures it was made from**, with the day of the
   analysis. The analysis is not run again.
4. **One draft creates one budget** (INV-BUDGET-008).
5. **No expiry, and in no backup.** A draft goes when the person discards it,
   when the budget is created, and with the data it was built on (Delete data, a
   restore).

## 3. What is stored

| Column | Meaning |
|---|---|
| `id` | Chosen by the client. A new wizard is a new id. |
| `session_id` | The open wizard that wrote the row last. |
| `revision` | Chosen by the client, rising with every save it sends. |
| `format_version` | Which shape `payload` has. |
| `payload` | The step and the wizard's state. The server checks its size and that PostgreSQL can store it, never its meaning. NULL once the draft is closed. |
| `closed_at` | When the draft was used or discarded. |

A draft that is over leaves its row, closed and without its payload, until the
person's next draft takes the place. Without it, a first save that was delayed
on the way would find no draft and bring a used one back. Only the last draft is
remembered: a first save delayed past the whole life of the next one is not
recognised.

The client's side is
`frontend/src/components/budgets/utils/wizard-draft-format.ts`. Lists of lines
are stored as `[key, line]` pairs, because JSONB does not keep the order of an
object's keys.

## 4. When a save is refused

| The stored row | The save | Answer |
|---|---|---|
| none, or another draft that is closed | `baseRevision` 0 | stored |
| another draft, open | `baseRevision` 0 | 409 `BUDGET_DRAFT_EXISTS` |
| none, or another draft | `baseRevision` above 0 | 409 `BUDGET_DRAFT_GONE` |
| this draft, closed | any | 409 `BUDGET_DRAFT_GONE` |
| written by the same session | higher `revision` | stored |
| written by the same session | the stored `revision` | answered again, nothing written |
| written by another session | `baseRevision` is the stored revision, higher `revision` | stored |
| written by another session | any other `baseRevision` | 409 `BUDGET_DRAFT_CHANGED` |
| any other case | `revision` not higher | 409 `BUDGET_DRAFT_CHANGED` |

The same session may follow a save whose answer it never received, which is why
the base revision is not asked of it. The revision must still rise, so a request
that was delayed never replaces a later one. A PUT may be sent again by a browser
or a proxy whose connection dropped, so the stored save itself is no conflict: a
client never gives two contents one revision.

A 409 ends autosave for that wizard, which says so and offers the way out. A
400, 413 or 422 is about the content: it is not sent again until the content
changes, and it does not hold back Create Budget. Any other failure keeps the
work on screen, says it is not saved, and is tried again; Create Budget waits
for it. The reload the connection banner makes when the server is back waits for
the save too (`frontend/src/lib/before-reload.ts`).

Discarding names the revision the person was shown. A newer one is refused with
409 `BUDGET_DRAFT_CHANGED`, so work another device added is not thrown away
unseen.

## 5. Resuming

1. A payload with a newer `format_version`, or one that does not have the shape
   its version names, is **incompatible**: the wizard says so and offers only to
   discard it. Nothing is dropped silently and the draft is kept.
2. An older version goes through its migration in `wizard-draft-format.ts`
   first. Changing the stored shape means a new version and a migration.
3. The categories and accounts are read again. A chosen line whose category is
   gone, or whose account is gone or closed since the analysis, is listed by name with its amount,
   and the budget cannot be created until it is removed. So is a category whose
   type changed since, because its line would count the wrong way. A row nobody
   chose is left out. If the read fails, the draft is not opened: a failed read is not an
   empty list.

## 6. Tests

- `budget-wizard-draft.integration.spec.ts`: section 4 and INV-BUDGET-008 on
  PostgreSQL, two requests at once included, as the runtime role.
- `BudgetWizard.draft.test.tsx`: edit, reload midway, resume, every choice still
  there, one budget from one submit.
- `wizard-draft-format.test.ts`: the round trip, incompatible drafts.

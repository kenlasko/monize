# Delivery tracking

Specification of delivery tracking: the shop's and the carrier's progress
emails ("your order has shipped", "out for delivery", "delivered") in the Email
Receipts mailbox are matched to the transaction that paid for the order, and
the transaction shows where its packages are. Requested and approved directly
by the maintainer on 2026-12-15 (the four design questions of section 12 were
answered the same day). **Built** on the `feat/delivery-tracking` branch
(tasks D1 to X1; the translations, T1, remain): the maintainer asked for the
specification first and the build later. The plan is
[`../future-plans/delivery-tracking.md`](../future-plans/delivery-tracking.md).

A delivery **never moves money** and never changes a transaction: it is a
record beside one. Sections on money, FX and rounding therefore do not apply.

## 1. Goal

- **Automatic.** Every email the mailbox stores is read once for a delivery
  status. One that carries a status is matched to a transaction and recorded
  as an event on that transaction's delivery.
- **Matched twice.** At email reception (the poll), and again when a
  transaction is created or edited, because the email often arrives before the
  person enters the purchase.
- **Manual override.** A person can link an unmatched email, move an event to
  another transaction, set a status by hand, remove a wrong event, start
  tracking on a transaction with no email (API only, section 10), and stop
  tracking.
- **Shown** as a pill beside the payee on the Transactions page, a stepper at
  the top of the transaction edit form, a Deliveries tab on the Email
  Receipts page (current and past, with the time of every status change) and
  a dashboard widget.

Out of scope for this version: calling a carrier's tracking API; a
notification when a package arrives; the `list_transactions` AI/MCP shape (a
delivery is not a figure a model reasons about; a read-only tool is a
follow-up); delegates (owner only, as the mailbox is).

## 2. Vocabulary

| Term | Meaning |
|---|---|
| **Delivery** | One package of one transaction: `deliveries` row. A transaction has zero or more. |
| **Event** | One observation of a status at a time: `delivery_events` row. From an email (`source = 'email'`) or a person (`source = 'manual'`). |
| **Status** | One of eight, in this order: `order_received`, `ready_to_ship`, `picked_up` (by the carrier), `in_transit`, `out_for_delivery`, `delivered`, `ready_for_pickup`, `collected`. The last two are a pickup order's (an order the person collects at a store, a post office or a parcel locker): see [`pickup-orders.md`](./pickup-orders.md) sections 2 and 3. A delivery is **finished** when it is `delivered` or `collected`. `DELIVERY_STATUSES` (planned in the deliveries module's delivery-status file) is the one list; a schema spec beside it compares the schema's CHECKs with it in both directions. |
| **Unmatched event** | An email event with `delivery_id IS NULL`: a status was read, no transaction was found. |
| **Dismissed event** | An unmatched event a person said is not theirs to track (`dismissed_at`): never matched again. |

## 3. Data model

```
deliveries                                   -- Direct RLS bucket
  id uuid pk
  user_id uuid not null -> users ON DELETE CASCADE
  transaction_id uuid not null -> transactions ON DELETE CASCADE
  tracking_number varchar(60) null           -- normalized: upper case, no spaces
  carrier varchar(40) null                   -- a display label, e.g. "UPS"
  status varchar(20) not null                -- the furthest status its events count as (INV-DELIVERY-001, pickup-orders.md section 3)
  status_at timestamptz not null             -- when that status was first reached
  created_at, updated_at
  UNIQUE NULLS NOT DISTINCT (transaction_id, tracking_number)

delivery_events                              -- Direct RLS bucket
  id uuid pk
  user_id uuid not null -> users ON DELETE CASCADE
  delivery_id uuid null -> deliveries ON DELETE CASCADE
  email_receipt_id uuid null -> email_receipts ON DELETE SET NULL
  status varchar(20) not null
  occurred_at timestamptz not null           -- the email's date, or the time a person gave
  source varchar(10) not null                -- 'email' | 'manual'
  detected_by varchar(10) not null           -- 'rules' | 'ai' | 'manual'
  match_kind varchar(20) null                -- how the delivery was found (section 6), 'manual' for a person's link
  tracking_number varchar(60) null           -- as read from the email
  carrier varchar(40) null
  dismissed_at timestamptz null
  created_at
  UNIQUE (email_receipt_id) WHERE email_receipt_id IS NOT NULL   -- one event per email (INV-DELIVERY-002)
  CHECK (source = 'email' OR delivery_id IS NOT NULL)            -- a manual event always has a delivery

email_receipts
  delivery_scanned_at timestamptz null       -- set when the delivery pass has read the email
```

`ON DELETE CASCADE` from the transaction: a delivery has no meaning without its
purchase. Deleting the stored email keeps the event (`SET NULL`): the history
of a delivery outlives the mailbox copy. An unmatched event whose email is
deleted can no longer be shown or matched and is deleted with it by
all three email-delete paths (one email, the bulk delete, a mailbox removal;
`deleteUnmatchedEventsOfEmails`).

Backup (maintainer, 2026-12-19): both tables are exported, so a package's
history does not depend on the stored emails, which a backup does not carry.
A restore deletes the user's deliveries and events in its wipe and inserts
the file's. An event keeps its `email_receipt_id` only where the restoring
user still has that very email on this machine, and only for the first event
naming it (`relinkRestoredDeliveryEvents`, `OWN_UNEXPORTED_REFERENCE_COLUMNS`);
elsewhere it is restored with none, as deleting the stored email would leave
it, and an unmatched event left with no email is dropped. After the insert
every restored delivery is recomputed from its events (INV-DELIVERY-001) and
every stored email with no event is marked unread by the delivery pass
(`settleRestoredDeliveries`), so the next poll reads the mail that arrived
after the backup was taken. A backup from before this export carries neither
table: it restores with no deliveries and every stored email is read again,
the earlier behaviour.

## 4. The delivery pass

Runs inside the existing mailbox poll (same lease, same per-user identity; no
new cron), after ingestion and the receipt pipeline, and is independent of the
receipt pipeline's `status`: an order confirmation is both a receipt and an
`order_received` event.

1. **Select** emails of the mailbox with `delivery_scanned_at IS NULL`,
   `status <> 'skipped'` and an email date within the last
   `DELIVERY_SCAN_DAYS` (60), newest first, at most `MAX_SCANNED_PER_POLL`
   (200). Older stored emails are never read: no backlog flood when the
   feature first runs.
2. **Read** each (section 5): a status or none, a tracking number or none.
3. **Record** in one `withScopedDb` transaction per email. The email is read
   and matched (section 6) without a lock; then the locks are taken in the
   order target transaction `FOR KEY SHARE`, its deliveries `ORDER BY id FOR
   UPDATE`, the email `FOR UPDATE`, the events. With the email locked the pass
   re-checks `delivery_scanned_at` and the receipt link the match read, then
   writes the event (when a status was read), the delivery's recomputed status
   and `delivery_scanned_at`. The unique index makes a second pass over the
   same email a no-op. The order is the one a transaction delete takes, so the
   two never wait on each other's next lock.
4. **Rematch** the user's unmatched, undismissed events whose `occurred_at` is
   within `DELIVERY_REMATCH_DAYS` (45), each in its own transaction.

The email date of an event is `original_sent_at ?? received_at` (a forwarded
email keeps the shop's date).

## 5. Reading a status

`readDeliveryStatus(subject, body)`, a pure function in the planned deliveries
module (backend, under src/deliveries/detect), deterministic:

- Phrase rules per language, for every locale family the app supports (de, en,
  es, fr, hi, id, it, ja, ko, nl, pl, pt, ru, tr, uk, vi, zh). All languages
  are tried on every email: the email's language is the sender's, not the
  reader's.
- The **subject** is read first. The body (its first 2,000 characters) is read
  only when the subject says nothing.
- A phrase is matched as whole words (for Japanese, Korean, Chinese and
  Hindi, as a substring). A match that lies inside a longer match of another
  status is dropped, so the **longer phrase wins**: "will be delivered today"
  is `out_for_delivery`, not `delivered`, and "could not be delivered" and
  "delivery attempt" are `in_transit` phrases in their own right. Of the
  matches left, the **furthest** status wins ("shipped ... out for delivery").
- A language whose "not" stands beside a whole phrase needs that negation as a
  phrase of its own, or it reads the status it denies. "Not delivered" ("no ha
  sido entregado") is an `in_transit` phrase. "Not shipped" ("no ha sido
  enviado", "not on its way") reads nothing: it is in the language's
  `conditional` list, and the rest of the email decides. A new `delivered` or
  `in_transit` phrase brings its negation with it.
- `in_transit`, `out_for_delivery` and `delivered` are read with the words
  around them, by the rules of pickup-orders.md section 4: a promise ("we'll
  email you when your order has shipped"), a condition, a future or a question
  reads nothing, and the rest of the email decides. "If you were out, your
  parcel has been delivered to a neighbour" is `delivered`: the condition ends
  where the parcel is named again.
- A bare "delivered" (and its equivalents) counts only at the start of the
  subject ("Delivered: your package"); elsewhere it needs its verb ("was
  delivered", "has been delivered"). "Groceries delivered to your door" reads
  nothing. The bare words "shipping" and "delivery" are never rules.

| Subject | Status |
|---|---|
| "Thanks for your order" / "Order confirmation #123" / "We received your order" | `order_received` |
| "Your order is being prepared" / "ready to ship" / "label created" / "preparing for shipment" | `ready_to_ship` |
| "Picked up by carrier" / "handed over to the carrier" | `picked_up` |
| "Your order has shipped" / "is on its way" / "in transit" / "dispatched" | `in_transit` |
| "Out for delivery" / "arriving today" | `out_for_delivery` |
| "Delivered" / "has arrived" / "was delivered" | `delivered` |
| "Ready for pickup" / "waiting to be picked up" | `ready_for_pickup` (pickup-orders.md section 4) |
| "Thanks for picking up your order" | `collected` |
| "Free shipping on orders over $50" / "Delivery fees are changing" | none |
| "Your order has not been dispatched" / "is not on its way yet" | none |
| "Delivery attempt failed" | `in_transit` |
| "We'll email you when your order has shipped" / "Once your order has been delivered, leave a review" | none |
| "Your order has shipped. We'll email you when it has been delivered" | `in_transit` |

**AI fallback.** Asked only when all of: the rules read nothing; the email has
a *basis* (the sender is a known carrier, or section 6's strategies 1 to 4
find a transaction without a status); the mailbox's `ai_mode` is not `off`;
the in-app provider can answer now; the poll's AI budget is not spent. The
question is asked between two transactions, never inside one. The answer is
one of the eight statuses or "none"; anything else is "none". An email with no
basis never reaches the AI, so a mailbox of newsletters costs nothing.

**Tracking number** (`readTrackingNumber`): a labelled value ("tracking
number: X", in the same languages), else a carrier-shaped token (UPS `1Z` + 16,
UPU S10 `AA123456789AA`). Normalized to upper case without spaces; 8 to 40
characters with at least one digit. **Carrier**: a label from the sender's
domain (`KNOWN_CARRIERS`), else null.

## 6. Matching an event to a transaction

`matchDeliveryEvent` runs the strategies in order and stops at the first that
answers. A candidate transaction is the owner's (`user_id`), not a transfer,
dated within `[emailDate - 120 days, emailDate + 3 days]`.

| # | `match_kind` | Rule | Answer |
|---|---|---|---|
| 1 | `tracking` | The event's tracking number equals an existing delivery's | that delivery |
| 2 | `receipt` | The email is itself linked to a transaction by the receipt pipeline (`email_receipts.transaction_id`) | that transaction |
| 3 | `reference` | A candidate's Ref # (4+ characters) appears in the subject or body as a whole token, case-insensitively | the transaction, when exactly one has it |
| 4 | `payee_domain` | The sender's domain matches a payee (below), and that payee's candidates dated within `[emailDate - 45 days, emailDate + 3 days]` single one out (below) | that transaction |
| - | none | | the event stays unmatched |

Strategy 3 is why the Ref # is the reliable key: the receipt pipeline already
writes the order number there, and a person can type it.

**Sender matches payee** (`domainsMatch`): after
dropping a leading `www.`, one host equals the other or is a dot-suffix of it
(`shipment-tracking.amazon.ca` and `amazon.ca`), or their **brand labels**
are equal and at least 3 characters (`email.bestbuy.com` and `bestbuy.ca`).
The brand label is the label left of the public suffix, where a two-letter
country code after `co`, `com`, `org`, `net`, `ac`, `gov`, `edu`, `ne` or
`or` is a two-label suffix. An approved receipt profile's `from_domains`
with a `payee_id` counts as that payee's domain too. A carrier's domain
never matches a payee this way.

**Singling one out** among the payee's candidates:

| Candidates | Event status | Answer |
|---|---|---|
| exactly one | any | it |
| several | `order_received` | the one dated nearest the email date among those with no delivery yet, when exactly one is nearest |
| several | any other | the one that has a delivery not yet finished (`delivered` or `collected`), when exactly one does |
| otherwise | | unmatched (the Deliveries tab lists the candidates for a manual link) |

**Which delivery of the transaction** receives the event:

| Event tracking number | Transaction's deliveries | Delivery |
|---|---|---|
| none | none | a new one with no tracking number |
| none | exactly one | it |
| none | several | the one not yet finished with the earliest `created_at`; if all are finished, the newest |
| T | one already tracked as T | it |
| T | one with no tracking number | it, and it adopts T |
| T | only others | a new one tracked as T |

A parcel shipped after an order was ready for pickup is not added to the
pickup: see [`pickup-orders.md`](./pickup-orders.md) section 5.

So an order whose first package ships as T1 and second as T2 has two
deliveries, and the "order received" event stays on the first.

A carrier email (sender in `KNOWN_CARRIERS`) reaches a transaction only by
strategy 1 or 3.

## 7. Invariants

| ID | Statement | Mechanism |
|---|---|---|
| INV-DELIVERY-001 | A delivery's `status` is the furthest status among its events, and `status_at` the earliest `occurred_at` of an event with that status; a delivery with no events does not exist | `recomputeDelivery` runs in the transaction of every event write (add, link, move, remove) under the delivery's row lock and deletes an emptied delivery |
| INV-DELIVERY-002 | One email yields at most one event | the partial unique index on `delivery_events(email_receipt_id)`; the insert is `ON CONFLICT DO NOTHING` under the email's row lock |
| INV-DELIVERY-003 | Delivery tracking writes no ledger row and no transaction column | the module's writers name only `deliveries`, `delivery_events` and `email_receipts.delivery_scanned_at`; a source-scanning spec in the module |
| INV-DELIVERY-004 | An event is linked only to a transaction its owner owns | the ownership read is in the same transaction as the link, before it; RLS on both tables |
| INV-DELIVERY-005 | A dismissed or removed email event is not matched again automatically | `dismissed_at` is set in the removing transaction and every automatic selection filters on it; a person's Reprocess of the email is the one way back (section 13) |

A delivery's status is the furthest of what its events **count as**: after an
order was ready for pickup, a `picked_up` or later `delivered` event counts as
`collected` ([`pickup-orders.md`](./pickup-orders.md) section 3). A status never
moves backwards on its own: a late "shipped" email after "delivered" adds an
event and leaves the status. A person moves it back by
removing the event that is wrong.

## 8. Manual override

All under `AuthGuard('jwt')`, owner only, each one `withScopedDb` transaction
with its checks before its writes:

| Endpoint | Does |
|---|---|
| `GET /deliveries?state=active\|past\|all` | deliveries with their transaction summary and events |
| `GET /deliveries/transaction/:id` | one transaction's deliveries and events |
| `GET /deliveries/unmatched` | unmatched, undismissed events with their email's sender, subject and date, and the candidate transactions |
| `POST /deliveries` | start tracking a transaction by hand: `{transactionId, status, occurredAt?, trackingNumber?, carrier?}` |
| `PATCH /deliveries/:id` | set the tracking number or carrier |
| `POST /deliveries/:id/events` | a manual status: `{status, occurredAt?}` |
| `DELETE /deliveries/:id` | stop tracking: its email events become dismissed, its manual events are deleted |
| `POST /deliveries/events/:id/link` | link an unmatched event, or move a matched one: `{transactionId}` |
| `POST /deliveries/events/:id/dismiss` | not a delivery of mine |
| `DELETE /deliveries/events/:id` | remove one event from a delivery (an email event becomes dismissed) |

The register's rows carry `deliveryStatus` (the least advanced status among
the row's unfinished deliveries, null when none) and `deliveryCount`, from the
same enrichment as `attachmentCount`. A package ready for pickup is marked
picked up with `POST /deliveries/:id/events` and `{status: "collected"}`; no
endpoint is added ([`pickup-orders.md`](./pickup-orders.md) section 8).

## 9. Missing data

| Situation | Shown |
|---|---|
| A step the emails skipped (in transit with no "ready to ship") | the step is drawn as passed, with no time |
| A pickup order before its first pickup email, or ready for pickup with no email that says it was collected | see [`pickup-orders.md`](./pickup-orders.md) section 10; Monize never marks an order collected on its own |
| A delivery whose transaction's payee is unknown | the transaction's own payee name, else a dash |
| An event whose email was deleted | the event and its time, with no "view email" link |
| Status unreadable, a basis exists, AI off | no event; the email appears nowhere (a person starts tracking by hand) |
| A delivery not finished whose newest event is older than `DELIVERY_STALE_DAYS` (30) | the Deliveries tab lists it under Past as "no recent update" and the widget leaves it out; the row's pill keeps its status. An order confirmation for something that never ships (a subscription, a download) ends here, and "Stop tracking" removes it |

## 10. Surfaces

- **Transactions page**: `DeliveryStatusBadge` beside the payee name, desktop
  and mobile; with several packages it reads "1 of 2 received" (delivered or picked up). Every UI
  style draws it: Standard and Folio through `TransactionRow`, Pebble in its
  own row (`PebbleRegister`), and Pebble's side panel lists it as Delivery.
- **Transaction edit form**: `DeliveryProgress` at the top, one stepper per
  package (dots joined by lines, the time under each reached step; a pickup order draws its own steps, [`pickup-orders.md`](./pickup-orders.md) section 9), with
  "Update status" and "Stop tracking". It appears only once Monize has matched
  a delivery to the transaction (section 6); a transaction with none shows no
  delivery section at all, neither an empty state nor a "Track delivery"
  action (maintainer, 2026-12-18). `POST /deliveries` stays for the API.
- **Deliveries tab** of Email Receipts (`/email-receipts?tab=deliveries`,
  `DeliveriesTab`; it replaced the `delivery-status` report, maintainer,
  2026-12-19): tiles counting the packages awaiting shipment, in transit, out
  for delivery, ready for pickup, received in the last 30 days (delivered or
  picked up) and needing attention (gone
  quiet plus unmatched emails); a donut of the packages on the way by status
  and a bar chart of the average days in each status over the delivered ones
  (`summarizeDeliveries`; pickups are left out of the averages); Current and Past lists of package cards that draw
  the transaction form's stepper and event list (`DeliveryPackageDetails`)
  with the time spent in each status; an "Unmatched emails" section with Link
  and Dismiss. One status-to-colour map (`DELIVERY_STATUS_COLOR`) colours the
  pills, tiles, slices, bars and card edges.
- **Widget** `deliveries`: packages on the way, orders ready for pickup first,
  then the most recently finished; each ready order has a "Mark as picked up"
  button ([`pickup-orders.md`](./pickup-orders.md) section 9); its title opens the Deliveries tab.
- **Email Receipts**: an email whose event is on a delivery always says
  **Tracking** and shows the transaction that delivery tracks. Tracking
  replaces a receipt state a person has nothing left to do with (no profile,
  could not be read, no or several transactions, another request open,
  ignored, or a proposal dismissed, expired or missing); beside a receipt
  still waiting, applied or a component, both pills show. The link is made
  automatically by the delivery pass, the rematch after a transaction write
  and Reprocess, and lasts as long as the event stays on the delivery: only a
  person's "remove", "Stop tracking", moving the event, or deleting the
  transaction ends it. Derived on the client
  (`listedReceiptState`, `linkedReceiptTransaction`) from the list item's
  `delivery`; nothing is stored, and the receipt link
  (`email_receipts.transaction_id`) is not written, so a shipping email never
  becomes a receipt that proposes line items. The state filters stay the
  stored statuses (maintainer, 2026-12-19).

## 11. Test matrix

| Unit under test | Cases |
|---|---|
| `readDeliveryStatus` | every row of the section 5 table; one phrase per language; furthest wins; negation; subject beats body; marketing subjects read nothing |
| `readTrackingNumber` | labelled, UPS, S10, a phone number is not one, no digits is not one |
| `domainsMatch` | equal, suffix both ways, brand label across TLDs, `co.uk`, short labels refused, unrelated |
| `matchDeliveryEvent` | each strategy; order of precedence; Ref # as a whole token only; two transactions with one Ref # is unmatched; each "singling out" row; carrier email reaches only 1 and 3 |
| `chooseDelivery` | every row of the "which delivery" table |
| `recomputeDelivery` | furthest wins; earliest time of that status; removal moves it back; last event removed deletes the delivery |
| `DeliveriesService` | another user's transaction is refused before any write; dismissed events are not rematched; link moves an event and recomputes both deliveries |
| `DeliveryScanService` | an email is scanned once; AI asked only with a basis and a budget; a failure on one email does not stop the pass |
| integration (real PostgreSQL) | RLS bucket of both tables; the unique index refuses a second event for one email |

## 12. Decisions (maintainer, 2026-12-15)

1. Spec first; the build follows in a later session, from the task list.
2. Carrier emails link automatically only by Ref # or a known tracking number;
   otherwise they wait in the unmatched list.
3. Rules first, in every supported language; AI only as the fallback above.
4. Several deliveries per transaction, keyed by tracking number.

## 13. Build notes

Decisions the build made that sections 1 to 12 did not state.

- **The register carries a third field**, `deliveryDeliveredCount` (the
  number of the row's deliveries that are finished, `delivered` or `collected`),
  beside `deliveryStatus` and `deliveryCount`; the pill reads "1 of 2 received"
  from it.
- **Start tracking refuses a duplicate.** `POST /deliveries` on a transaction
  that already tracks that package (same tracking number, or none where one
  without a number exists) answers 409 `alreadyTracked` instead of joining it;
  a person adds a status to an existing package with `POST /deliveries/:id/events`.
- **A joint-account move refuses a transaction with deliveries** (the
  transaction's owner would change, and deliveries are owner only): the person
  stops tracking first (`joint-move.util.ts`).
- **The `email_receipts` `updated_at` trigger skips a write of
  `delivery_scanned_at`**, so marking an email as scanned does not make bulk
  reprocessing or a profile's count see it as changed. Any other write still
  stamps `updated_at`.
- **The AI basis rule** (section 5) is: the sender is a known carrier, or the
  matcher, run read-only as though the email carried a status, matches a
  transaction or names candidates (several Ref # hits, or several of the sender
  payee's transactions it could not choose between). The status is immaterial
  to having candidates, so the probe uses a fixed one.
- **Rematch** of unmatched events (`DeliveriesService.rematchUnmatched`) chooses
  the newest `MAX_REMATCHED_PER_PASS` events but places them **oldest first**, so
  a purchase entered after its emails has them placed in the order they came
  (the "ready" email before the "shipped" one; `pickup-orders.md` section 5). The
  mailbox scan still reads newest first. It runs at
  the end of every delivery pass and, after a transaction write, through
  `DeliveryRematchScheduler`. The write does not await it: the scheduler
  debounces per user (about 2 seconds) and runs it under
  `withUserContext(owner)`, so a joint write rematches for the owner. It is
  scheduled only for linkable rows (not a transfer, VOID or investment), and
  on an update only when the date, payee, payee name or Ref # changed or the
  row crossed the transfer/VOID line. It selects only the events within
  `[date - 3 days, date + 120 days]` of the written dates (always within the
  45-day floor). A bulk create, an import (`ImportPostProcessingService.run`,
  so a .mny import too) and a bank sync (only when it wrote rows) merge their
  dates through the same debounce. It does nothing inside a caller's open
  transaction and a failure is logged, never thrown. A path that skips it (a
  write deferred into a caller's transaction, a bulk edit) is caught up by the
  next mailbox poll.
- **Lock order** is target transaction (`FOR KEY SHARE`), its deliveries
  (`ORDER BY id FOR UPDATE`), the email, the events
  (`delivery-recorder.ts`). The scan reads and matches the email unlocked, then
  locks and re-checks `delivery_scanned_at` and the receipt link. A transaction
  delete racing a scan therefore cannot deadlock.
- **A gone or unlinkable target leaves the event unmatched**, for every
  strategy, 1 and 2 included: a deleted row, a transfer, a VOID or an
  investment row (`lockTargetTransaction`).
- **A replace carries deliveries over.** A bank sync that replaces a
  hand-entered row and an import duplicate "replace" move the old transaction's
  deliveries and events to the new row (`delivery-carry-over.ts`), merging by
  tracking number. To a new row that cannot hold deliveries, email events
  return to the unmatched list and manual events are dropped.
- **A restore brings deliveries back** (section 3, maintainer 2026-12-19):
  both tables are in the backup, an event keeps its email only where the
  restoring user still has it here, and only the stored emails with no event
  are read again.
- **Every email delete removes the email's unmatched events** (section 3).
- **Reprocess reads an email again** (maintainer, 2026-12-19). After the receipt
  pipeline, the single and the bulk "Reprocess" run the delivery pass over each
  email they processed (`EmailReceiptDeliveryRescanService` ->
  `DeliveryScanService.rescanEmail`). `reopenEmailForRescan` locks the email,
  then its event: an event already on a delivery is left alone; otherwise the
  event (unmatched, or dismissed by "remove" or "Stop tracking") is deleted and
  `delivery_scanned_at` cleared, and the email is read and matched as the pass
  does, with no 60-day window (the person named it). This is the only path that
  undoes a dismissal (INV-DELIVERY-005). The AI fallback follows the mailbox's
  AI mode: one question for a single reprocess, the run's shared allowance for
  a bulk one. A `skipped` or deleted email is not read. A failure is logged and
  never fails the reprocess, whose receipt half is already committed.

# Pickup orders

Specification of pickup orders inside delivery tracking: an order a person
collects themselves (at a store, a post office or a parcel locker) is read from
the same emails, matched to the same transaction and shown on the same
Deliveries tab as a shipped one, with statuses of its own. Requested by the
maintainer on 2026-12-24, who approved the design questions of section 11 the
same day. The plan is
`docs/future-plans/pickup-orders.md`.

This document extends [`delivery-tracking.md`](./delivery-tracking.md), which
stays the specification of everything not named here: the delivery pass, the
matching strategies, the locks, the manual overrides, backup and restore.
A pickup order **never moves money** and never changes a transaction
(INV-DELIVERY-003), so sections on money, FX and rounding do not apply.

## 1. Goal

- "Your order is ready for pickup" is recorded and shown as something to act on.
- An order that was collected is finished, as a delivered one is.
- A person can say "I picked it up" in one click, because many shops never send
  an email that says so.
- One tab. Until the first pickup email arrives a pickup order cannot be told
  from a shipped one ("Thanks for your order" reads the same for both), so two
  tabs would move an order from one to the other half way through, and an
  unmatched email would have no clear home.

What the reader did before this change, measured on `main` at `4b66b5b475`:

| Subject | Read as | Now reads as |
|---|---|---|
| "Your order is ready for pickup" | nothing | `ready_for_pickup` |
| "Your order has arrived and is ready for pickup" | `delivered` | `ready_for_pickup` |
| "Your package has arrived at your pickup location" | `delivered` | `ready_for_pickup` |
| "Thanks for picking up your order" | nothing | `collected` |
| "Your order has been picked up" | `picked_up` (the carrier's step) | `picked_up`, which counts as `collected` once the order was ready for pickup (section 3) |

Out of scope for this version: the pickup location, a "pick up by" date and a
pickup code (free text in 17 languages); a notification when an order is ready;
finishing an order automatically after some days; telling a pickup order from a
shipped one before its first pickup email; cancelled orders; the AI/MCP shape
(as in delivery tracking).

## 2. Statuses

`DELIVERY_STATUSES` gains two, and stays one list in one order:

| Rank | Status | Meaning |
|---|---|---|
| 0 | `order_received` | unchanged |
| 1 | `ready_to_ship` | unchanged; on a store pickup it is shown as "Being prepared" |
| 2 | `picked_up` | the **carrier** collected the package; shown as "With carrier" |
| 3 | `in_transit` | unchanged |
| 4 | `out_for_delivery` | unchanged |
| 5 | `delivered` | unchanged |
| 6 | `ready_for_pickup` | the order waits for the person at a store, a post office or a locker |
| 7 | `collected` | the person has it; shown as "Picked up" |

**Finished** statuses are `delivered` and `collected`: `FINISHED_STATUSES`,
asked through `isFinishedStatus`. Every place that asked "is it delivered" to
decide whether a package is still open asks this instead. A comparison with
`delivered` that means the door (the order-to-door average) stays.

`ready_for_pickup` ranks **above** `delivered` on purpose. A parcel "delivered"
to a store or a post office and then "ready for pickup" is waiting, not
finished, and one email that says both ("has arrived and is ready for pickup")
reads as waiting with no rule of its own.

## 3. What an event counts as

An event keeps the status its email read, or the person gave
(`delivery_events.status`). What it **counts as** on its delivery is decided
from that delivery's events together:

> Let R be the earliest `occurred_at` of a `ready_for_pickup` event on the
> delivery. A `picked_up` event dated at or after R, or a `delivered` one dated
> at least 6 hours after R (`DROP_OFF_REPORT_MS`), counts as `collected`. Every
> other event counts as its own status.

After an order waits at a counter, a carrier can neither pick it up from the
shop nor bring it to the door, so both words can only mean the person has it
(a post office reports "delivered" when the parcel is handed over). Within those
first hours "delivered" is the drop-off: the carrier and the locker each write
about it, in either order, and hiding a parcel that still waits costs more than
one click on "Mark as picked up".

One pure function, `countedStatuses`, beside `computeDeliveryState`. The
delivery's status is the furthest of the counted statuses (INV-DELIVERY-001 as
amended in section 7), and the API answers each event of a delivery with its
counted status, so no client derives it again. The rule reads dates, not
arrival: the pass reads the newest email first, and the answer must not depend
on that. Removing the `ready_for_pickup` event removes the reading with it.

| Events on the delivery, oldest first | Status |
|---|---|
| `order_received`, `ready_for_pickup` | `ready_for_pickup` |
| `order_received`, `ready_for_pickup`, `picked_up` | `collected` |
| `in_transit`, `ready_for_pickup`, `delivered` | `collected` |
| `in_transit`, `ready_for_pickup`, `delivered` within 6 hours | `ready_for_pickup` |
| `in_transit`, `delivered`, `ready_for_pickup` | `ready_for_pickup` |
| `ready_for_pickup`, `picked_up`, `ready_for_pickup` (a late reminder) | `collected` |
| `picked_up`, `in_transit`, `ready_for_pickup` | `ready_for_pickup` |
| `order_received`, `picked_up` (no "ready" email) | `picked_up`, as today |
| `order_received`, `collected` | `collected` |

## 4. Reading the two statuses

The reader's rules are those of `delivery-tracking.md` section 5: subject
first, whole words, the longer phrase wins, the furthest status wins. Added for
all 17 language tables:

- **`ready_for_pickup`** phrases say that the order waits now: "is ready for
  pickup", "ready to be picked up", "waiting to be picked up", "arrived at your
  pickup location", and the post office's and locker's own words
  ("liegt zur Abholung bereit", "gotowa do odbioru", "est disponible en point
  relais"). An order number may stand after the noun ("your order #123 is ready
  to pick up"). The bare "ready for pickup", or one after a noun with no verb
  ("order #123 ready for pickup"), counts only at the start of the subject.
- **Left at a counter** ("delivered to an Amazon Locker", "arrived at the store",
  "livré en bureau de poste") is `ready_for_pickup` too, not `delivered`. A
  store counts only after a noun for the order: a new collection arrives there
  as well.
- **`collected`** phrases name the person as the one who picked it up: "thanks
  for picking up your order", "you picked up your order".
- **Wording that does not say who** ("has been picked up", "wurde abgeholt",
  "is opgehaald") stays `picked_up`; section 3 decides what it means.

**The words around.** "Ready for pickup" is also said in a promise, a denial and
an offer, and no list of whole phrases holds them all. So a match of `picked_up`,
`ready_for_pickup` or `collected` is read with the words around it, from its own
language's `context` (`detect/pickup-context.ts`). So is one of `in_transit`,
`out_for_delivery` or `delivered`: "we'll email you when your order has shipped"
is the same promise, and a wrong late status is never corrected
(INV-DELIVERY-001). `order_received` and `ready_to_ship` are not, but for "ready
for carrier pickup": the next email puts a wrong early status right. The rules:

- **Before it, in its clause** (back to the last punctuation mark, blank line or
  short line above one that begins with a capital, at most 12 words), a word that
  opens a promise or a condition: "when", "once", "as soon as", "if", "wait for
  our". The match reads nothing. So does one whose clause ends in a question
  mark. A comma ends the clause only when a word for the order stands after it:
  "when your order #1234, placed on December 24, is ready" is one promise.
- **At most two words before it**, a negation or a future ("not", "will be"): it
  reads nothing. An "and" or "but" between them ends it: "was not delivered and
  is ready for pickup" is ready. It does not reach an `in_transit` phrase of a
  failed delivery (`failed`): "nie udała się próba doręczenia" is one too.
  Nor does an opener before a comma reach one: "when we came by, we missed you".
  A future that names today ("will be out for delivery today") is a phrase of its
  own, `out_for_delivery`.
- **Directly after it, on the same line:**
  - the "when", "will be" or "not" of a language that says it there (Turkish,
    Hindi, Japanese, Korean, Chinese), or a closing quotation mark and a word for
    an email: it reads nothing;
  - after "ready", a wait: a count of hours or minutes, or "in 2 days". It reads
    nothing. "Within 7 days" is how long the order is kept, and nothing is a
    wait after "waiting to be picked up" or a counter;
  - after a heading that names no order, a day: "Ready for pickup today" is an
    offer, "your order is ready for pickup today" is not;
  - after `ready_for_pickup`, a carrier as the one who picks it up: "by" before a
    word for one ("our courier", "the driver") or a name from
    `detect/known-carriers.ts`. It reads `ready_to_ship`, or nothing when the
    rules above say so. A date, the recipient, a place ("at UPS") and who brought
    it ("delivered to your pickup point by UPS") are not that.

A match that reads nothing still drops what lies inside it, so "comprueba si ha
llegado a tu punto de recogida" is not `delivered` either.

**Phrases that read nothing.** A short `conditional` list per language holds what
those rules leave, wording that is never a report ("staat klaar voor", with
anything but the pickup after it), a shipping email still to come ("you will
receive a shipping confirmation"), and the "not shipped" of delivery-tracking.md
section 5. The rest of the email decides.

| Subject | Status |
|---|---|
| "Your order is ready for pickup" / "Ready for pickup: Order #1234" | `ready_for_pickup` |
| "Your order #123 is ready to pick up" | `ready_for_pickup` |
| "Your order has arrived and is ready for pickup" | `ready_for_pickup` |
| "Your package was not delivered and is ready for pickup at the post office" | `ready_for_pickup` |
| "Your package has been delivered to an Amazon Locker" | `ready_for_pickup` |
| "Your order is ready for pickup within 7 days" | `ready_for_pickup` |
| "Reminder: your order is waiting to be picked up" | `ready_for_pickup` |
| "Your package is ready for pickup at the post office" | `ready_for_pickup` |
| "Thanks for picking up your order" | `collected` |
| "Your order has been picked up" | `picked_up` |
| "Your shipment is ready for pickup by the carrier" / "by UPS" | `ready_to_ship` |
| "Your order is ready for pickup by December 30" | `ready_for_pickup` |
| "Ready for pickup in store: order 1234" | `ready_for_pickup` |
| "We're preparing your order for pickup" | `ready_to_ship` |
| "We'll email you when your order is ready for pickup" | none |
| "Your order is not ready for pickup" / "… by the carrier" | none |
| "Please wait for our email saying your order is ready for pickup" | none |
| "Thanks for your order. We'll email you when it's ready for pickup" | `order_received` |
| "Order now, ready for pickup today" / "Ready for pickup in 2 hours" | none |
| "Free in-store pickup on all orders" / "Curbside pickup available today" | none |

A phrase earns a place only if a shop's or carrier's status email uses it and a
promotional subject would not; when in doubt it is left out and the AI fallback
catches it. Each marketing wording left out gets a "reads nothing" case.

**AI fallback.** The same question under the same conditions, with the two
statuses and their meanings added to the prompt.

## 5. Matching

The strategies and windows are unchanged. Four rules read a status:

- **Singling one out** and **which delivery** ask `isFinishedStatus` where they
  asked for `delivered`. A `ready_for_pickup` delivery is still open, so the
  "has been picked up" email that follows finds it.
- **"Thanks for picking up your order" with no number** singles out the order
  that is `ready_for_pickup`, else the one already `collected` (the person marked
  it before the email came), never another order of the shop still on its way.
  "Has been picked up" may be a carrier's: it goes to the `collected` one only
  while none waits, and is otherwise unmatched when two are open.
- **An event with no tracking number goes where its status belongs.** When a
  transaction has several open deliveries, `picked_up`, `ready_for_pickup` and
  `collected` go to the one that is `ready_for_pickup`, and any other status to
  one that is not; among those alike, the oldest. With none alike it is the
  newest that ended that way (`collected`, or `delivered`), then the oldest open
  one, as before. "Your order has been delivered" for the shipped part never
  marks the part at the counter picked up.
- **A shipped parcel does not join an order already at the counter.** One order
  may be part collected and part shipped. This row is added above "one with no
  tracking number: it, and it adopts T":

| Event tracking number | Transaction's deliveries | Delivery |
|---|---|---|
| T, status before `delivered` in rank | one with no tracking number whose first `ready_for_pickup` event (its `collected` one, when it has none) is before the event's date | a new one tracked as T |
| T, `ready_for_pickup` | one with no tracking number that was `collected` before the event's date | a new one tracked as T |

An older T event, or one that reads `delivered`, still joins and is adopted: it
is the same parcel's earlier step, or its hand-over. "Has been picked up" with a
tracking number counts as shipping here: the "ready" email carried none, so it
was the shop's own counter, and the tracked pickup is the carrier's.

This row needs the "ready" email to be placed before the "shipped" one that
follows it, so the **rematch places events oldest first**. It still chooses the
newest `MAX_REMATCHED_PER_PASS`. A purchase entered after its emails arrived
gets them all in one rematch, so this is the usual case, and an order
confirmation is then placed before the later status that singles its order out by
it. The delivery pass keeps reading newest first, because the AI budget is spent
on the newest emails (section 10 has what that leaves).

## 6. Data model

`chk_deliveries_status` and `chk_delivery_events_status` admit the two new
values; no column, table, index or policy changes. Widening a CHECK is safe
during a rolling deployment: the previous release never writes the new values.
It ranks them below the others, though, so one of its pods that adds or removes
an event of a pickup order in those minutes stores an older status. The order's
next event, or "Update status", puts it right.
Backup, restore, the support backup and the demo reset name no status and need
no change.

Emails read before the upgrade are not read again: re-reading them would ask
the AI about every one it could not read the first time. **Reprocess** on an
email reads it with the new rules (`delivery-tracking.md` section 13).

## 7. Invariants

| ID | Change |
|---|---|
| INV-DELIVERY-001 | A delivery's `status` is the furthest of what its events **count as** (section 3), and `status_at` the earliest `occurred_at` of an event that counts as it. Mechanism unchanged: `recomputeDelivery` under the delivery's row lock, through `computeDeliveryState` |
| INV-DELIVERY-002 to 005 | unchanged |

A status still never moves backwards on its own: every rule above moves it to a
higher rank or leaves it.

## 8. API

Shapes are unchanged but for these meanings:

| Field | Meaning |
|---|---|
| `status`, everywhere | one of eight |
| `events[].status` of a `DeliveryView` | what the event counts as (section 3) |
| an unmatched event's `status` | what its email read; it is on no delivery |
| `state=active` / `state=past` | not finished and heard from recently / finished or stale |
| `deliveryStatus` on a register row | the least advanced status among the row's **unfinished** deliveries; when all are finished, the least advanced among them |
| `deliveryDeliveredCount` on a register row | the number of the row's finished deliveries; the name stays for clients already deployed |

"I picked it up" is the existing `POST /deliveries/:id/events` with
`{status: "collected"}`. No endpoint is added.

## 9. Surfaces

- **Status names.** `picked_up` reads "With carrier" and `collected` reads
  "Picked up", so the words have one meaning. In a store pickup's steps and
  events `ready_to_ship` reads "Being prepared".
- **Stepper.** It draws the steps of the delivery's own path, decided from the
  delivery (`deliveryPath`):

| Path | When | Steps |
|---|---|---|
| `delivery` | no event counts as `ready_for_pickup` or `collected` | the six of today, ending in `delivered` |
| `store_pickup` | one does, and there is no sign of a carrier | `order_received`, `ready_to_ship`, `ready_for_pickup`, `collected` |
| `pickup_point` | one does, and there is a tracking number, a carrier, or an event that counts as `picked_up`, `in_transit`, `out_for_delivery` or `delivered` | `order_received`, `ready_to_ship`, `picked_up`, `in_transit`, `ready_for_pickup`, `collected` |

  A step is reached when its rank is at most the status's. A step the emails
  skipped is drawn as passed, with no time, as today.
- **"Mark as picked up"**, one click, on the package card and on the dashboard
  widget's row, wherever the status is `ready_for_pickup` (a package gone quiet
  under Past included). It adds a manual `collected` event dated now. A mistake
  is undone where every status is: by removing the event in the transaction.
- **"Update status"** in the transaction does not offer `picked_up` or
  `delivered` on the two pickup paths: section 3 would count either as
  "Picked up", which the list already has.
- **Deliveries tab.** A "Ready for pickup" tile. The Current list and the widget
  put the orders ready for pickup first and keep the server's order otherwise.
  The donut gains a slice for the status.
- **Counts of what arrived** cover both ways: the tile reads "Received, last 30
  days", and the register's pill for several packages reads "1 of 2 received".
- **Averages** (`summarizeDeliveries`) stay those of delivered packages: a
  pickup's wait depends on when the person goes. A pickup is left out of
  "Order to door" and of the average time in each status.
- **A card's total time** reads "Picked up after 4d 3h" for a collected order,
  and "Waiting for you for 2d 1h", from when it was ready, for one at the counter.
- **Colours** (`DELIVERY_STATUS_COLOR`): `ready_for_pickup` shares the amber
  pill of `out_for_delivery` (both ask for something today) with a chart colour
  of its own; `collected` shares `delivered`'s green.
- **Tab, widget and page names** stay "Deliveries".

## 10. Missing data

| Situation | Shown |
|---|---|
| A pickup order before its first pickup email | as a shipped one: the six delivery steps, counted under "Awaiting shipment" |
| Ready for pickup, and no email says it was collected | stays "Ready for pickup" until "Mark as picked up"; after `DELIVERY_STALE_DAYS` with no email it moves to Past as "No recent update", and is never marked collected on its own |
| "Has been picked up" with no "ready for pickup" before it | "With carrier", as today; the person marks it |
| The "ready" email read after the "picked up" one | the same answer as the other way round (section 3 reads dates) |
| A split order whose "ready" and later "shipped" (tracked) emails are first read by one and the same delivery pass | one package instead of two: the "shipped" email is placed first and "ready" joins it. The person marks it picked up; polls are minutes apart, so the two rarely meet |
| A split order whose tracked parcel is on its way before the shop's "ready" email, which has no tracking number | one package: nothing tells it from a parcel that reached its pickup point, the usual case. The parcel's "delivered" then ends it as "Picked up"; the person can still see both emails under it |
| A "ready" email with no tracking or order number, from a shop with two recent purchases, one already `delivered` and one open | the open one takes it. A `delivered` order is not a candidate: a finished order beside a new one is the usual case, and asking about both would leave each such email unmatched |

## 11. Decisions (maintainer, 2026-12-24)

1. Pickups live in the Deliveries tab, not one of their own; the tab keeps its name.
2. A "picked up" email that never comes is answered by a one-click button, not
   by finishing the order automatically.
3. Post office and parcel locker pickups count, with the same status.
4. No pickup location, "pick up by" date or notification in this version.

## 12. Test matrix

| Unit under test | Cases |
|---|---|
| `DELIVERY_STATUSES`, `isFinishedStatus` | the order of section 2; the schema's and the entities' CHECKs in both directions |
| `countedStatuses`, `computeDeliveryState` | every row of the section 3 table, each in both orders of arrival; the same instant; removing the "ready" event moves the status back |
| `readDeliveryStatus` | every row of the section 4 table; one phrase per language for each new status; a conditional phrase per language; the carrier's pickup; marketing reads nothing; the anchor prefilter changes no answer |
| `readDeliveryStatusAnswer`, the prompt | both new statuses accepted and explained |
| `chooseDelivery` | the added row; an older T event; a `delivered` T event; an open pickup is preferred to a finished one |
| `matchDeliveryEvent` | a payee with one order waiting and one collected singles out the waiting one |
| `readDeliveries` | a collected order is past, a waiting one active, a quiet waiting one past and stale; events carry their counted status |
| register enrichment | one delivered and one waiting reads the waiting one, 1 of 2; both finished reads finished |
| integration (real PostgreSQL) | ready, then picked up, through the delivery pass ends `collected` whichever email is read first; a purchase entered after a split order's emails gets two deliveries; both CHECKs accept the new values and refuse an unknown one |
| `deliveryPath`, `DeliveryStepper` | each path; a skipped step; a parcel "delivered" to the counter before it was ready |
| `buildDeliveryTimeline`, `deliveryTotalTime` | a collected journey ends at `collected`; "delivered" then "ready" is still open; the waiting span starts when it was ready |
| `summarizeDeliveries` | the new tile; received counts both; averages leave pickups out |
| card, widget | the button shows only when waiting, is disabled while saving, reloads on success and says so when it fails; the widget's button is not inside its link |

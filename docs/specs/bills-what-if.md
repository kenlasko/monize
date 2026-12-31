# What If planner on Bills & Deposits

Specification of a scenario planner under the Cash Flow Forecast chart: change a
bill, a deposit or a transfer, or make one up, see the effect on the forecast as a
second line, and then store the changes on the real schedules, or throw them away.
Requested by the maintainer on 2026-12-30, with
[issue #3404](https://github.com/kenlasko/monize/issues/3404) as further input.
Section 12 holds the maintainer's answers to the design questions.

This document extends [`scheduled-loan-installment-pricing.md`](./scheduled-loan-installment-pricing.md),
[`scheduled-amount-estimate.md`](./scheduled-amount-estimate.md) and
[`custom-recurrence.md`](./custom-recurrence.md), which stay the specification of
what an occurrence costs and when it falls.

## 1. Goal

- Answer "what if this bill were higher, later, or gone?" and "what if I bought
  this?" on the chart the person already reads, without touching a schedule.
- Say plainly what goes wrong: which account falls below zero, when, and by how
  much more than it would have.
- Turn a plan the person likes into real schedules in one reviewed step.

Out of scope for this version: named scenarios and comparing several at once;
export and import; changing the account, payee, category or split lines of an
existing bill inside the planner; the Custom frequency; the dashboard widget, the
AI assistant and MCP; applying as a delegate (section 8).

## 2. Definitions

| Word | Meaning |
|---|---|
| **Baseline** | the forecast as the page draws it without the planner |
| **Plan** | the ordered list of changes held in the browser |
| **Change** | one entry of the plan, each with its own on/off switch |
| **Scenario** | the forecast of the schedules after the switched-on changes |
| **Slot** | the date the recurrence gives an occurrence, the override's `original_date` |
| **Pending slot** | a slot at or after the schedule's `next_due_date` that it still holds |

There are three kinds of change.

| Kind | Says | Lasts |
|---|---|---|
| `occurrences` | for these slots: another amount, a move of N days, or skip them | one payment, or N payments or months |
| `schedule` | from this slot on: another amount, another first date, another frequency, or stop | permanent |
| `new` | a bill, deposit or transfer that does not exist: name, account(s), amount, date, frequency, number of payments | as entered |

A temporary change names its slots, worked out when it is entered. "The next 3
payments" entered in January stays January to March after January is paid; it does
not slide to April.

One bill holds at most one `schedule` change, and a slot is in at most one
`occurrences` change. The form refuses a second one and names the first, so no
order of precedence between two changes of one kind has to be guessed.

A change holds at most 120 slots, a plan at most 50 changes.

## 3. The simulation

A pure function takes the schedules the page loaded and the plan, and returns
schedules. The **same builders** then draw both lines: the same accounts, period,
currency, conversion, day and future-dated transactions (INV-WHATIF-001). Nothing
is computed for the scenario that the forecast does not compute for the baseline.

`schedule` changes are applied first and `occurrences` changes on top of them.

| Change | Schedule handed to the forecast |
|---|---|
| other amount on slots | an override of each slot stating the amount; its date stays |
| move by N days on slots | an override of each slot dated slot + N; its amount stays |
| skip slots | the slots emit no occurrence, and still count toward the number of payments left |
| permanent, from the next payment | the schedule itself with the new amount, date or frequency |
| permanent, from a later slot F | the schedule ended the day before F, and a copy that starts at F with the change and the payments that are left |
| stop from F | the schedule ended the day before F |
| `new` | a schedule of its own |

Rules:

- **Signs come from the bill.** The person types a size. A bill stays money out and
  a deposit stays money in. A reminder of 0 says neither, so the form asks which it
  is, starting from its category's type.
- **A change of one payment is a difference from the plan.** While the plan also
  changes the bill for good, the form lists the bill's payments as that change
  leaves them, and an amount or a day is another one when it differs from those.
- **A change names at most 120 payments**, and one that would cover more is refused,
  never cut short. The simulation itself looks as far ahead as the forecast does.
- **A new first date is a new day for the bill**, so it is compared with the bill's
  own day. An edit that moved the next payment alone does not count as that day.
  From a later payment on, it has to fall after the payment before that one: the
  earlier ones still come, and an earlier day would draw them twice.
- **Editing a change keeps the payments it names** until another start, number or
  scope is picked. When none of them is left, the form is on the next payment.
- **A payment moved from after the period into it is drawn**, in the forecast as in
  the scenario: slots are walked as far as the last one an edit brings back.
- **No payment is put before today.** A move by days that would do so to any payment
  it covers is refused as it is typed.
- **A made-up item is on an account a schedule can be on**: the person's own, open,
  and not the one a shared group settles through.
- **A change starts within five years**, at one of the bill's next 120 payments, and
  names up to 120 payments from there, however far apart they are.
- **A slot the person already edited keeps its own amount** under a permanent
  change of amount, as a save of the bill does. The change says how many. An edit of
  the day alone has no amount to keep. A change for good is made from the bill's own
  amount and day, not from those of an edited payment.
- **A split moves its category lines.** With another total, transfer lines keep
  their amounts, because how much of a paycheque goes to savings is not known to
  follow the total.
- **A scheduled investment's amount** is what reaches the cash account, in that
  account's currency.
- **An estimated bill given an amount** is no longer estimated on those slots, or
  from that slot on.
- `from` names a slot. When the bill has moved past it, the change starts at the
  first pending slot on or after it.

### Worked examples

Chequing holds 1,000.00 on January 1. Rent is 800.00 on the 5th and pay is
900.00 on the 20th, both monthly. Three months are shown.

| Plan | Jan 5 | Jan 20 | Feb 5 | Feb 20 | Mar 5 | Mar 20 |
|---|---|---|---|---|---|---|
| none (baseline) | 200 | 1,100 | 300 | 1,200 | 400 | 1,300 |
| rent 1,150 in January only | -150 | 750 | -50 | 850 | 50 | 950 |
| rent 1,000 from February on | 200 | 1,100 | 100 | 1,000 | 0 | 900 |
| rent 700 for 2 payments | 300 | 1,200 | 500 | 1,400 | 600 | 1,500 |
| skip January's rent | 1,000 | 1,900 | 1,100 | 2,000 | 1,200 | 2,100 |
| January's rent 20 days later (Jan 25) | 1,000 | 1,900 | 300 | 1,200 | 400 | 1,300 |
| pay stops from February | 200 | 1,100 | 300 | 300 | -500 | -500 |
| new bill of 500 once, on Feb 1 | 200 | 1,100 | -200 | 700 | -100 | 800 |

## 4. The chart

The overlay is drawn while the planner is open and at least one change is switched
on. Closing the planner returns the chart, its legend, bubbles and summary to
exactly what they were (INV-WHATIF-002).

- The scenario is a solid, unfilled line in `chartColors.projected`, wider than the
  baseline, which keeps its fill at reduced strength. Both are named in a legend, so
  colour is not the only sign.
- Both lines share one set of dates, the union of their own. A day on which one of
  them has no point carries its last balance forward, because a balance holds until
  something moves it.
- With several accounts picked, the scenario is drawn for their total only.
- The tooltip gives both balances and their difference. The high and low bubbles
  mark the scenario.
- The summary compares starting, ending and lowest balance, the lowest with its day,
  and the difference of each.
- While the scenario is drawn, the planner's own notes (section 5) stand in for the
  chart's notes about accounts below zero, which are about the baseline.
- The form's unsaved entry is previewed in the scenario as it is typed. The entry of a
  change that is switched off is not drawn, as that change is not.

## 5. Problems that are pointed out

| Problem | When |
|---|---|
| an account falls below zero | below in the scenario and not in the baseline: account, day, balance |
| an account falls further below | below in both, and its lowest is lower in the scenario |
| an account still falls below zero | below in both, and no further in the scenario |
| a shortfall is solved | below in the baseline and not in the scenario; shown as good news |
| an account cannot be checked | an amount on it is unknown in the scenario; it is named, as the chart's own notes name it |
| a change has nothing to act on | the bill is gone, inactive or its account closed, or none of its slots is pending |
| the payment a new date is for is gone | a permanent change with a new first date whose own slot is no longer pending. It is not moved to the next one: that would set the bill back to a day it was already paid for |
| some of a change's payments are gone | paid, skipped, or no longer on the schedule |
| a change is not visible here | the scenario would be the same without it on the chosen accounts, or it comes only after the chosen period |
| the scenario cannot be drawn | section 6 |

Accounts are checked as the baseline's own notes check them: every spendable
account, in its own currency, whatever the chart shows.

## 6. Unknown data

The forecast withholds a line when an amount or a rate is unknown, and says which
one. The scenario does the same, on its own:

- The baseline is withheld: the chart shows its refusal as today, and no scenario is
  drawn over nothing. The planner says so.
- Only the scenario is withheld: the baseline stays, and the planner names the
  schedule or the currency and why.
- **A loan or mortgage the chart shows.** What each payment credits to the debt is
  priced by the server from the real schedule (INV-LOAN-009), and the browser cannot
  price a changed one. While a changed bill pays into a loan that is on the chart,
  the scenario is withheld, naming the bill and the way out: show the account it is
  paid from.

- **A payment into an account of another currency.** What lands there is set when it
  posts, so the scenario is withheld with that reason, not as an amount to fill in.
- **While the chart waits for its loans** the planner says nothing: a request that has
  not answered is not missing data.

An unknown figure is never drawn as zero or as the baseline's figure.

## 7. Where a plan is kept

In `localStorage`, one entry, with a version number and the ids of the signed-in
person and of the account owner they act for. An entry of another version or another
person is ignored. The key is in `IDENTITY_SCOPED_LOCAL_KEYS`, so a switch of context
drops it (INV-SHARE-003), and wiping the account's data drops it. It outlives a
sign-out: when somebody else signs in, `adoptUserLocalStorage` sets it aside for its
owner, who finds it again at the next sign-in.

A plan holds ids, dates, amounts, and the names of the bills it changes and of the
items made up. It is read through a validating parser: a change that does not parse is left
out, never guessed at.

A change made in another tab of this browser is taken over at once, so neither tab
writes an older plan over the other's.

The planner itself starts closed on every visit.

## 8. Applying

**Review and apply** opens a dialog that lists every switched-on change, before and
after, each with a checkbox. Each is in one of these states:

| State | Which | What happens |
|---|---|---|
| ready | everything not named below | stored by the endpoint below |
| needs the editor | another amount on a split, a scheduled investment, a loan or mortgage payment; a permanent amount on a bill in a foreign currency | a button opens the bill form or the payment editor with the new total filled in; saving there takes the payment, or the change, off the plan |
| not yet | a permanent date or frequency change, or a permanent amount that needs the editor or replaces an estimate, starting later than the next payment; skipping a later payment of a scheduled investment, a loan or a mortgage | the reason is shown; it becomes possible once that payment is the next one |
| not yet, its date has passed | a new date, or a made-up item's first one, that was still to come when it was planned and is before today now | the dialog asks for today or a later date |
| not yet, its rate is not known | a new amount of a trade in another currency than its cash account, while no rate between them is known | the pair is named: with no rate there is no total to fill in |
| not yet, its category is gone | a made-up item whose category was deleted, or became one for transfers only | the dialog asks for another one; the form opens with none |
| not yet, it needs another change | a payment that is on the bill only once the plan's permanent change of it is stored, while that one is unticked, not storable here, or, for a payment that needs the editor, not stored yet | the reason is shown |

A row's state follows the other ticks: it is what storing that change finds on the
bill then. Every ready, ticked row is in the request, so none is reported as applied
without having been stored.

The skips of one bill are one run, however many changes they were planned as: they
are judged together and sent in order as one change.

What `ready` stores:

| Change | Stored as |
|---|---|
| amount or date on slots | an override per slot, created or updated |
| skip, for the slots that are next in line | the ordinary skip of a payment |
| skip, for a later slot | an override of amount 0 that is never posted automatically; the dialog says that this payment will ask to be skipped when it comes due |
| permanent amount from the next payment | the schedule's amount; an estimated bill stops being estimated |
| permanent amount from a later slot | the schedule's amount, and an override at today's amount for each earlier pending slot without one that states an amount |
| permanent date or frequency | the schedule's next due date and frequency; edited payments that no longer fall on the pattern are deleted, and the dialog says how many |
| stop from the next payment | the schedule is made inactive |
| stop from a later slot | the schedule's end date is the day before it |
| `new` | a schedule, never a posted transaction |

`POST /scheduled-transactions/what-if/apply` takes three bounded lists: changes of
occurrences, changes of schedules, new schedules.

- **One transaction (INV-WHATIF-003).** Everything selected is stored or nothing is.
  The category-owner lock is taken first, then every named schedule is locked in id
  order.
- **Judged against what was reviewed.** Each schedule carries the `updatedAt` and the
  `nextDueDate` the person saw, and the id and `updatedAt` of every edited payment it
  still had to come. Any difference refuses the whole request with 409 before
  anything is written; the page reloads and the plan stays.
- **A second send stores nothing twice.** Any stored change moves a pin, so a repeat
  is a 409. A new schedule is created under the id its plan entry was given, and an
  id already in the table is the same 409. The page treats a made-up item whose id is
  among the loaded schedules as applied and takes it off the stored plan, so a lost
  answer leaves nothing counted twice, nor stored again once that schedule is gone.
- Schedule changes are written before occurrence changes, the order the simulation
  uses. Slots are then checked to be pending on the schedule as written.
- History entries are recorded after the commit, one per schedule changed or
  created, so each can be undone. An override and a skip have no entry, as they have
  none when made one at a time. Undoing a changed bill puts it back as it was before
  the plan, on the payment that was next then, also when the plan skipped that one;
  redoing it leaves it as the plan did. Edited payments stay, those held at the
  earlier amount included, which the dialog says it will make.

- **The payment editor opens on the payment's own lines**, under the total filled in:
  a loan's interest and principal on that day (INV-LOAN-009), a paycheque's deductions
  in what is left of the year (INV-PAYROLL-003). Where a line cannot be worked out,
  or the payment is further off than the server prices, the editor says that the
  lines are the schedule's. When they cannot be read, it does not open. A payment the
  plan also moves has the lines of its new day; a loan's are known for that day only
  while it passes no other payment and the rate and fees on both sides are the same.
- **What a refusal names is read again.** Schedules, accounts and categories come from
  the server after one, not from the browser's cache.
- **No answer is not a refusal.** Without a response, or with a gateway's 5xx in its
  place, the plan may have been stored. The page says so, reads the schedules from the
  server again and keeps the plan.
- **The review stays open until the editor can be.** What the editor needs is fetched
  while the dialog waits, and a failure leaves the dialog as it was.
- **A bill in a foreign currency opens on the planned total.** What the biller charges
  is worked out from it at the rate and the fee in force, until a person enters that
  amount.
- An editor opened for a change belongs to that change only: the next form opened on
  the page starts from its own bill, and removing a payment's old edit is not a save.

After a success the applied changes leave the plan and the page reloads its
schedules. The plan's other changes stay.

**Delegates** use the planner to look, not to apply: the route is closed to a person
acting for somebody else, and the button says so. They keep the ordinary editors
their grant gives them.

## 9. Invariants

- **INV-WHATIF-001** The scenario line is the forecast of changed schedules: the
  builders, accounts, period, currency, conversion and day are the baseline's.
- **INV-WHATIF-002** A plan changes no schedule, reminder, total or other surface
  until it is applied, and a closed planner changes nothing on the chart.
- **INV-WHATIF-003** Applying is one transaction judged against what the person
  reviewed: every selected change is stored, or none is, and a repeat stores nothing.

It also relies on INV-OCCURRENCE-001 (a skip consumes one slot), INV-OCCURRENCE-003
and INV-OCCURRENCE-004 (what an occurrence costs), INV-LOAN-009 (loan credits),
INV-PAYROLL-003 (deductions left in the year),
INV-SHARE-003 (browser storage and identity) and INV-MONEY-001 (precision).

## 10. Screen

- A bar directly under the chart card: "What If?", one line of explanation, a badge
  with the number of changes, a chevron. It is a button with `aria-expanded`.
- Under that line, open or closed, a person with a loan or mortgage of their own that is
  open and still owes is pointed to its Overpayment Simulator, with a link to each one's
  account page (`WhatIfLoanHint`). The links sit outside the button. A delegate sees them
  only with the Reports grant, which the loan page's projection needs.
- Opening it unfolds a hidden chart; hiding the chart closes it.
- Open, it holds the list of changes, the entry form inline (not a dialog, so the
  chart stays in view), the problems, and **Clear** and **Review and apply**.
- The two ways in are "Change a bill" and "Add something new".
- Each change says its bill, its payments and what happens to them, with a switch, an
  edit and a remove button. Removing one, and clearing the plan, asks first.
- A payment is named by the day it falls on, which an edit may have moved, and not by
  its slot. The amount field is empty, and says so, while the payments a change covers
  differ in amount.
- A change that runs into another one of the plan is refused with the payments of that
  one, so the person knows which to edit.
- On a phone the form's fields stack and the buttons take the full width.

## 11. Tests

| Claim | Test |
|---|---|
| the table of section 3, and each rule under it | frontend unit, simulation through `buildForecast` |
| slots do not slide; stale changes are named | frontend unit |
| skipped slots count toward the payments left | frontend unit, forecast |
| merging two lines on different days | frontend unit |
| overlay only while open; closing restores the chart; hiding the chart closes it | frontend component |
| withheld baseline, withheld scenario, loan on the chart | frontend unit and component |
| each problem of section 5 | frontend unit |
| storage: version, person, malformed entries, a switch of context, another sign-in | frontend unit |
| the states of section 8 | frontend unit |
| each row of the "stored as" table | backend integration, real PostgreSQL |
| one refused change stores nothing | backend integration |
| stale schedule, stale override, repeated send, repeated new id | backend integration |
| another user's schedule or account is refused | backend integration |
| a delegate is refused | backend unit, route metadata |
| two applies at once: one wins, one 409 | backend integration, two connections |

## 12. Decisions

1. Plans hold changes to existing bills **and** made-up items.
2. A total can be tested on any bill. Applying one to a split opens the ordinary
   editor with the total filled in; the planner never distributes it over the lines.
3. A plan is remembered in this browser and nowhere else.
4. Delivered as this spec and one pull request.

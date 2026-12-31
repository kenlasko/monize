---
title: "The server projects a paycheque's yearly deductions with the same walk as the browser forecast, for every bill at once"
author: Ken
date: 2026-12-31
branch: fix/payroll-server-forecast
cost: { minutes: 79, tokens: 639222 }
id: l-96f4d63d
scope: repo
status: active
src: agent
touches:
  - backend/src/payroll-deductions/payroll-deduction-projection.ts
  - backend/src/scheduled-transactions/payroll-occurrence-amounts.ts
  - frontend/src/lib/forecast.ts
---

## Decided
The account page's projected balance and the Bills & Deposits forecast disagreed because only the browser applied payroll deduction rules. The server now applies them where every scheduled occurrence is priced, so the account forecast, calendar, budgets, reminders and the assistant all agree with the bills page.

The room left under a yearly maximum depends on every bill that shares the category, so the server loads those bills itself, whichever account or window was asked for. Two paycheques on one day take the room in bill id order, so how a screen sorts its list cannot change the answer.

The bills list and dashboard get the next paycheque's amount in a separate field. The existing effective amount stays the template's, because the browser forecast starts from it and applies the rules itself.

In the code: `projectPayrollDeductions` (backend/src/payroll-deductions/payroll-deduction-projection.ts), `withPayrollDeductions` and `withNextPaychequeAmounts` (backend/src/scheduled-transactions/payroll-occurrence-amounts.ts), `spendPayrollDeductions` (frontend/src/lib/forecast.ts).

## Tried and ruled out
Putting the deducted figure in the existing effective amount: the browser forecast would take the deductions off twice.

Pricing only the bills a caller asked for: the other paycheque may be paid into another account, and each page would then find different room.

## Watch out
The browser and server walks are two copies of one rule. A change to one is a change to both. Hand-picked cases missed differences that comparing thousands of random bills in both would show.

A projection can still differ from the posting. Posting lowers a deduction line and never raises one, so a line set to zero at the maximum posts as zero after the reset until the user restores it, although every forecast already shows the deduction.

An occurrence whose amount was typed by hand still uses up the yearly maximum in the projection, even with its split turned off, because the payroll spec says so. The posting then collects nothing for it.

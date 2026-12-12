---
title: "The Payees list keeps its page, search and filters in the URL, and both Back buttons return to that page"
author: Ken
date: 2026-12-12
branch: fix/payees-back-page
cost: { minutes: 8, tokens: 28097 }
id: l-41061056
scope: repo
status: active
replaces: l-ee336aad
src: agent
touches:
  - "frontend/src/app/payees/[id]/page.test.tsx"
  - "frontend/src/app/payees/[id]/page.tsx"
  - frontend/src/app/payees/page.test.tsx
  - frontend/src/app/payees/page.tsx
  - frontend/src/lib/payeeListUrl.test.ts
  - frontend/src/lib/payeeListUrl.ts
---

## Decided
The Payees page's page number, search text and status/category filters live in the query string (`page`, `q`, `status`, `category`; defaults left out), rewritten in place with router.replace as the Transactions page does, so the browser's Back from a payee reopens the same page of the same list and paging adds no history entries. The filters go in with the page because a page number means nothing once the filters reset. A URL page past the end (payees merged or deleted since) shows the last page.
The detail page's own "Back to payees" buttons (and the redirect after a merge) go to the list as last seen: the list remembers its query string in the memory-only page-snapshot store, cleared on logout, and the detail page reads it. Plain /payees when the list was not seen on this tab (deep link, reload).

## Tried and ruled out
Only the page number in the URL: arriving with the old page but default filters shows a different list.

## Watch out
The URL the page arrives on is not rewritten (the page test checks replace is not called on mount). Sort stays in localStorage, as it was. trail check matches this change against Node's Oct 29 AccountList status-filter layout learning; that is about the filter's wrapper markup, not this.

In the code: frontend/src/lib/payeeListUrl.ts (parse/serialise, rememberPayeeListQuery, payeeListHref), frontend/src/app/payees/page.tsx (displayPage clamp + replace effect), frontend/src/app/payees/[id]/page.tsx (router.push(payeeListHref())).

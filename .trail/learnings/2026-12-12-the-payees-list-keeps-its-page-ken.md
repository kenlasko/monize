---
title: "The Payees list keeps its page, search and filters in the URL so Back from a payee returns to the same page"
author: Ken
date: 2026-12-12
branch: fix/payees-back-page
cost: { minutes: 3, tokens: 61107 }
id: l-ee336aad
scope: repo
status: active
src: agent
touches:
  - frontend/src/app/payees/page.tsx
---

## Decided
The Payees page's page number, search text and status/category filters live in the query string (`page`, `q`, `status`, `category`; defaults left out) and are rewritten in place with router.replace, the same way the Transactions page keeps its page. Back from a payee's detail page then reopens the same page of the same list, and paging adds no history entries. The filters go into the URL along with the page, because page 3 means nothing once the filters reset. A URL page past the end (payees merged or deleted since) shows the last page.

## Tried and ruled out
Only the page number in the URL: arriving with the old page but default filters shows a different list.

## Watch out
The URL the page arrives on is not rewritten (the page test checks replace is not called on mount). Sort stays in localStorage, as it was. The detail page's own "Back to payees" button still pushes plain /payees.

In the code: frontend/src/lib/payeeListUrl.ts (parse/serialise), frontend/src/app/payees/page.tsx (displayPage clamp + replace effect).

---
title: "Back did not close a dialog on a page that reads the URL; a popstate listener must be subscribed once, not per render"
author: Node
date: 2027-01-02
branch: claude/issue-3494
cost: { minutes: 57, tokens: 451500 }
id: l-f871e102
scope: repo
status: active
src: agent
touches:
  - frontend/src/app/settings/bank-sync/page.link.test.tsx
  - frontend/src/components/ui/Modal.test.tsx
  - frontend/src/components/ui/Modal.tsx
  - docs/future-plans/bank-sync-review-tasks.md
  - docs/specs/bank-sync-notifications.md
  - docs/specs/bank-sync.md
  - docs/specs/import-duplicate-review.md
  - frontend/src/app/settings/bank-sync/page.tsx
  - frontend/src/components/settings/bank-sync/BankSyncAccountRow.tsx
  - frontend/src/components/settings/bank-sync/BankSyncConnectionCard.tsx
---

## Decided
- The shared dialog subscribes its popstate listener once per opening and reads the close handler through a ref. The router renders synchronously inside popstate, so a listener removed and added again during that dispatch is never called and Back silently does nothing.
- A notification link that opens a dialog clears its query only after the page's first data read: on a full page load the router follows history.replaceState only after its own effects have run, and child effects run before them.
- Several affected bank accounts are named by their connection in the link, one account by its own id: the stored target is 255 characters and is dropped whole when longer.

In the code: `Modal.tsx` (attemptCloseRef), `useBankSyncLink.ts` (consume), `bankSyncLinkQuery` in `bank-sync-notifications.ts`.

## Tried and ruled out
- Trusting the jsdom page tests for the history behaviour: they passed while the real app kept the dialog open on Back, because the test mock of useSearchParams does not re-render during popstate. A browser run against the dev server found it, and the existing Review button failed the same way on that page.

## Watch out
- Any page that starts using useSearchParams, usePathname or useRouter state now re-renders inside popstate. A popstate listener whose effect depends on an inline callback stops firing there.
- To test it in jsdom, add a popstate listener before rendering that calls flushSync to re-render the page (see the Modal test about Back).

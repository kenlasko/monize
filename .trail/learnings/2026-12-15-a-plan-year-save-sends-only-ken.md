---
title: "A plan-year save sends only what the reader changed, and a card never falls back to figures loaded before a save"
author: Ken
date: 2026-12-15
branch: feat/retirement-accounts-phase3
cost: { minutes: 325, tokens: 1494942 }
id: l-6ebb2cb8
scope: repo
status: active
src: agent
touches:
  - frontend/src/app/taxes/retirement-accounts/page.test.tsx
  - frontend/src/components/taxes/RetirementPlanCard.test.tsx
  - frontend/src/components/taxes/RetirementPlanFormSection.tsx
  - frontend/src/components/taxes/useRetirementPlanYear.ts
  - frontend/src/i18n/messages/en/taxes.json
  - frontend/src/i18n/messages/xx/taxes.json
  - website/docs/search-index.json
  - website/docs/taxes.html
  - website/docs/taxes.md
  - docs/future-plans/retirement-accounts-tasks.md
---

## Decided
The Retirement Accounts year dialog sends only the deadline and limit amounts the reader changed, and the API leaves a deadline that is not sent as stored. Sending the whole form back looked harmless but overwrote a figure entered elsewhere (another tab, another device) since the page loaded.

A card takes the page's reload as its answer when it covers the year showing, and treats the page-loaded summary as out of date once a year is saved, so stepping away and back loads the year instead.

In the code: `putYear` in `backend/src/retirement-plans/retirement-plans.service.ts`, `RetirementPlanYearForm.tsx`, `useRetirementPlanYear.ts`.

## Tried and ruled out
- react-hook-form's own focus on a refused field: the account and category pickers are not registered inputs, so a refused Save in a tall dialog looked like nothing happened. The form marks its fields and scrolls to the first refused one itself.
- Register links naming every plan account: the register drops brokerage accounts from its selection, and an empty selection there means all accounts. The link leaves them out and is not offered when none is left.

## Watch out
- A dialog focuses its first field one frame after opening. A Playwright test that types into another field straight away can have its text land in the first one; wait for the first field to be focused.
- `npm run test:unit -- retirement` in a checkout whose path contains "retirement" matches every suite. Pass `src/retirement-plans/`.

# Tasks: help where the question arises

Task list for `docs/future-plans/in-app-help-contextual-links.md`. Needs plan 2
merged. Check a box only when its gate passes and is quoted in the commit or PR.

## Mechanism (one PR)

- [x] `InfoTooltip` `learnMore?: DocsLink`; the popover stays reachable on hover.
- [x] `EmptyState` `help?: DocsLink`.
- [x] `HelpLink` component; the four existing inline docs links migrated to it.
- [x] Guard: a docs URL only in `HelpLink`, `PageHeader` and `HelpSection`.
- [x] `help` namespace additions: English, pseudo-locale, every locale.
- [x] Unit tests listed in the plan.
- [x] `docs/frontend/ui-conventions.md` entry; `frontend/CLAUDE.md` rows.

## Batches (one PR each; add keys, add missing guide sections)

- [x] 1. Transactions (issue #2053): `learnMore`/`HelpLink` on the transfer
  form's category note, the Split Details heading, the foreign-currency
  rate caption (known rate and no-rate-found), and the register's Status
  column; `help` on the Reconcile page.
- [x] 2. Currencies (issue #2053): a new "Rate Direction" guide section and
  its tooltip on the Rate History dialog's Stored rates heading, a named
  pair plus Fill-gaps link on an unresolved Rate column value, a link from
  the no-price-symbol notice, and a Default Currency help link.
- [x] 3. Investments (issue #2054): `learnMore` on Cost Basis/TWR/MWR and the
  Value Change/Investment Result chart tooltips, a new tooltip on Total
  Amount, and two new guide sections ("Total Amount or Price: Which One
  Wins", "Cash vs. Investment Performance").
- [x] 4. Bills and deposits (issue #2054): `learnMore` in the occurrence
  picker and the override editor, a new tooltip on Funding Account, and an
  extended "Investment Scheduling" guide paragraph.
- [x] 5. Budgets (issue #2054): `learnMore` on Rollover Rules (wizard and
  per-category), Excluded Accounts, and the Spending Velocity heading, plus
  a new "Excluded Accounts" guide section.
- [x] 6. Rules (issue #2055): `learnMore` on group negation and Stop
  processing, the test panel's section heading and the run-on-existing
  dialog; `help` on the rules list; a rule's history empty state links to
  "A Rule's History" (issue #2850).
- [x] 7. Import wizard errors (issue #2055): each Money and KMyMoney error
  code chooses its section through one map
  (`frontend/src/lib/import-mny-error-docs.ts`,
  `frontend/src/lib/import-kmy-error-docs.ts`) used wherever the failure
  renders; CSV column
  mapping and the Sign field; the OFX/QFX and QIF quirks sections from the
  upload step.
- [x] 8. Backups and security (issue #2055): encrypted backups, restore and
  2FA backup codes.
- [x] 9. Empty first-run screens (issue #2055): every feature's unfiltered
  empty list takes `help`; a filtered or failed variant does not. Issue
  #2850 covered the lists added since: shared expense groups and a group's
  expenses (only while no search or filter narrows them), payroll
  deduction rules, connected apps, warranty claims, budget buckets, loan
  settlements ("Payment Matching"), the AI review inbox and the insights
  list.
- [x] 9a. Bonds (issue #2850): a new "Government Bonds" guide section in
  `website/docs/investments.md`, with "On Sale Now" and "Terms History"
  under it, explains a programme-linked bond's detail page and why each
  view can be empty; the two empty states link there (`bondsOnSale`,
  `bondTermsHistory`).

## Verification (each PR)

- [x] Frontend gates, quoted (batch 9 completion, issue #2850): `eslint
  --max-warnings=0` on the changed files clean; `tsc --noEmit` clean (run
  with `NODE_OPTIONS=--max-old-space-size=4096`: the default heap aborts
  on the worker machine); `npx vitest run src/lib/docs-links.test.ts
  src/test/ui-conventions.test.ts` plus the touched components' specs --
  `Test Files 11 passed (11)`, `Tests 454 passed (454)`, then after the
  filtered-empty fix `Test Files 5 passed (5)`, `Tests 233 passed (233)`
  and `src/app/accounts/[id]/page.test.tsx` `26 passed`. No catalog string
  changed (`help.howThisWorks` already existed), so `i18n:check` was not
  run; `npm run lint` over the whole tree and `test:changed` were left to
  CI. Round 3 (bonds section, shared-expense no-match copy): `npm run
  docs:build` regenerated `investments.html` and `search-index.json`;
  `npm run i18n:check` clean; `tsc --noEmit` clean; the bond card, terms
  tab, `docs-links`, `website-docs` specs -- `Tests 280 passed (280)`;
  both shared-expenses pages and `messages.parity.test.ts` -- `Tests 1943
  passed (1943)`.
- [x] Frontend gates green, quoted (batches 3-5, issue #2054): `npm run
  lint` -- `eslint .` clean; `tsc --noEmit` clean; `npm run i18n:check` --
  pseudo-locale up to date; `npm run docs:build` -- `0 written, 0 removed,
  27 total` after the guide edits; `npx vitest run src/lib/docs-links.test.ts
  src/components/help/HelpMarkdown.test.tsx` -- `135 passed`;
  `src/i18n/messages.parity.test.ts` -- `1867 passed`; `npm run test:changed`
  -- `Test Files 877 passed (877)`, `Tests 16382 passed (16382)`.
- [x] Frontend gates green, quoted (batches 1-2, issue #2053): `eslint`
  on the changed files clean; `tsc --noEmit` clean; `npm run i18n:check` --
  pseudo-locale up to date; `npm run docs:build` -- `2 written, 0 removed,
  27 total` after the Rate Direction section; `npx vitest run
  src/lib/docs-links.test.ts src/components/help/HelpMarkdown.test.tsx` --
  `134 passed`; `src/i18n/messages.parity.test.ts` -- `1862 passed`;
  `npm run test:changed` -- `Test Files 880 passed (880)`, `Tests 16521
  passed (16521)`.

---
title: "Investment charges spec (issue 2655): what the writer audit found and what the doc guards do not check"
author: Node
date: 2026-12-01
branch: claude/issue-2655
cost: { minutes: 24, tokens: 356869 }
touches:
  - docs/specs/investment-charges.md
  - docs/future-plans/investment-charges.md
  - docs/system-invariants.md
  - docs/verification-contract.md
  - docs/financial-semantics.md
---

## Decided
- The spec for #2481 is docs/specs/investment-charges.md; section 17 lists the choices it makes beyond the agreed design, awaiting the maintainer. INV-CHARGE-001..006 are `unenforced`.
- A cash distribution's gross is `total_amount + commission`, stored nowhere. Income surfaces read the gross; anything measuring a gain or a return reads the net (`total_amount`).
- Legacy rows are classified by columns, never by a guessed source: email-booked (`email_receipts.investment_transaction_id` with an applied `email_trade` request), the KMyMoney shape (cash row = (total - commission) * rate), everything else gets one FEE line marked `needs_review`.

## Watch out
- Writers disagree today about a distribution's commission: the API/form/MCP/assistant ignore it, the email reader subtracts it (`tradeExecutedTotalUnits`), QIF and Money ADD it when the file has no amount, KMyMoney stores a gross total beside a net cash row and drops the fee categories.
- The Money and KMyMoney writers put a category on the linked cash row (`fitMnyCategory` in write-investments.ts). Budgets and the category page select by category id with no investment exclusion, so those rows count there and not in the built-in reports. INV-REPORT-001's note says this cannot happen.
- `InvestmentTransactionsService.update` re-derives the total from the stored price when the commission changes; on an imported distribution the price is per-share or NULL, so the total is replaced.
- `backend/src/common/doc-paths.spec.ts` does not scan docs/specs/ at all: it scans docs/*.md, docs/backend|frontend/*.md, CLAUDE/AGENTS strictly and docs/future-plans weakly. A wrong path in a spec fails nothing; check it by hand.
- A new INV id needs a verification-contract.md matrix row; run `npm run test:unit -- invariant-catalog-parity`, since test:changed does not select it.

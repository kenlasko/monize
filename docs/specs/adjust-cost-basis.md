# Adjust Cost Basis

Specification for the `ADJUST_COST_BASIS` investment action (issue #3344): a
dated correction of what a position cost, with no shares, no cash and no income.
Written per `docs/financial-calculation-contract.md` section 9.

A broker's statement can show another cost basis than Monize computes, although
both agree on the shares: a corporate action allocated the cost differently, a
fund reported a notional distribution, a transfer arrived with another cost, or
the broker rounds. Before this action the only ways to correct it were to
rewrite a real trade or to remove and add back every share.

## 1. The model

`ADJUST_COST_BASIS` is a value of the `investment_action` enum and a **base
action of its own**, not a refinement in `baseInvestmentAction`: nothing else
moves the basis alone. No new column: the amount is stored in
`investment_transactions.basis_adjustment`, which an option exercise's stock leg
already uses for "an amount that joins the basis and moves no cash"
(`docs/specs/stock-options.md` section 6.3). `exercise_leg` tells the two apart.

| Field | Value |
| --- | --- |
| `security_id` | required |
| `basis_adjustment` | the signed change of the position's total cost, in the **security's currency**; never null and never zero |
| `quantity` | 0 |
| `price` | null |
| `commission` | 0, and no charge lines |
| `total_amount` | 0: nothing was paid, so no sum of totals can count it |
| `exchange_rate` | security currency to the settlement account's, as on every row |
| `funding_account_id`, `transaction_id` | null: there is no cash row |
| `description` | the reader's note |

**The difference is stored, not the target.** A person may state either the
signed change (`basisAdjustment`) or the basis the statement shows
(`targetCostBasis`). A target is resolved to a change inside the write's own
transaction, against the basis at the row's place, and only the change is
stored. A stored target would silently absorb every later correction of an
earlier row; a stored change stays what the reader approved.

**A confirmed card states both.** The assistant and the MCP server resolve a
target when they build the card, and the write comes later: after another row
of the same batch, or after an edit in between. The signed request therefore
carries the change the card showed and the target it came from, and the write
refuses when the change no longer gives the target. A change stated on its own
carries no target and is written as stated.

## 2. Invariants

1. **Only the basis moves** (INV-HOLDING-005). No shares, no cash row, no
   income, no invested or external flow, no price. The action is not in
   `SHARE_MOVING_ACTIONS`, `CASH_INCOME_ACTIONS`, `MARKET_PRICED_TRADE_ACTIONS`
   or `actionCarriesTotal`, and `investedFlowKind` is `none`.
2. **It takes effect at its place in the replay order** (date, then entry
   order). Rows before it are read as they were; a disposal after it relieves
   the adjusted average.
3. **Every replay applies it the same way** (INV-HOLDING-002), through
   `applyBasisAdjustment` in `backend/src/securities/investment-replay.util.ts`.
4. **It realizes nothing**, whatever its sign. A decrease is not a return of
   capital: it never produces a gain on its own date.
5. **The basis never goes below zero.** A write that would take it there is
   refused. Section 5 says what a replay does when a later edit of the history
   leads there.
6. **A rejected write has written nothing.** Every refusal in section 4 is
   decided inside the write's transaction, under the holdings lock, before the
   first statement that writes.

## 3. Numerical examples

| Position before | Adjustment | Basis after | Later sale |
| --- | --- | --- | --- |
| 1,000 units, basis 10,500 | -500, or target 10,000 | 10,000 (10.00 a unit) | all for 12,000 realizes 2,000, not 1,500 |
| 600 units, basis 6,300 | +300 | 6,600 (11.00 a unit) | 300 for 3,600 relieves 3,300 and realizes 300 |
| 10 units, basis 500 | -500 | 0 | all for 700 realizes 700 |

A position held in another currency than its account, bought as 100 units at 10
USD with a rate of 1.30 (1,000 USD, 1,300 CAD): an adjustment of +50 USD on a
row whose rate is 1.40 gives 1,050 USD and 1,370 CAD.

In the month of the first example, with a value that stays at 11,000, the
capital gain for the month is 0 before and after the adjustment, and so are the
period's flows and its investment result. Only the gain since purchase changes,
from 500 to 1,000.

## 4. What a write refuses

`resolveBasisAdjustmentWrite` (`backend/src/securities/basis-adjustment-write.ts`)
is the one check, run by create, update, the previews of both, and the crossing
back from VOID. The assistant, the MCP server and a bulk write reach it through
the same service methods.

| State | Answer |
| --- | --- |
| neither `basisAdjustment` nor `targetCostBasis` stated | refused: state one |
| both stated, and the change does not give the target | refused, naming the basis on that date: the history has moved since the card |
| a change of zero, or a target equal to the basis at the currency's own decimal places | refused: there is nothing to adjust |
| a quantity, a price, a commission or a funding account | refused: it changes the cost basis only |
| no units held at the row's place, or a short position | refused, naming the security and the date |
| the basis at the row's place is unknown | refused, naming the date of the entry that made it unknown (one that does not say what its shares cost, or an adjustment beyond the basis) and what to do about it |
| the change would take the basis below zero | refused, naming the basis on that date |
| `basisAdjustment` or `targetCostBasis` on any other action | refused: only this action takes one |
| inside a split, or in a schedule | refused by `EMBEDDED_INVESTMENT_SPLIT_ACTIONS` and `UNSCHEDULABLE_ACTIONS` |

An edit that changes neither the amount nor the row's place (date, account,
security) keeps the stored amount and is not judged again, so a note can be
corrected on a row whose surroundings have changed.

**An unknown basis is not repaired by this action.** A position whose shares
include some of unrecorded cost has no figure to correct, and a stored change
cannot say what the total should have been. The repair is the entry that lacks
the cost: an Add Shares takes a cost per share
(`docs/specs/add-shares-cost-basis.md`).

## 5. Missing data and later edits

A row can become impossible after it was written, when an earlier row is edited
or deleted. A replay never refuses, so it reads such a row as follows.

| The position at the row's place | Effect |
| --- | --- |
| units held, basis covers the change | the basis moves by it |
| no units, or a short position | none: there is no cost of held shares to change, and a short's credit is left alone |
| a decrease beyond the basis | the basis becomes 0 and **unknown** (`basis_adjustment_unusable`): what the shares cost cannot be stated |
| the basis is already unknown | the known part moves, and it stays unknown |
| `basis_adjustment` null or not a number | the basis becomes unknown, for the same reason |

A comparison with the basis allows one unit in the fourth decimal place, because
the amount is stored rounded and a replayed basis is not.

**Transferred shares.** The basis an adjustment is judged against carries what
a transfer released from the account the shares left, as the lots and the full
rebuild read it. `rebuildScopesFromTransactions` folds the security's rows of
every account for the same reason, and writes only the positions it was asked
for, so the stored average agrees with the figure the person entered. A
correction in the source account still does not rebuild the destination's
stored average until something writes to it or the holdings are rebuilt; that is
true of every edit there, not only of an adjustment.

**Currency.** A replay in another currency converts the amount as it converts a
return of capital: at the row's own rate into the settlement currency, as stated
when the target is the security's currency, at the market rate on the row's date
otherwise (INV-FX-001, INV-FX-002). The lots replay, which keeps a basis in the
currency its first purchase settled in, takes the amount as stated when that is
the security's own currency, whatever the brokerage's cash is in: an adjustment
names no funding account to agree with the purchase's. A row that cannot be
converted makes the basis unknown (`mixed_basis_currency`). Because the row converts at its own
date's rate, a decrease close to the whole basis can exceed the basis in the
account's currency while the security's own currency still covers it; the figure
in the account's currency is then unknown rather than a guess.

## 6. Limits the documentation states

- **Average cost only.** Monize keeps an average cost. A broker that sells by
  FIFO or by specific lots shows another basis after a partial sale without
  either being wrong; adjusting for that difference moves a gain between the
  sold and the held shares.
- **A return of capital has its own action.** Cash paid back by the fund is
  `RETURN_OF_CAPITAL`, which records the cash and a gain beyond the basis.
- **Order within a day.** An adjustment applies after the rows of its date that
  were entered before it. A trade entered later on the same date comes after it.
- **Filling in history later.** Adding a missing trade before an adjustment does
  not change the adjustment. The reader reviews it, or the difference counts
  twice.
- Not imported, not schedulable, not part of a split.

## 7. Where each surface reads it

| Surface | Mechanism |
| --- | --- |
| Stored holdings (`computeHoldingsMap`), undo rebuild, `getHoldingAt` | `basisAfterAdjustment`, in the security's currency |
| Cost-basis lots, realized gains, capital gains by period, an option's relief on exercise | `replayPositionBasis` |
| Custom investment report | `applyToState`; period returns are unchanged. A row that pools several accounts reads an adjustment as unusable when its own account's basis does not cover it, as the lots do |
| Net invested, invested-capital flows, returns, cash balances, net worth | unchanged: total 0, no cash row, flow kind `none` |
| The form | `GET /holdings/basis-at`, the same read the write judges against; the row's exchange rate where the security's currency is not the account's, required when no rate exists for the date |
| Register, history report, action history | the row's `basisAdjustment`, signed |
| AI assistant and MCP | in the action enums, with `basisAdjustment` and `targetCostBasis`; the card shows the resolved change and the basis before and after |

## 8. Tests

| Claim | Test |
| --- | --- |
| the helper: sign, clamp, tolerance, missing amount | `investment-replay.util.spec.ts` |
| the rules of sections 4 and 5, the examples of section 3 | `basis-adjustment-write.spec.ts`, `position-basis-replay.spec.ts` |
| one history gives one basis in every fold | `holdings.service.spec.ts`, `portfolio-calculation.service.spec.ts`, `investment-report-data.service.spec.ts` |
| no cash row, no flow, no income, no price | `investment-transactions.service.spec.ts` and the classification tables |
| create, edit, void, restore, undo, redo, two statements in one batch, transferred shares and the lock, against PostgreSQL | `backend/test/integration/adjust-cost-basis.integration.spec.ts` |
| the form in both modes, an unchanged edit, the refusals | `InvestmentTransactionForm.basis-adjustment.test.tsx` |

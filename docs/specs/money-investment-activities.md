# Microsoft Money investment activities

Specification for the ten investment actions that give every Microsoft Money
investment activity a Monize action of its own (issue #2975). A German Money
2000 file showed that Monize had no action for Money's short sale, buy to
cover, medium-term capital gain, other income, other expense or employee stock
option events, so the importer either approximated them or skipped them. The
maintainer asked for a one-to-one mapping. Written per
`docs/financial-calculation-contract.md` section 9.

## 1. The model

No new column. Each action is a value of the `investment_action` enum
(migration `20261211184116_money_investment_activities.sql`); the six that take
charge lines are in `investment_action_takes_charges` (migration
`20261211184117_money_activities_take_charges.sql`).

| Action | Money activity (English / German) | Kind |
| --- | --- | --- |
| `SHORT_SELL` | Short Sell / Leerverkauf | refinement of `SELL` |
| `BUY_TO_COVER` | Buy to Cover / Deckungskauf | refinement of `BUY` |
| `CAPITAL_GAIN_MEDIUM` | M-Term Cap Gains Dist / Mittelfr. Kursgewinne | refinement of `CAPITAL_GAIN` |
| `REINVEST_CAPITAL_GAIN_MEDIUM` | Reinvest M-Term CG Dist / Mittelfr. Kursgewinne wieder anl. | refinement of `REINVEST` |
| `MISC_INCOME` | Other Income / Sonstige Einkünfte | refinement of `DIVIDEND` |
| `MISC_EXPENSE` | Other Expense / Sonstige Ausgaben | base action |
| `OPTION_GRANT` | Grant / Bewilligung | base action, record only |
| `OPTION_VEST` | Vest / Übertragen | base action, record only |
| `OPTION_EXERCISE` | Exercise / Ausüben | base action, record only |
| `OPTION_EXPIRE` | Expire / Verfallen | base action, record only |

A refinement moves shares, cash, totals and prices exactly as its base does
(`baseInvestmentAction`); only the label differs, plus, for the two short
actions, the basis fold in section 2.1. A short position moved between
accounts uses the existing `TRANSFER_IN` / `TRANSFER_OUT` pair.

| Field | Short sale, cover | Medium-term | Other income | Other expense | Option events |
| --- | --- | --- | --- | --- | --- |
| `security_id` | required | as its base | as `DIVIDEND` (optional) | optional | required |
| `quantity` | shares | as its base | none | none | options, optional |
| `price` | per share | as its base | the gross, as `DIVIDEND` | none | strike, optional |
| `commission` | its charge lines | its charge lines | its charge lines | its charge lines (the whole amount) | 0 |
| `total_amount` | as `SELL` / `BUY` | as its base | cash received | its charges, cash paid | 0 |
| category | none | income | income | Expense, per charge line | none |
| cash | in / out | as its base | in | out | none |

An other expense is its charge lines and nothing else: one `FEE` line of the
amount Money stored, under the activity's category when that is an Expense
category (INV-CHARGE-004), else uncategorized. Its total is always the sum of
its lines (`deriveInvestmentTotal`); a total a caller sends beside them is
ignored. It is not modelled with an income category, which the
`income_category_id` triggers accept only of the Income type.

## 2. Invariants

1. **A short sale takes the position below zero.** `SHORT_SELL` subtracts its
   quantity and pays its proceeds (net of commission) into the cash account,
   exactly as `SELL`. `BUY_TO_COVER` adds its quantity and pays its cost
   (commission included) out, exactly as `BUY`.
2. **Only a short may hold fewer than no shares.** The oversell check
   (`validateNoNegativeHoldingsHistory`) accepts a row that takes a position
   lower, below zero, only when it is a `SHORT_SELL`, or a `TRANSFER_OUT` whose
   paired `TRANSFER_IN` reduces a short in the other account (section 2.2): a
   position a short sale or a moved short took below zero, as the fold reads
   one, not one only oversold by older history. A
   row that leaves a short where it was or raises it (a partial cover) is not
   an oversell, and nor is a split scaling a short. A `SELL`, `REMOVE_SHARES`
   or unpaired `TRANSFER_OUT` that would oversell is still refused.
3. **A cover realizes the short's gain.** The fold
   (`replayPositionBasis`) holds a short sale's proceeds as a credit against
   the position. A cover relieves its share of the credit and realizes
   `credit relieved - cover cost` on the cover's date, with the cover's
   quantity. A short sale realizes nothing.
4. **Medium-term is a capital gain.** `CAPITAL_GAIN_MEDIUM` is cash income of
   the capital-gain kind, `REINVEST_CAPITAL_GAIN_MEDIUM` its reinvested twin
   (`incomeKind` = `CAPITAL_GAIN_MEDIUM`). Surfaces that collapse kinds count
   them as capital gains.
5. **Other income is income.** `MISC_INCOME` pays in like a dividend, holds an
   income category and posts its gross to it. Surfaces that collapse kinds
   count it with dividends; surfaces that show the action show its own name.
6. **Other expense is an expense, not capital.** `MISC_EXPENSE` pays its
   charge lines out of the cash account, and each line posts `-amount` to its
   Expense category like any charge (INV-CHARGE-001). It moves no shares,
   changes no basis, is not income and is no external flow: paid from the
   brokerage's cash it lowers the investment result, as a fee does.
7. **An option event moves nothing.** The four `OPTION_*` actions move no
   cash and no shares, hold no category and are in no total. They record what
   Money recorded, on the option security, for history.

### 2.1 Short sale basis

| Row | Position after | Credit after | Realized |
| --- | --- | --- | --- |
| `SHORT_SELL` 4 at 25.00, fee 1.00 (proceeds 99.00) | -4 | 99.00 | none |
| `BUY_TO_COVER` 4 at 22.00, fee 1.00 (cost 89.00) | 0 | 0 | 10.00 |

A partial cover relieves the credit in proportion: covering 1 of -4 relieves
24.75 and realizes `24.75 - cost`. A cover larger than the short covers the
short and acquires the rest as a long position at the cover's price. A
`SHORT_SELL` on a long position is a sale of the held shares (`SELL`'s fold);
the remainder, if any, opens a short. In the stored holding a short position's
average cost is 0, as the writers already store it.

### 2.2 A short moved between accounts

Money records it as a pair: the source's short shrinks and the destination's
grows. In share terms the source receives shares and the destination gives
them up, so the import writes a `TRANSFER_IN` in the source and a linked
`TRANSFER_OUT` in the destination (the German fixture's INV-22). Every
quantity replay reads it correctly as it is. The fold moves the credit with
it: the `TRANSFER_OUT` that takes a flat or short destination below zero
waits for its paired leg, and the `TRANSFER_IN` that reduces the source's
short hands it the credit for the units moved.

| Row | Depot B | Depot A | Credit B | Credit A |
| --- | --- | --- | --- | --- |
| `SHORT_SELL` 4 in B, proceeds 99.00 | -4 | 0 | 99.00 | 0 |
| short moved B to A | 0 | -4 | 0 | 99.00 |
| `BUY_TO_COVER` 4 in A, cost 89.00 | 0 | 0 | 0 | 0, realized 10.00 |

An import writes all four rows in one statement, so they share `created_at`
and only their ids (handed out in Money's journal order) order them.
`orderTransferOutBeforeIn` puts the transfer's OUT leg ahead of its IN leg and
leaves every other row of the instant in its place, so the cover is still read
after the IN leg that hands over the credit.

## 3. Missing data

- A short sale whose proceeds cannot be converted into the position's
  currency leaves the credit unknown (`mixed_basis_currency`), and the cover's
  gain is `null`, never computed against a credit of zero.
- A `TRANSFER_OUT` of shares never held opens a short only when its paired
  `TRANSFER_IN` is in the replay and reduces a short there, the case the
  oversell check allows. Otherwise it is the oversell legacy history can
  hold: its units have no known cost (`quantity_only_action`) and a later
  purchase is a purchase, not a cover.
- An option event with no quantity or strike is stored as it is; nothing reads
  either.

## 4. Rows imported before this change

Money and QIF imports wrote these activities as approximations: a short sale
as `SELL`, a cover as `BUY`, a medium-term gain as `CAPITAL_GAIN`, Money 99's
other income and expense as plain cash transactions, and QIF's option events
as `ADD_SHARES` / `REMOVE_SHARES` / `BUY`. Stored rows are not rewritten; a new
import of the file writes the new actions.

## 5. Where each surface reads it

| Surface | Mechanism |
| --- | --- |
| Share counts everywhere | `applyActionToQuantity` through the base action; options are not in `SHARE_MOVING_ACTIONS` |
| Cash rows | `computeInvestmentCashImpact` through the base action; `MISC_EXPENSE` pays out; options move none |
| Cost basis, realized gains, capital gains by period | `replayPositionBasis`, sections 2.1 and 2.2; a short is opened by a row in `SHORT_OPENING_ACTIONS` (`SHORT_SELL`, or `SELL_TO_OPEN` writing an option, `docs/specs/stock-options.md`), in all four folds |
| Stored holdings and the as-of position | `computeHoldingsMap` and `getHoldingAt` add a purchase's cost on a short only for the units beyond it (`costBeyondShort`), as the replay does; `opensShortPosition` reads `SHORT_OPENING_ACTIONS` |
| Investment report | its own fold holds a short sale's credit (`SHORT_SELL` or `SELL_TO_OPEN`) and realizes it on the cover (section 2.1); a short moved between accounts reads as unknown there, the report folding one account at a time |
| Income surfaces | `CASH_INCOME_ACTIONS` and `incomeKind` include the medium-term pair and `MISC_INCOME` |
| Category reports | `investmentCategoryPostingsSql`: income actions post `+gross`; `MISC_EXPENSE`'s charge lines post `-amount`, as every charge line does |
| Net invested, per-position returns | `MISC_EXPENSE` counts with the purchases (`computeInvestmentFlows`), a cost of holding and no withdrawal, and comes off a position's return (`incomeBetween`) |
| Split transactions | the refinements of a split-allowed base, plus `MISC_INCOME`; a short sale and its cover name their security; `MISC_EXPENSE` and the option events are not offered in a split |
| Oversell check | section 2, invariant 2; `SELL_TO_OPEN` may go below zero as `SHORT_SELL` does (`mayGoShort` reads `SHORT_OPENING_ACTIONS`) |
| Money (`.mny`) import | Money 99 and Money 2000 / 2001 codes map one to one (`mny-money99.ts`, `mny-money2000.ts`); Money Plus's short, short-transfer, traded-option and employee option codes are in `docs/specs/stock-options.md` section 2.1 |
| QIF import | `ShtSell`, `CvrShrt`, `CGMid`, `ReinvMd`, `Grant`, `Vest`, `Exercise`, `Expire` map to them; `MiscInc` / `MiscExp` naming a security are `MISC_INCOME` / `MISC_EXPENSE`, and without one stay plain cash rows; an option event the file gave an amount is still recorded with none, and the import result counts it (`optionEventsWithAmount`) so the person checks the cash |
| Transaction form, AI assistant, MCP | each action offered with the fields in section 1 |
| Scheduled transactions | the five refinements; an other expense and the option events are refused (`UNSCHEDULABLE_ACTIONS`), and a Money bill template naming one is skipped as an unusable bill |

## 6. Tests

`investment-replay.util.spec.ts` (classification tables and the same-instant
order), `position-basis-replay.spec.ts` (sections 2.1 and 2.2, the four rows
on one instant), `investment-amount.util.spec.ts` and
`cash-impact.util.spec.ts` (an other expense is its charges),
`holdings.service.spec.ts` (oversell check), the Money and QIF import specs,
`mny-import.integration.spec.ts` (the German fixture end to end), and the
frontend form and helper tests.

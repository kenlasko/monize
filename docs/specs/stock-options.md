# Stock options

Status: approved by the maintainer on 2026-12-20, with every section 14
choice as written, and built on branch `feat/stock-options` in one pull
request. The plan is retired and this document is kept as the specification
the code is held to. Still to do, in the release after this one ships and as
its own pull request: the contract migration adding
`chk_securities_option_fields_type` and `chk_securities_grant_fields_type`,
marked `-- contract-after:` this feature's release, with
`database/schema.sql`.
Issue #3166. Written per `docs/financial-calculation-contract.md` section 9.

Monize records two kinds of option, the way Microsoft Money does: options
traded on an exchange (calls and puts bought or written in a brokerage
account) and employee stock options (grants from an employer that vest over
time). Both live in an ordinary investment account. No new account type.

## 1. Goal

1. A person can buy, sell, write, close, exercise, be assigned and let expire
   a traded call or put, and every figure (holdings, cost basis, realized
   gains, net worth, cash) is right afterwards.
2. A person can record an employee option grant with its vesting schedule,
   see how many options are vested, unvested, exercised and expired, and what
   the vested and unvested options are worth on paper (intrinsic value), and
   exercise them in the three ways an employer plan offers.
3. A Microsoft Money file imports every option activity it holds, so the
   reporter of #3166 (82 skipped rows) and the maintainer's own file (78
   skipped employee option rows) import without a skipped row.

## 2. What exists, and what this composes

| Piece | Today | Source |
| --- | --- | --- |
| `OPTION` security type | a label; nothing reads it | `backend/src/securities/security-enums.ts` |
| `OPTION_GRANT` / `OPTION_VEST` / `OPTION_EXERCISE` / `OPTION_EXPIRE` | record-only: no cash, no shares, total 0 | `docs/specs/money-investment-activities.md` section 1 |
| Short positions | `SHORT_SELL` opens a negative position whose proceeds are a credit; `BUY_TO_COVER` realizes credit relieved minus cover cost | the same spec, section 2.1; `backend/src/securities/position-basis-replay.ts` |
| Refinements | an action that folds exactly as its base (`baseInvestmentAction`) | `backend/src/securities/investment-replay.util.ts` |
| Future-dated investment rows | skipped by holdings until their date; an hourly cron applies the matured ones | `backend/src/securities/holdings.service.ts` |
| Money Plus `act` 17, 18, 20 | unmapped, skipped as unknown (mapped since, section 2.1) | `backend/src/import/mny/model/mny-actions.ts` |
| Money Plus `act` 36 to 42 | unmapped, skipped as unknown (mapped since, section 2.1) | the same file |
| Money 2000 `act` 19 to 22 | mapped to the four record-only actions | `backend/src/import/mny/model/mny-money2000.ts` |

A written option is a short position. Everything #2975 built for shorts (the
credit, the cover, the oversell check, a short moved between accounts) is
what Sell to Open and Buy to Close need, so they are refinements of
`SHORT_SELL` and `BUY_TO_COVER`.

### 2.1 Money Plus, as measured (phase 5)

Measured on the maintainer's options sample (issue #3166, the fixture
`backend/src/import/mny/__fixtures__/sample-moneyplus-options.mny`) and
imported as follows (`backend/src/import/mny/model/mny-actions.ts`):

| Money Plus `act` | Money's label | Monize action |
| --- | --- | --- |
| 17 / 18 / 20 | Grant / Vest / Expire (employee option) | `OPTION_GRANT` / `OPTION_VEST` / `OPTION_EXPIRE` |
| 19 | Exercise & Sell (employee option) | the same-day-sale group of section 8 |
| 21 / 22 | Short Sell / Cover Short | `SHORT_SELL` / `BUY_TO_COVER` |
| 34 / 35 | Transfer In / Out Short | paired like 32 / 33 into `TRANSFER_IN` / `TRANSFER_OUT` |
| 36 / 37 | Buy to Open / Sell to Close | `BUY_TO_OPEN` / `SELL_TO_CLOSE` |
| 38 / 39 | Sell to Open / Buy to Close | `SELL_TO_OPEN` / `BUY_TO_CLOSE` |
| 41 / 42 | Expire (a held option / a written one) | `EXPIRATION` |
| 40 | never written by the sample | unknown, skipped and named |

- **Units.** A traded option's quantity is shares, as decision 1 stores it:
  2 contracts are `qty` 200 and `dPrice` the per-share premium.
- **Terms.** A traded option is `SEC.sct` 6 with `hsecLink` its underlying,
  `dPriceStrike` the strike, `fCall` set on a call and absent on a put, and
  `dtExpire` the expiry; it imports as `OPTION` with contract size 100. The
  columns exist in Money Plus only (absent from the Money 99, 2000, 2001 and
  2002 fixtures), and `sct` 6 is read as an option only in a file numbered
  the Money Plus way. `SEC.iBaseUnit` is -1 on every security of the sample
  and of the maintainer's own file, so what it means cannot be told; it is
  not read.
- **Exercise and assignment** have no code. Money writes an ordinary close
  (37 for a held option, 39 for a written one) at the option's per-share
  basis and, on the same date in the same account, a purchase or sale
  (`act` 1 / 2) of the same units of the underlying at the strike plus or
  minus that price, neither linked to cash (no `TRN_XFER`, no `LOT`). The
  import recognises the pair by that shape, never by its localized memo,
  and rebuilds it as `EXERCISE` / `ASSIGNMENT` with the linked stock leg at
  the strike and the `basis_adjustment` of section 6.3; both rows' fees go
  to the stock leg, and neither moves cash. Money carries the premium into
  the stock's price and adds a written put's premium to the cost where
  section 7.2 subtracts it, so each rebuilt pair raises one
  `optionExerciseRebuilt` warning naming the option, the date and both
  figures (the sample's put: Money 5,199.40, Monize 4,800.65). A pair that
  does not match to Money's rounding (0.001 a share) stays the two rows Money
  wrote.
- **Exercise & Sell (`act` 19)** sits on the grant: `qty` the options
  exercised, `dPrice` the sale price, and its cash, `qty x (dPrice - strike)`
  less any commission, paired through `TRN_XFER` with the grant account's
  cash. Money records no trade of the underlying. It imports as section 8's
  same-day sale: the `OPTION_EXERCISE` row, a `BUY` at the strike whose
  `basis_adjustment` is the NSO spread, and a `SELL` at `dPrice` carrying the
  commission, whose total is Money's cash plus the purchase's, so the two
  cash legs net to exactly what Money moved. A grant with no strike or
  underlying in the file, or an underlying in another currency, leaves the
  row the record-only `OPTION_EXERCISE`; the `TRN_XFER` partner of such a row
  still imports, as an ordinary deposit or withdrawal in its own account, so
  the cash Money moved is kept even though the exercise records none of it.
- **No cash link, no cash.** Money moves an investment row's cash only
  through a `TRN_XFER` pair with a cash row; a row with none moves nothing
  (the sample's Test Brokerage A (Cash) 19,798.05 counts none of them). The
  import writes no cash leg for such a row, on every action.
- Money 2000 and Money 99 have no traded-option codes; their short codes
  were already mapped (`backend/src/import/mny/model/mny-money2000.ts`), and
  Money 2000's employee exercise (21) moves no cash and stays record-only.

## 3. Product decisions (the maintainer, 2026-12-20)

1. **Share units.** A traded option position is stored in units of the
   underlying, not in contracts: 2 contracts of 100 are quantity 200, and the
   price is the per-share premium the market quotes. Every valuation path
   (`quantity x price`) stays as it is. The security carries a contract size
   (default 100), used only to show and enter contracts.
2. **Exercise and assignment write the stock trade.** One entry closes the
   option and writes the linked purchase or sale of the underlying at the
   strike, with the option's premium carried into the stock's cost basis or
   sale proceeds. The option itself realizes nothing.
3. **Employee options are tracked, not valued into net worth.** Grants and
   vests build a count per grant; the summary shows vested, unvested,
   exercised, expired and outstanding options with their intrinsic value. No
   employee option is in net worth, the portfolio value or any total.
4. **A separate security type**, `EMPLOYEE_OPTION`, beside `OPTION`. Both
   carry the underlying security, call or put, strike and expiry; a grant
   also carries its grant date and tax kind.
5. **Exercise basis by grant.** A grant is `NSO` (non-qualified; also every
   Canadian employee option) or `ISO`. Shares from an NSO exercise take the
   market price on the exercise day as basis, and the difference from the
   strike is shown as a taxable employment benefit. Shares from an ISO
   exercise take the strike.
6. **Three ways to exercise an employee option**: exercise and hold, same-day
   sale (cashless), and sell to cover.
7. **An expired traded option is flagged, never closed automatically.**
   Holdings mark a position past its expiry date "Expired, still open" and
   offer a one-click Expire. Nothing writes a row without the person.

## 4. Definitions

- **Units.** Shares of the underlying an option position stands for:
  contracts x contract size. `quantity` on every option row is in units.
- **Premium.** The per-unit price of an option. A long position's premium
  paid is its cost basis; a written position's premium received is its
  credit (the short-sale credit of section 2.1 of the activities spec).
- **Outstanding** (employee option). Granted minus exercised minus expired.
  **Vested outstanding** is vested minus exercised minus expired, never below
  zero. **Unvested** is outstanding minus vested outstanding.
- **Intrinsic value.** For a call, `max(0, underlying price - strike) x
  units`; for a put, `max(0, strike - underlying price) x units`.
- **Spread** (employee option exercise). `(market price - strike) x units`
  on the exercise day. The taxable employment benefit of an NSO exercise.

## 5. Invariants (spec-local IDs)

| ID | Rule | Mechanism |
| --- | --- | --- |
| SO-1 | An option trade moves cash, shares and basis exactly as its base action | `baseInvestmentAction` and a `SHORT_OPENING_ACTIONS` set read by every fold in place of `=== SHORT_SELL` |
| SO-2 | Expiry closes the whole position at zero: a long realizes minus its basis, a written one realizes its credit | the `EXPIRATION` branch of the four folds |
| SO-3 | Exercise and assignment realize nothing on the option; the premium moves to the stock leg | `basis_adjustment` on the linked stock row marked `exercise_leg`, read by `acquisitionCost` and the proceeds side of every fold |
| SO-4 | An employee option moves no cash, no shares and no value into any total | `EMPLOYEE_OPTION` securities are not in `SHARE_MOVING_ACTIONS`' reach (the four `OPTION_*` actions stay out of it) and are excluded from valuation by type |
| SO-5 | Nothing closes or expires a position without a person | no cron writes an option row; the expired flag is read-only |
| SO-6 | A stock leg's `basis_adjustment` always equals what its option leg relieved | recomputed in the same transaction as any write to the option security's rows dated on or before the exercise |

SO-1 to SO-3 and SO-6 become catalog entries in `docs/system-invariants.md`
(INV-OPTION-001 onward) in the phase that enforces each.

## 6. Data contract

### 6.1 `securities` (new nullable columns)

| Column | Type | Meaning |
| --- | --- | --- |
| `underlying_security_id` | uuid, FK `securities(id)` same user | the stock the option is on |
| `option_right` | varchar(4), `CALL` or `PUT` | |
| `strike_price` | NUMERIC(24,10) | per unit, in the security's currency |
| `expiration_date` | date | last day the option can be exercised |
| `contract_size` | integer > 0 | units per contract; `OPTION` defaults to 100, `EMPLOYEE_OPTION` to 1 |
| `grant_date` | date | employee options only |
| `option_tax_kind` | varchar(3), `NSO` or `ISO` | employee options only; default `NSO` |

Every column is null unless `security_type` is `OPTION` or
`EMPLOYEE_OPTION`, and `grant_date` / `option_tax_kind` null unless it is
`EMPLOYEE_OPTION`. The service holds that rule (and clears the columns when
the type changes away) in the release that adds them; the CHECKs that hold it
in the database follow in a later release, because the previous release can
still change the type of a row that holds terms during the rollout. Value
CHECKs (right, tax kind, strike, contract size, not its own underlying) and
a same-owner foreign key ship now. `EMPLOYEE_OPTION` joins `SECURITY_TYPES` and
the frontend's list. An option security with an OCC symbol
(`AVGO271217C00300000`) has its underlying symbol, expiry, right and strike
prefilled from the symbol on the security form; a stored value is never
overwritten by a parse.

### 6.2 `investment_action` (new enum values)

| Action | Money activity | Kind |
| --- | --- | --- |
| `BUY_TO_OPEN` | Buy to Open | refinement of `BUY` |
| `SELL_TO_CLOSE` | Sell to Close | refinement of `SELL` |
| `SELL_TO_OPEN` | Sell to Open | refinement of `SHORT_SELL` (so of `SELL`), and in `SHORT_OPENING_ACTIONS` |
| `BUY_TO_CLOSE` | Buy to Close | refinement of `BUY_TO_COVER` (so of `BUY`) |
| `EXERCISE` | Exercise (a long option) | base action; closes units of a long position, writes a linked stock leg |
| `ASSIGNMENT` | Exercise (a written option) | base action; closes units of a written position, writes a linked stock leg |
| `EXPIRATION` | Expire | base action; closes the whole position at zero |

The four employee actions keep their names; their labels become "Grant",
"Vest", "Exercise (employee option)" and "Expire (employee option)".
`EXERCISE`, `ASSIGNMENT` and `EXPIRATION` are refused on a security that is
not `OPTION`; the four `OPTION_*` actions on one that is not
`EMPLOYEE_OPTION` (existing rows are migrated, section 6.5).

### 6.3 `investment_transactions.basis_adjustment`

NUMERIC(24,8), nullable, in the row's currency. Set only on a stock leg
(`exercise_leg`, below) linked (`linked_transaction_id`) to an `EXERCISE`,
`ASSIGNMENT` or `OPTION_EXERCISE` row, and read only on a row so marked. (An
`ADJUST_COST_BASIS` row stores its own amount in the same column, which its
action marks: `docs/specs/adjust-cost-basis.md`.) On an acquiring leg it is added to the acquisition
cost; on a disposing leg it is added to the proceeds. It moves no cash: the
leg's `total_amount` is still the cash at the strike.

| Option leg | Stock leg | `basis_adjustment` |
| --- | --- | --- |
| `EXERCISE` of a long call | `BUY` at strike | + basis relieved from the call |
| `EXERCISE` of a long put | `SELL` at strike | - basis relieved from the put |
| `ASSIGNMENT` of a written call | `SELL` at strike | + credit relieved from the call |
| `ASSIGNMENT` of a written put | `BUY` at strike | - credit relieved from the put |
| `OPTION_EXERCISE` of an NSO grant | `BUY` at strike | + spread |
| `OPTION_EXERCISE` of an ISO grant | `BUY` at strike | none |

A stock leg's action is the plain `BUY` or `SELL`; what marks it is the
column `investment_transactions.exercise_leg` (BOOLEAN NOT NULL DEFAULT
false), set by every writer of a leg beside its link, never the link alone.
The KMyMoney and Money imports also link a `BUY` or `SELL` to its accrued
interest `INTEREST` companion; such a row is no stock leg, its NULL
`basis_adjustment` means no adjustment and its cost stays known. The column
is also set on the `MISC_EXPENSE` an employee sell to cover withholds
(section 8), which is no stock leg for the basis (it is neither a `BUY` nor
a `SELL`) but is part of the exercise. A delete that breaks a leg's link
clears the column with it; migration
`20261221063754_investment_exercise_leg.sql` backfilled it from each linked
partner's action. The two legs are written, edited and deleted together, as
a security transfer's are.

As built (phase 3, INV-OPTION-004), for `EXERCISE` and `ASSIGNMENT`:

- **Derived, not entered.** `syncExerciseBasisAdjustments`
  (`backend/src/securities/option-exercise-basis.ts`) replays the option
  position's non-VOID rows in `INVESTMENT_REPLAY_ORDER` through
  `replayPositionBasis`, in the option's own currency, and writes each stock
  leg's adjustment (rounded to 8 places) only when it differs. The three
  holdings rebuilds call it first, so every write that rebuilds an option
  position (form, bulk, assistant, MCP, import, delete, status change, undo)
  re-derives it in its own transaction, and the changed stock positions join
  the rebuild (SO-6). The sync picks the exercises by the option's security,
  in every account, whatever account the rebuilt position is in: the replay
  reads the option across accounts (a position moved between accounts
  carries its basis or credit), so a trade in one account changes what an
  exercise in another relieved. Each write's opening holdings lock names the
  stock legs' accounts the same way (`exerciseLegAccountIds`). Because the
  replay reads the option's own type, right and currency, and the stock legs
  carry its underlying and strike, a change to any of those five on an
  option with an exercise or assignment (VOID included) is refused (400) by
  the security update and its AI / MCP preview, before it writes; so is a
  change of the currency of a stock that holds a stock leg, which would
  leave the adjustment unknown (`assertExerciseStockCurrencyUnchanged`).
- **NULL means unknown, 0 means nothing.** NULL is stored when the relieved
  basis or credit is unknown (an unpriced opening, a position the row closes
  more of than it held) or the stock is priced in another currency than the
  option. A stock leg whose adjustment is NULL has an unknown cost (an
  acquiring leg) or unknown proceeds (a disposing leg) in every fold: the
  replay's gap is `exercise_basis_unknown`, the as-of and report folds mark
  the basis or the realized gain unknown. The stored holdings figure keeps an
  unknown cost out, as it does an unpriced purchase's. An option leg that
  relieved nothing it knows of (a fully known zero basis) hands over 0.
- **One reading.** `acquisitionCost`, `exerciseBasisAdjustment` and
  `exerciseProceedsAdjustment` (`backend/src/securities/investment-replay.util.ts`)
  read it; a stock leg is a `BUY` or `SELL` stored with `exercise_leg` and
  still linked (`isExerciseStockLeg`). `notExerciseStockLegSql` reads the
  same column in SQL, and the client's `isOptionStockLegRow` the same field
  (`exerciseLeg`) of the API row.
  The period capital-gains flows count only the cash (the adjustment is not
  money that crossed the account).

### 6.4 Employee option summary

`GET /securities/employee-options?asOf=` returns, per `EMPLOYEE_OPTION`
security the person holds rows for: grant date, strike, expiry, tax kind,
underlying (id, symbol, name), granted, vested, exercised, expired,
outstanding, vested outstanding, unvested, underlying price and its date,
intrinsic value of the vested outstanding and of the unvested, and
`valuationComplete`. Rows dated after `asOf` (default today in the person's
zone) are not counted, so Money's future-dated vests show as unvested until
their day. After `expiration_date` the outstanding options read as expired
whether or not an Expire row was written.

As built (phase 4): `EmployeeOptionsService.getSummary`
(`backend/src/securities/employee-options.service.ts`) reads every
`OPTION_*` row on an `EMPLOYEE_OPTION` security, one entry per security and
account, and folds each with `foldEmployeeOption`
(`backend/src/securities/employee-option-summary.util.ts`):

- VOID rows and rows after `asOf` are not counted; the first `OPTION_VEST`
  after `asOf` and on or before the expiry is `nextVest`, `null` past expiry.
- Past `expiration_date`, `expired` is the larger of the `OPTION_EXPIRE`
  rows and granted minus exercised, so a grant with or without an Expire row
  reads the same. Vested outstanding is vested minus exercised minus
  expired, never below zero and never above outstanding.
- The price is the underlying's newest stored close above zero on or before
  `asOf` and no more than `BOUNDARY_LAG_DAYS` (14) older; an older close is
  no price for the day (`docs/time-series-contract.md`), so the grant reads
  `NO_PRICE`. Nothing is fetched on the read. A grant whose currency is not
  its company stock's reads `CURRENCY_MISMATCH`: the close is in the stock's
  currency and the strike in the grant's, so the price and both intrinsic
  values are `null` rather than a difference in neither currency (the
  exercise refuses the same grant, `employeeExerciseCurrencyMismatch`). The
  summary's `underlying` carries the stock's `currencyCode` so a reader can
  name both currencies. `missingReason` is the first of `NO_UNDERLYING`,
  `CURRENCY_MISMATCH`, `NO_STRIKE`, `NO_PRICE` that applies, and
  `valuationComplete` is false whenever one does. An intrinsic value over
  zero units is 0, a known nothing; otherwise it is `null` when anything is
  missing, never a partial figure.
- Entries are ordered by grant date, symbol and account name. There is no
  cross-grant total (SO-4).

### 6.5 Rows already stored

A data migration sets `security_type = 'EMPLOYEE_OPTION'` on every security
that carries an `OPTION_*` row and is typed `OPTION` or untyped (Money 2000
imported its "Mitarbeiteraktienoption" as `OPTION`). Old `OPTION_EXERCISE`
rows have no stock leg; they lower outstanding and write nothing else, as
before.

## 7. Traded options: how each surface reads them

| Surface | Mechanism |
| --- | --- |
| Share counts | `applyActionToQuantity` through the base; `EXERCISE` subtracts, `ASSIGNMENT` adds, `EXPIRATION` sets the position to zero |
| Cash | `computeInvestmentCashImpact`: the four trades as their base; `EXERCISE` / `ASSIGNMENT` / `EXPIRATION` move none on the option (the stock leg pays) |
| Basis and realized gains | the four folds named in the activities spec section 5 (replay, holdings rebuild, as-of position, investment report), each through `SHORT_OPENING_ACTIONS` and an `EXPIRATION` / `EXERCISE` / `ASSIGNMENT` branch |
| Holdings and portfolio | quantity shown as contracts (`quantity / contract_size`); a written position is a negative value, in net worth as a short already is; "Expired, still open" past `expiration_date` with Expire, Exercise and Assignment offered |
| Prices | the existing providers, by OCC symbol; none after expiry, so an open expired position reads as missing a price, naming the option and the action that closes it |
| Oversell check | `SELL_TO_OPEN` may take a position below zero as `SHORT_SELL` does; `EXERCISE` may not take a long below zero; `ASSIGNMENT` may not take a written position above zero |
| Transaction form, AI assistant, MCP | each action with a Contracts field that writes units; `EXERCISE` / `ASSIGNMENT` ask for the account the stock settles in (default: this one) |
| Split transactions | the four trades as their base; `EXERCISE`, `ASSIGNMENT`, `EXPIRATION` are not offered |
| Scheduled transactions | the four trades as their base; the other three are refused (`UNSCHEDULABLE_ACTIONS`) |

### 7.1 `EXPIRATION`, as built

The write rules live in `resolveExpirationWrite`
(`backend/src/securities/option-expiration-write.ts`), which `create`,
`update` and the preview call inside the write's own transaction before
anything is stored. The AI assistant, MCP and bulk entry reach it through the
same service methods.

- **Security.** Only a security typed `OPTION`. Any other type, a missing
  security or one the person does not own is refused.
- **Quantity.** The server sets it: the absolute position in the account and
  security just before the row in replay order (`INVESTMENT_REPLAY_ORDER`),
  ignoring VOID rows. A new row counts every row dated on or before its date.
  An edited row keeps its `created_at` place among the rows of the date it now
  carries, so an edit that moves the date re-derives the quantity.
- **Refusals.** A flat position is refused, naming the security and the date.
  A stated quantity that differs from the derived one is refused, naming the
  derived quantity in the person's number format. A form that resends the
  stored quantity is not stating one.
- **Amounts.** No price, commission, charge lines or funding account. A
  non-zero value is refused, not ignored. The row stores `price` null,
  `commission` 0 and `total_amount` 0, and writes no cash transaction.
- **Folds.** `applyActionToQuantity` moves the position to zero from either
  side. The basis effect is one helper pair, `expirePosition` /
  `expiryRealizedGain` (`backend/src/securities/option-expiry.util.ts`), which
  the replay, the holdings rebuild, the as-of position, the investment report
  and the capital-gains periods all call. A long realizes minus its remaining
  basis. A written position realizes its remaining credit. An unknown basis,
  or a position below zero only because history oversold it, leaves the gain
  unknown (`null`), never zero.
- **Oversell check.** `validateNoNegativeHoldingsHistory` refuses any edit
  after which a stored `EXPIRATION` no longer equals the absolute position
  before it. Back-dating, editing or deleting an earlier trade of an expired
  option therefore needs the expiry deleted or re-entered first. The message
  names the security and the expiry's date.
- **Splits and schedules.** Refused in a split (`EMBEDDED_INVESTMENT_SPLIT_ACTIONS`
  leaves it out) and on a schedule (`UNSCHEDULABLE_ACTIONS`).
- **Type.** A security with an `EXPIRATION` row, VOID included, cannot be
  retyped away from `OPTION` (`assertRetypeKeepsExpirations`, in the
  security update and its AI / MCP preview); delete the expiry first.
- **Flows.** It is no invested-capital flow (`investedFlowKind` is `none`) and
  no income: the value that disappears is a loss inside the period's result,
  not a withdrawal.

### 7.2 `EXERCISE` and `ASSIGNMENT`, as built

The write rules live in `resolveExerciseWrite` and `assertExercisePairEdit`
(`backend/src/securities/option-exercise-write.ts`); `create` routes either
action to `createExercise`, `update` routes an edit of either leg to
`updateExercise`, and both previews go through the same resolution. The AI
assistant, MCP and bulk entry reach them through the same service methods.

- **Request.** `{ action, accountId, securityId, transactionDate, quantity,
  commission?, charges?, fundingAccountId?, exchangeRate?, description?,
  status?, settlementAccountId? }`. `quantity` is units (contracts times the
  contract size). `settlementAccountId` is the investment account the stock
  trade lands in, the option's account when absent; any other action that
  names one is refused. The assistant and MCP take it by name,
  `settlementAccountName`. `price` may be omitted or the strike; another is
  refused. A stated `totalAmount` must be the stock trade's (units times
  strike, plus or minus the fees); another is refused. Accrued interest, an
  income category and a bond series are refused.
- **Refusals, all before the first write.** A security that is not `OPTION`;
  an option missing its underlying, call or put, or a positive strike; an
  underlying that is itself an option; a settlement or option account that is
  not one of the person's investment accounts holding securities; no units;
  an `EXERCISE` with no long open, an `ASSIGNMENT` with no written position
  open, or more units than that position as of the date in that account. The
  resolution is read again inside the transaction, under the holdings lock of
  both accounts, and a change since the request was planned is refused (409).
- **Two rows.** The stock leg is written by the ordinary `BUY` / `SELL` path
  (cash row, charge lines, rate, holdings, oversell check) on the underlying
  in the settlement account at the strike. The option leg is written in the
  same transaction: its action, the units, the strike as `price`,
  `commission` 0, `total_amount` 0, rate 1, no cash row, no funding account,
  linked both ways, the stock leg marked `exercise_leg` in the same update
  as its link. Both positions are then rebuilt, the option's exercises
  handing their stock legs what they relieved first (section 6.3), and the
  option position is held to the oversell check. The response is the option
  leg.
- **Edits.** Either leg rewrites both: the units, the date, the accounts
  (`accountId` of the edited leg, and `settlementAccountId` for the stock leg
  when editing the option leg), the description and status move on both;
  commission, charges, funding account and rate are the stock leg's. The
  action, the security and the price of either leg are refused if changed. An
  option leg whose stock leg is gone is refused (409); delete and re-record
  it. An edit of a pair has no single-row undo. The assistant's edit card of
  a pair is built from, and commits through, the option leg.
- **Deletes and status.** Deleting either leg deletes both and the stock
  leg's cash row; the undo restores both legs, the cash row and the charge
  lines. A VOID crossing on either leg crosses both.
- **Folds.** `applyActionToQuantity`: `EXERCISE` subtracts, `ASSIGNMENT`
  adds. The basis effect is `exercisePosition`
  (`backend/src/securities/option-exercise.util.ts`) in the replay, the
  holdings rebuild, the as-of position and the investment report: an
  `EXERCISE` relieves the long's basis in proportion, an `ASSIGNMENT` the
  written position's credit, and neither realizes. No cash, no
  invested-capital flow, no income on the option leg.
- **Oversell check.** `validateNoNegativeHoldingsHistory`: an `EXERCISE`
  never takes a long below zero and an `ASSIGNMENT` never takes a written
  position above zero (`assignmentCrossesZero`, naming the security and the
  date). A written call assigned with no stock held is refused by the stock
  leg's own check (no stock short is opened).
- **Prices.** The stock leg trades at a contract term, not the market's
  price: `notExerciseStockLegSql` (the `exercise_leg` column) keeps it out
  of every transaction-derived price read.
- **Splits and schedules.** Refused in a split and on a schedule
  (`UNSCHEDULABLE_ACTIONS`).

## 8. Employee options: the three exercises

Each writes one `OPTION_EXERCISE` row on the grant (quantity, strike as
price, total 0) and stock legs in the chosen investment account, in one
transaction. The market price is asked for and prefilled from the
underlying's stored close on the day.

| Exercise | Stock legs | Cash |
| --- | --- | --- |
| Exercise and hold | `BUY` units at strike, `basis_adjustment` = spread (NSO) | out: strike x units + fees |
| Same-day sale | the `BUY` above, then `SELL` units at the sale price | out: strike x units; in: sale proceeds less fees |
| Sell to cover | the `BUY` above, `SELL` of the units that cover strike, fees and withholding, and a `MISC_EXPENSE` for the withholding under the person's chosen Expense category | as the two rows and the expense |

The withholding is an expense, not a selling cost: it does not lower the
sale's proceeds or its gain. An exercise of more than the vested outstanding
is refused before any write.

As built (phase 4): `POST /securities/employee-options/grants` and
`POST /securities/employee-options/:securityId/exercise`
(`EmployeeOptionsService.createGrant` and `exercise`, with the rules in
`backend/src/securities/employee-option-write.ts`).

- **Grant.** One transaction writes the `EMPLOYEE_OPTION` security (the
  underlying's currency, contract size 1, no price updates of its own, the
  symbol given or the underlying's followed by " ESO", numbered when taken),
  the `OPTION_GRANT` row (the strike as its price, total 0) and one
  `OPTION_VEST` row per tranche of `buildVestingSchedule`
  (`backend/src/securities/employee-option-schedule.util.ts`), future-dated
  ones included. No cash row, no holding and no history entry. An expiry on
  or before the grant date, a schedule that never reaches 100% or runs past
  480 tranches, a tranche after the expiry, an account that cannot hold
  securities, an underlying that is an option or deactivated, and a symbol
  already in use are refused before the first write.
- **Exercise.** `resolveEmployeeExercise` reads, inside the transaction and
  under the holdings lock of both accounts, everything it refuses: a security
  that is not an `EMPLOYEE_OPTION`; no underlying or no positive strike; a
  date after the expiry; an account that cannot hold securities; a grant in
  another currency than its company stock; more than the vested outstanding
  in that account on the date (the summary's fold), or, by any later
  exercise's date, more beyond the vests than the grant already exercised
  (`firstDeepenedOverExercise`, so a back-dated exercise cannot spend
  options a later one already spent); shares sold or a withholding on any form but sell to cover; a sale price on
  a hold; a withholding with no category, or a category with no withholding;
  shares sold above the units bought or below one. The category is then held
  to the Expense rule of every charge line (`fitInvestmentCategories`) and
  both securities to the active rule (#2323).
- **Rows.** The `BUY`, `SELL` and `MISC_EXPENSE` legs are written by the
  ordinary `InvestmentTransactionsService.create` (cash row, charge lines,
  rate, oversell check) joining this transaction. The `OPTION_EXERCISE` row
  is written beside them: the units, the strike as price, total 0, no cash,
  linked to the `BUY`. Every leg links to it and is stored with
  `exercise_leg`; the `BUY` stores the spread
  (NSO, rounded to 8 places) or 0 (ISO) as `basis_adjustment`, a `SELL`
  stores 0. The fee is on the `BUY` for a hold and on the `SELL` otherwise.
  The withholding is a `MISC_EXPENSE` whose one `TAX` line carries the
  amount under the chosen Expense category, on the underlying, so it moves
  neither the sale's proceeds nor its gain. The rows are stamped one
  millisecond apart (`BUY`, `SELL`, `MISC_EXPENSE`) so the replay reads the
  purchase before the sale it funds. The positions are rebuilt and the
  oversell check runs before the commit.
- **After the commit.** The accounts are recalculated, a `SELL`'s price
  becomes a transaction-derived close (the `BUY` at the strike does not:
  `notExerciseStockLegSql` excludes a `BUY` stored with `exercise_leg`, and
  keeps a `SELL` linked to an `OPTION_EXERCISE`),
  and one history entry is recorded on the `OPTION_EXERCISE` row whose undo
  removes every row and whose redo restores them with their cash rows and
  lines (`linkedGroupLegs`).
- **The group elsewhere.** `findEmployeeExerciseGroup` reads it from any of
  its rows. Deleting any row deletes the group, each row with its cash row,
  on every entry point (the form, bulk, the AI assistant and MCP all go
  through `remove`); its undo restores the group. A generic edit of any row
  is refused ("Delete this exercise and record it again from Employee
  options"), as is a VOID crossing of one row. `syncExerciseBasisAdjustments`
  touches only `EXERCISE` and `ASSIGNMENT` legs, so an employee `BUY` keeps
  its spread, and the grant's type, currency, company stock, strike and tax
  kind cannot change while a group stands (`assertExercisedTermsUnchanged`),
  since nothing would re-derive that spread. An `OPTION_EXERCISE` with no
  legs (imported, or written by the generic create) is no group and stays
  editable.
- **Never more exercised than vested.** A generic create, edit or delete of
  a grant, vest or exercise row is refused when it makes the grant, in that
  account, exercise more options beyond its vests than it did before the
  write, on some exercise day; so is a status change that crosses VOID
  (voiding a vest an exercise stands on, restoring a record-only exercise),
  the employee exercise above, and the undo or redo of an investment entry
  (whose history can have changed since: a status change, a grant and an
  import record no entry). One guard judges every path
  (`beginGrantExerciseGuard`, `firstDeepenedOverExercise` in
  `backend/src/securities/employee-option-over-exercise.ts`): it reads the
  grant's rows before the write and again after it, inside the write's
  transaction, which the refusal rolls back. A grant already over-exercised
  (an import recorded the history as the file had it) can still have a row's
  description edited, a row voided or a partial vest added; a further
  exercise, a vest removed from under one, or an exercise moved earlier is
  refused. The QIF and Money imports record the history as the file has it
  and refuse no over-exercise. An undo or redo also holds each row it
  restores to `assertOptionEventSecurity` (an import may have typed the
  security since). Expiry rows are not counted: whether one forfeited
  vested or unvested options is not recorded. A generic create of an
  `OPTION_EXERCISE`, or an edit that changes its date, action or security,
  is refused when dated after the grant's expiry, as the exercise above is.
- **The four actions elsewhere.** `assertOptionEventSecurity` refuses an
  `OPTION_*` row on any security but an `EMPLOYEE_OPTION` of the caller's,
  and any other row on one, in `create` and `update` (form, bulk, AI, MCP);
  a split and a schedule refuse the four actions outright, and a split
  refuses any other line on an `EMPLOYEE_OPTION` (`createEmbeddedForSplit`).
  A file importer types the security it writes one on as `EMPLOYEE_OPTION`
  when it is untyped or `OPTION` and has no row but the four events, VOID
  included (`typeImportedOptionEventSecurity`, the rule of the migration of
  section 6.5), and refuses the row on a security of any other type or with
  any other row; the QIF importer holds every other row to
  `assertOptionEventSecurity`, so a Buy after a grant on one security is
  refused rather than written on the grant. The Money
  import applies the same rule without failing the file: it types a
  security EMPLOYEE_OPTION from its events only when no row moves its
  shares and Money's measured type is none or an option (a Money 2000
  `sct` 7 that moves shares stays untyped); a grant matched by symbol to a
  security the person already has goes through
  `typeImportedOptionEventSecurity`, gets only the terms that are NULL on
  the stored row (an underlying only when `assertUnderlyingSecurity`
  accepts it), and on any other type its rows, and an event on a security
  the mapper did not type so, are skipped and named in an
  `optionSecurityTypeConflict` warning (`writeSecurities`,
  `mapSecurities`). A traded option matched the same way takes an untyped
  security as `OPTION` and is skipped on any type but `OPTION`. A row on
  another security linked to a skipped one is no leg of a standing group:
  a rebuilt exercise's stock leg is written as Money wrote it, unlinked
  (`asMoneyWrote`), and an employee exercise's `BUY` and `SELL` are skipped
  and named with it (`withoutRefusedOptionRows`). The cash Money moved for a
  skipped row is kept: a trade that would have written its own cash row
  (Money's row in the sleeve was dropped for it) has that row written alone
  as an ordinary deposit or withdrawal, the skipped `BUY` and `SELL` of an
  Exercise & Sell as one row of their sum (Money's one row), and a split leg
  a skipped trade was embedded in becomes a plain line with its amount, so
  every account still ends at Money's balance. An employee option the
  import creates has no price updates of its own, whatever symbol Money
  gave it, as the grant above.

## 9. Truth tables

### A. A long call (contract size 100, fees as stated)

| Row | Units after | Basis after | Cash | Realized |
| --- | --- | --- | --- | --- |
| `BUY_TO_OPEN` 2 contracts at 3.50, fee 1.30 | 200 | 701.30 | -701.30 | none |
| `SELL_TO_CLOSE` 1 contract at 5.00, fee 0.65 | 100 | 350.65 | +499.35 | 148.70 |
| `EXPIRATION` | 0 | 0 | 0 | -350.65 |

### B. A written put, assigned (strike 50)

| Row | Units after | Credit after | Cash | Realized |
| --- | --- | --- | --- | --- |
| `SELL_TO_OPEN` 1 contract at 2.00, fee 0.65 | -100 | 199.35 | +199.35 | none |
| `ASSIGNMENT` 1 contract | 0 | 0 | 0 | none |
| linked stock `BUY` 100 at 50, `basis_adjustment` -199.35 | stock 100, basis 4,800.65 | | -5,000.00 | none |

### C. A long call, exercised (strike 60, call basis 350.65)

| Row | Option units | Stock units, basis | Cash |
| --- | --- | --- | --- |
| `EXERCISE` 1 contract | 0 | | 0 |
| linked stock `BUY` 100 at 60, `basis_adjustment` +350.65 | | 100, 6,350.65 | -6,000.00 |

### D. A written call expiring

| Row | Units after | Credit after | Realized |
| --- | --- | --- | --- |
| `SELL_TO_OPEN` 1 contract at 1.20, fee 0.65 | -100 | 119.35 | none |
| `EXPIRATION` | 0 | 0 | 119.35 |

### E. An employee grant (NSO, 50 options, strike 350)

| Row (date) | Vested out. | Unvested | Outstanding |
| --- | --- | --- | --- |
| `OPTION_GRANT` 50 (2019-04-16) | 0 | 50 | 50 |
| `OPTION_VEST` 16 (2020-04-16) | 16 | 34 | 50 |
| 22 monthly `OPTION_VEST` rows, 32 in all (to 2022) | 48 | 2 | 50 |
| `OPTION_EXERCISE` 16 (hold, market 400) | 32 | 2 | 34 |
| after 2029-04-16 (expiry) | 0 | 0 | 0 (34 expired) |

## 10. Numerical example

Employee grant E, exercised and held on a day the stock closes at 400.00,
fee 10.00: cash out 16 x 350 + 10 = 5,610.00; stock 16 units with basis
5,610.00 + spread 16 x (400 - 350) = 800.00, so 6,410.00; spread shown as an
800.00 taxable benefit. With the stock later at 420.00, the summary reads
vested outstanding 32, intrinsic 32 x 70 = 2,240.00; unvested 2, intrinsic
140.00; neither in net worth.

Sell to cover instead, withholding 240.00: `BUY` 16 at 350 with no fee (basis
5,600.00 + spread 800.00 = 6,400.00), `SELL` 15 at 400 with fee 10.00
(proceeds 5,990.00, realized 5,990 - 6,000 = -10.00), `MISC_EXPENSE` 240.00;
cash -5,600 + 5,990 - 240 = +150.00; one share kept at basis 400.00.

## 11. Missing-data policy

- No underlying price on or before the day: intrinsic value is `null`,
  `valuationComplete` false, and the summary names the underlying and says
  to add a price or a symbol. The counts are still shown.
- No underlying linked: the grant shows its counts and "Link the company
  stock to see its value".
- A grant in another currency than its company stock: the price and the
  intrinsic values are `null` (`CURRENCY_MISMATCH`, section 6.4), the panel
  names the grant's currency and the stock's and says to set the grant's
  currency to the stock's on the security, and Exercise is disabled with the
  same instruction. The stock's price is never formatted in the grant's
  currency.
- An open traded option past its expiry has no current price; it is not
  valued at its last close as if live. Holdings name it and offer the three
  closing actions. As built (phase 2):
  - "Past its expiry" is `isOptionPastExpiry`: type `OPTION` and
    `expiration_date` before the day being valued. On a current surface that
    day is the person's today (`userTodayYMD`), so the expiry day itself is
    still priced in every time zone.
  - "Still open" is `isExpiredOpenOption`: past its expiry with a non-zero
    position.
  - Rows carry `expiredOpenOption`, with `securityType` and `contractSize`:
    the portfolio summary's holdings, `GET /holdings`, `GET /holdings/summary`,
    and the assistant's holdings, where the flag appears only when true.
  - The close is withheld, so the position joins the existing missing-price
    disclosure (`pricesComplete`, `unpricedSecurityIds`), on these surfaces:
    the latest-price read behind the portfolio, account market values, net
    worth totals, the dashboard and Monte Carlo
    (`PortfolioService.getLatestPriceObservations`); sector, country and
    asset-class weightings; the account balances report, which also neither
    fetches nor approximates the close; the net worth daily, sampled and
    monthly series; `valuationClosePointOn` (daily movement); the
    capital-gains period boundaries; and the investment report.
  - Quote lists (movers, favourites, the securities list) still show the last
    close, as a quote and not a valuation.
  - Nothing writes on a read or in a cron (SO-5). The position stays open
    until the person records `EXPIRATION`.
- A `basis_adjustment` whose option basis is unknown (an unpriced purchase,
  a position the row closes more of than it held, an option struck in another
  currency than its stock) is `null`, and the stock leg's basis or proceeds is
  unknown with it, never the strike alone (section 6.3, as built: the replay
  names the gap `exercise_basis_unknown`). A known zero is stored as 0.
- An imported history that exercises more options than had vested (a QIF
  file's Grant and Exercise with no Vest rows) is recorded as the file has
  it. The summary reads it as it stands, and a later write is refused only
  when it makes the over-exercise worse (section 8).
- Money's vesting schedules round each tranche down, so a grant of 50 can
  vest 48. The 2 left show as unvested until expiry, then as expired. This
  holds for an imported Money schedule only: a grant entered in Monize puts
  the rounding remainder in its last tranche and vests its whole quantity
  (section 14, choice 5).

## 12. Test matrix

| Area | Cases |
| --- | --- |
| Folds (all four) | tables A to D row for row; a partial close; a cover larger than the written position; a split on an open option |
| Oversell | `SELL_TO_OPEN` below zero allowed; `EXERCISE` past zero refused; `ASSIGNMENT` past zero refused |
| Exercise legs | each row of the section 6.3 table; an edit of the opening trade re-derives the adjustment (SO-6); deleting either leg deletes both |
| Employee summary | table E; future-dated vests; past expiry with and without an Expire row; no price; no underlying |
| Employee exercise | the three forms of section 8, cash and basis to the cent; exercising more than vested refused before a write |
| Valuation | an `EMPLOYEE_OPTION` holding is in no total (net worth, portfolio, allocation, dashboard, AI, MCP) |
| Money import | the maintainer's file: three grants, 72 vests, three expiries, zero skipped; the traded-option sample: every row, holdings equal to Money's account list |
| Frontend | contracts entry and display; the expired flag; the grant form's schedule; each exercise form |

## 13. Not in this cut

- QIF option trades (QIF has no standard actions for them).
- Option chains, Greeks and implied volatility.
- Spreads and multi-leg orders as one entry (each leg is its own row).
- Restricted stock units and ESPP purchases.
- Automatic exercise of in-the-money options at expiry.

## 14. Choices made beyond the request (confirmed 2026-12-20)

1. Separate `EXERCISE` and `ASSIGNMENT` actions, though Money has one
   "Exercise": the direction of the stock leg and the oversell rule differ.
2. The stock leg stores its `basis_adjustment` and is recomputed when the
   option's history changes (SO-6), rather than every fold reading across
   two securities.
3. The grant form generates the vesting rows (cliff, then monthly or
   quarterly, as Money's wizard does) but writes no Expire row; expiry is
   read from `expiration_date`.
4. A withholding on sell to cover is a `MISC_EXPENSE` under an Expense
   category the person picks, not a `TAX` charge line, so it does not reduce
   the sale's gain.
5. A grant entered in Monize vests its whole quantity: each tranche is
   `floor(quantity x percent / 100)`, and the last tranche takes whatever
   the rounding left, where Money's wizard rounds every tranche down and
   leaves the remainder unvested until expiry (section 11; an imported
   Money schedule keeps the rows Money wrote). 100% counts as reached within
   0.005 percentage points, so 33.33% thrice is three tranches; a tranche
   that rounds to zero units is not written; a schedule is at most 480
   tranches (phase 4).

## 15. Open questions

None. Both questions this section held were answered by the maintainer's
sample file (phase 5, section 2.1):

1. Money Plus codes 36 to 42, how Money stores a traded option's quantity
   and its SEC fields: 36 to 39 open and close, 41 and 42 expire a held and a
   written option, 40 was never written; the quantity is shares; the terms
   are `SEC.sct` 6 with `hsecLink`, `dPriceStrike`, `fCall` and `dtExpire`.
2. Money Plus's own codes for Short Sell, Cover Short and the two short
   transfers: 21, 22, 34 and 35.

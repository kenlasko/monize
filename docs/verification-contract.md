# Verification Contract

Which kind of test each invariant requires, and which CI job enforces it. The
repository has many tests, including real PostgreSQL suites; what it has not had
is a normative statement of *what kind* of test a given claim needs. That gap is
why several defects lived behind green suites, and why six tests were found
asserting the wrong outcome.

Related: `docs/testing-contract.md` lists the adversarial inputs to pick from
(dates, money precision, aggregation, currency conversion, ownership,
concurrency) so an author chooses from a list rather than recalling edge cases.
This document is about test *kind* and *placement*, not input selection.
`docs/system-invariants.md` defines the IDs used below.

## 1. The test kinds

| Kind | What it can prove | Where it lives |
| --- | --- | --- |
| Unit | Pure logic, arithmetic, sign and precision rules, validation branches | `backend/src/**/*.spec.ts`, `frontend/src/**/*.test.ts` |
| Source scan | That a mistake appears nowhere, rather than not in the one place tested | any suite; see `frontend/src/test/ui-conventions.test.ts` |
| PostgreSQL integration | Real constraints, cascades, triggers, RLS policies, SQL semantics | `backend/test/integration/*.integration.spec.ts` |
| Two connections | Lock ordering, statement snapshots, one-winner CAS, partial-index arbitration | same, with two `DataSource` connections and `Promise.all` |
| Two instances | Process-local state failing across replicas; cron claim mechanisms | same, two service instances over one database |
| Failpoint | Crash between an external effect and its commit | same, by throwing at the boundary |
| Provider round trip | Bytes actually written and readable; a truncated artifact refused | same, against local filesystem and S3 |
| E2E | The user-visible outcome, and browser/cache state | `e2e/tests/*.spec.ts` |

## 2. What a mock cannot prove

A mocked repository can be made to return whatever a branch needs, which makes
that branch testable, tested, and dead. This is not hypothetical here:

- `mny-import-job.service.ts` carries a helper, `returnedRows`, that exists
  because a data-modifying statement with `RETURNING` comes back from
  `manager.query()` as `[rows, rowCount]` while a bare `SELECT` returns plain
  rows. Reading the tuple as `rows.length > 0` made **every** CAS attempt look
  like a winner. Its comment records that this was found by the concurrency
  spec -- the real-database one. No unit test could have found it, because the
  mock returned whatever shape the test author assumed.
- `gem-price.integration.spec.ts` states the same lesson about its own subject:
  with a mock, "every lost-race branch was dead, tested and unreachable."

So mocks are supporting evidence only for anything claiming a property of
PostgreSQL, of multiple processes, of a provider, or of browser state:

```text
VER-001
A test asserting that a service called `save`, `update` or `transaction` proves
the call, not the property. Where the invariant is a property of PostgreSQL,
multiple processes, a provider or the browser, a mock-based test is supporting
evidence and a production-boundary test is mandatory.

VER-002
A concurrency mechanism with only unit tests is untested. Two-connection means
two real connections interleaved, not two sequential calls on one.

VER-003
An invariant's entry in docs/system-invariants.md names its required tests. A
change that adds enforcement adds the required test in the same commit; a change
that cannot must say so in the pull request.
```

## 3. The matrix

`required` means the invariant is not verified without it. `supporting` means it
adds value but proves nothing on its own. `--` means not applicable.

`required (not yet met)` is the one cell that is a statement about the code
rather than about the test kind: the invariant needs that test and does not have
it. It is spelled out because `--` reads as "nothing owed", and an acknowledged
gap recorded as "not applicable" is a gap that disappears from the audit --
INV-LOAN-002's entry names the missing source scan while its row said `--`.

| Invariant | Unit | Source scan | PG integration | Two connections | Two instances | Failpoint | Provider | E2E |
| --- | --- | --- | --- | --- | --- | --- | --- | --- |
| INV-IMPORT-001 one active import | supporting | -- | required | **required** | required | supporting | -- | optional |
| INV-IMPORT-002 retry never doubles | supporting | -- | required | required | -- | **required** | -- | required |
| INV-IMPORT-003 category collision | supporting | -- | required | **required** | -- | -- | -- | -- |
| INV-IMPORT-004 possible duplicate needs a decision | required | -- | **required** | supporting | -- | -- | -- | -- |
| INV-IMPORT-005 KMyMoney transaction written once per sync file | supporting | -- | required | required (not yet met) | -- | **required (not yet met)** | -- | optional |
| INV-IMPORT-006 sync never overwrites a Monize change | required | -- | required | **required (not yet met)** | -- | -- | -- | optional |
| INV-IMPORT-007 an import never invents a tax meaning | required | -- | **required** | -- | -- | -- | -- | -- |
| INV-IMPORT-008 import verified against the file's own figures | **required** | required | supporting | -- | -- | -- | -- | -- |
| INV-IMPORT-009 OFX statement goes only where confirmed | required | -- | required | **required** | -- | -- | -- | -- |
| INV-IMPORT-010 imported row pays an occurrence only as confirmed | required | -- | **required** | supporting | -- | -- | -- | -- |
| INV-BANKSYNC-001 imported at most once | supporting | -- | **required** | required | supporting | -- | -- | -- |
| INV-BANKSYNC-002 key never leaves the server | **required** | supporting | -- | -- | -- | -- | -- | -- |
| INV-BANKSYNC-003 account currency or nothing | **required** | -- | required | -- | -- | -- | -- | -- |
| INV-BANKSYNC-004 no daily or sync-all import of a blocked account | required | -- | **required** | -- | -- | -- | -- | -- |
| INV-BANKSYNC-005 an undecided row is not imported | required | -- | **required** | -- | -- | -- | -- | -- |
| INV-BANKSYNC-006 an assistant never decides a bank row | required | -- | required | **required** | -- | -- | -- | -- |
| INV-API-001 an externalId makes at most one row | required | -- | required | **required** | -- | -- | -- | -- |
| INV-BALANCE-001 balance equals ledger | supporting | -- | required | **required** | optional | required | -- | required |
| INV-HOLDING-001 holding replay | supporting | -- | required | **required** | optional | required | -- | optional |
| INV-HOLDING-002 one reducer | required | **required** | supporting | -- | -- | -- | -- | required |
| INV-HOLDING-003 deactivated security frozen | required | **required** | supporting | required (not yet met) | -- | -- | -- | -- |
| INV-HOLDING-004 split history moves no shares | required | **required** | **required** | -- | -- | -- | -- | -- |
| INV-HOLDING-005 an adjustment moves only the basis | **required** | -- | **required** | -- | -- | -- | -- | optional |
| INV-OPTION-001 an option trade acts as its base action | **required** | supporting | -- | -- | -- | -- | -- | -- |
| INV-OPTION-002 an expiry closes exactly the position before it | **required** | -- | required | -- | -- | -- | -- | optional |
| INV-OPTION-003 an exercise or assignment is one linked pair | **required** | -- | required | -- | -- | -- | -- | optional |
| INV-OPTION-004 the stock leg carries what the option leg relieved | required | -- | **required** | -- | -- | -- | -- | -- |
| INV-OPTION-005 an employee option is in no total | **required** | -- | supporting | -- | -- | -- | -- | -- |
| INV-TRANSFER-001 both legs | required | -- | required | optional | -- | -- | -- | required |
| INV-ACCOUNTDELETE-001 a delete takes nothing it was not asked to | supporting | -- | **required** | required | -- | -- | -- | -- |
| INV-SPLITFX-001 a split line credits what arrived | **required** | -- | required | -- | -- | -- | -- | optional |
| INV-SPLITFX-002 a recorded received amount survives a rewrite | required | -- | **required** | -- | -- | -- | -- | optional |
| INV-SPLITFX-003 only the owner reads a line's counterpart | required | -- | **required** | -- | -- | -- | -- | -- |
| INV-SCHEDSPLITFX-001 a posted occurrence credits what was stated | required | -- | **required** | -- | -- | -- | -- | optional |
| INV-SCHEDSPLITFX-002 an override's figure belongs to one pair | **required** | -- | required | -- | -- | -- | -- | -- |
| INV-SCHEDSPLITFX-003 the occurrence reports its received amount | **required** | -- | -- | -- | -- | -- | -- | -- |
| INV-REGISTER-001 one balance per row | required | required | **required** | -- | -- | -- | -- | supporting |
| INV-REGISTER-002 select-all reaches no hidden row | required | -- | **required** | -- | -- | -- | -- | optional |
| INV-REDEEM-001 accrued interest | required | **required** | required | -- | -- | -- | -- | optional |
| INV-RECONCILE-001 reconciled lock | supporting | **required** | required | required | -- | -- | -- | optional |
| INV-DELEGATION-001 grant re-checked where written | supporting | -- | required | **required** | -- | -- | -- | -- |
| INV-DELEGATION-002 linked half only when readable | required | required | **required** | -- | -- | -- | -- | -- |
| INV-DELEGATION-003 a delegate runs as the owner only after the check | **required** (the real guard and strategy over HTTP) | required | -- | -- | -- | -- | -- | -- |
| INV-FX-001 no 1:1 fallback | **required** | **required** | required | -- | -- | required | optional | required |
| INV-FX-002 a row's own rate on every surface | **required** | -- | required | -- | -- | -- | -- | optional |
| INV-FX-003 one stored orientation per pair | **required** | **required** | required (owed by the contract release) | -- | -- | -- | -- | -- |
| INV-FX-004 a user's rate never rewrites the global history | **required** | supporting | optional | -- | -- | -- | -- | -- |
| INV-FX-005 a stored rate names its provider; outage is not an empty answer | **required** | **required** | -- | -- | -- | -- | optional | -- |
| INV-FX-006 a provisional amount is the column, never the description | required | **required** | **required** | -- | -- | -- | -- | optional |
| INV-FX-007 a request never sets or edits the provisional flag | required | **required** | **required** | -- | -- | -- | -- | -- |
| INV-FX-008 a provisional leg is a transfer leg | required | -- | **required** | -- | -- | -- | -- | -- |
| INV-FX-009 a figure with an estimate says so | required | -- | **required** | -- | -- | -- | -- | optional |
| INV-FX-010 confirming replaces the estimate | required | -- | **required** | -- | -- | -- | -- | optional |
| INV-FX-011 undo restores the provisional flag | required | -- | **required** | -- | -- | -- | -- | -- |
| INV-CRYPTO-001 an account's type and its currency's kind agree | **required** | -- | required | **required** | -- | -- | -- | -- |
| INV-CRYPTO-002 a coin is priced only through its pair | **required** | -- | -- | -- | -- | -- | -- | -- |
| INV-MONEY-001 precision is the currency's | **required** | **required** | **required** (`backend/test/integration/money-precision.integration.spec.ts`) | -- | -- | -- | -- | -- |
| INV-PRICE-001 price in the security's currency | **required** | supporting | required (transaction-derived path: `backend/test/integration/transaction-price-currency.integration.spec.ts`; a refused refresh leaving the previous row: not yet met) | -- | -- | -- | **required** | optional |
| INV-PRICE-002 a converted price uses its own date's rate | **required** | -- | **required** (`backend/test/integration/crypto-price-conversion.integration.spec.ts`) | -- | -- | -- | **required** | -- |
| INV-TRADE-001 executed total is the fact | **required** | -- | required | -- | -- | -- | -- | optional |
| INV-PORTRESULT-001 period change is not a return | **required** | -- | optional | -- | -- | -- | -- | optional |
| INV-PORTRESULT-002 cash is not an investment | **required** | **required** | **required** | -- | -- | -- | -- | optional |
| INV-PORTTWR-001 the return line ends where the card ends | **required** | -- | optional | -- | -- | -- | -- | optional |
| INV-INTRADAY-001 an intraday bar holds what its own day held | **required** | -- | supporting | -- | -- | -- | -- | optional |
| INV-PORTCHART-001 a portfolio chart opens and closes on its figures' closes | **required** | -- | supporting | -- | -- | -- | -- | optional |
| INV-REPORT-001 report account scope | supporting | **required** | **required** | -- | -- | -- | -- | optional |
| INV-REPORT-002 chart reduction | **required** | **required** | -- | -- | -- | -- | -- | -- |
| INV-REPORT-003 a transfer leg is a named flow | **required** | -- | required | -- | -- | -- | -- | optional |
| INV-REPORT-004 a category's cost is its signed sum | required | -- | **required** | -- | -- | -- | -- | -- |
| INV-REPORT-005 a report figure is rounded once | **required** | required | -- | -- | -- | -- | -- | -- |
| INV-REPORT-006 a split line reads as its whole row | supporting | -- | **required** | -- | -- | -- | -- | -- |
| INV-REPORT-007 a liability in credit is held, not owed | **required** | -- | -- | -- | -- | -- | -- | -- |
| INV-REPORT-008 a pivot counts a posting once per total | **required** | -- | -- | -- | -- | -- | -- | -- |
| INV-SANKEY-001 the Sankey closes | **required** | -- | required | -- | -- | -- | -- | -- |
| INV-SANKEY-002 a leg counts once, by scope and class | required | -- | **required** | -- | -- | -- | -- | -- |
| INV-SANKEY-003 linkage and VOID out of every branch | supporting | **required** | required | -- | -- | -- | -- | -- |
| INV-SANKEY-004 a Sankey total is complete or null | **required** | -- | required | -- | -- | -- | -- | -- |
| INV-SANKEY-005 the Other merge is drawing only | **required** | **required** | -- | -- | -- | -- | -- | -- |
| INV-LOAN-001 overpayment cadence | **required** | -- | -- | -- | -- | -- | -- | optional |
| INV-LOAN-002 no truncated total | **required** | **required** (not yet met) | -- | -- | -- | -- | -- | optional |
| INV-LOAN-003 compounding convention | **required** | **required** | -- | -- | -- | -- | -- | -- |
| INV-LOAN-004 residual final payment | **required** | -- | -- | -- | -- | -- | -- | -- |
| INV-LOAN-005 first payment is payment 1 | **required** | **required** | -- | -- | -- | -- | -- | -- |
| INV-LOAN-006 dated installment pricing | **required** | **required** | required | -- | -- | -- | -- | optional |
| INV-LOAN-007 one method per mortgage type | **required** | **required** | required | -- | -- | -- | -- | optional |
| INV-LOAN-008 one settlement per occurrence | **required** | -- | **required** | required | -- | -- | -- | optional |
| INV-LOAN-009 dated annuity payment | **required** | required | **required** | -- | -- | -- | -- | optional |
| INV-LOAN-010 interest category and template line move together | **required** | -- | **required** | -- | -- | -- | -- | optional |
| INV-LOAN-011 a mortgage fee line is priced from its own terms | **required** | -- | required | -- | -- | -- | -- | optional |
| INV-LOAN-HISTORY-001 ledger-backed loan interest | **required** | required | -- | -- | -- | -- | -- | optional |
| INV-BOND-001 immutable bond terms | -- | -- | **required** | -- | -- | -- | -- | -- |
| INV-BOND-002 missing rate is unknown | **required** | -- | supporting | -- | -- | -- | -- | -- |
| INV-BOND-003 exact bond money | **required** | required | -- | -- | -- | -- | -- | -- |
| INV-BOND-004 known vs projected | **required** | -- | -- | -- | -- | -- | -- | -- |
| INV-BOND-005 bond-engine-only prices | required | **required** | **required** | -- | -- | -- | -- | -- |
| INV-BOND-006 terms only from the official source or an administrator | **required** | required | **required** | **required** | -- | -- | -- | -- |
| INV-BOND-007 a program-linked security's rows name a series (dated acquisitions inferred, transfers and grants explicit, removals checked at write time, imports may store NULL) | **required** | **required** | **required** | **required** | -- | -- | -- | -- |
| INV-INTEREST-001 interest paid on a security is stored on that security | **required** | -- | -- | -- | -- | -- | -- | -- |
| INV-BOND-008 no country's bond data is fetched or stored without a person's action | **required** | **required** | **required** | -- | -- | -- | -- | -- |
| INV-BOND-009 a redemption's cash is returned principal plus interest | **required** | -- | required | -- | -- | -- | -- | -- |
| INV-BOND-010 a bond holding's current value is its own account's lots | **required** | **required** | -- | -- | -- | -- | -- | -- |
| INV-BONDNOTIFY-001 the bond notification producer fetches nothing | supporting | -- | **required** | -- | -- | -- | -- | -- |
| INV-BONDNOTIFY-002 one row per bond event, a state-keyed one while its state lasts | **required** | **required** | -- | -- | -- | -- | -- | -- |
| INV-BONDNOTIFY-003 a bond notification carries the engine's figures | **required** | -- | -- | -- | -- | -- | -- | -- |
| INV-BONDNOTIFY-004 an unknown bond amount is null and said so | **required** | -- | -- | -- | -- | -- | -- | -- |
| INV-BONDNOTIFY-005 the bond notification producer names no country | -- | -- | **required** | -- | -- | -- | -- | -- |
| INV-GIC-001 one term per GIC, of the same person, unknown as null | **required** | -- | **required** | -- | -- | -- | -- | -- |
| INV-GIC-003 no quote provider prices a GIC | **required** | **required** | required | -- | -- | -- | -- | -- |
| INV-GIC-007 a renewal link never loops | -- | -- | **required** | **required** | -- | -- | -- | -- |
| INV-OCCURRENCE-001 one effect | supporting | -- | required | required | **required** | required | -- | required |
| INV-OCCURRENCE-002 override price | required | -- | -- | -- | -- | -- | -- | required |
| INV-OCCURRENCE-003 one effective occurrence | **required** | **required** | -- | -- | -- | -- | optional | optional |
| INV-OCCURRENCE-004 an estimated occurrence is its month's estimate | **required** | -- | -- | -- | -- | -- | -- | optional |
| INV-WHATIF-001 a scenario is the same forecast of changed schedules | **required** | -- | -- | -- | -- | -- | -- | -- |
| INV-WHATIF-002 a plan is only a plan | **required** | -- | -- | -- | -- | -- | -- | -- |
| INV-WHATIF-003 a plan is stored whole, against what was reviewed | supporting | -- | **required** | required | -- | -- | -- | -- |
| INV-CLAIM-001 single-use claim | supporting | -- | required | **required** | optional | optional | -- | required |
| INV-AUTH-001 refresh rotation | supporting | -- | required | **required** | -- | -- | -- | optional |
| INV-AUTH-002 login counter | supporting | -- | required | **required** | -- | -- | -- | -- |
| INV-AUTH-003 OIDC round trip | required | -- | required | -- | -- | -- | required | required |
| INV-AUTH-004 truthful logout | supporting | -- | required | -- | -- | **required** | -- | required |
| INV-AUTH-005 password replacement revokes credentials | **required** | -- | required | -- | -- | -- | -- | optional |
| INV-AUTH-006 a personal access token reaches only opted-in routes | **required** | **required** | -- | -- | -- | -- | -- | required |
| INV-AUTH-007 a forced password change comes first | **required** (the real guards, strategy and interceptor over HTTP) | **required** | -- | -- | -- | supporting | -- | -- |
| INV-ACTIVITY-001 activity attribution | supporting | -- | **required** | -- | -- | -- | -- | -- |
| INV-PROFILE-001 allowlist | required | **required** | supporting | -- | -- | -- | -- | -- |
| INV-DISPLAY-001 reader's number locale | **required** | **required** | -- | -- | -- | -- | -- | optional |
| INV-DISPLAY-002 partial figure relabelled | **required** | **required** | **required** | -- | -- | -- | -- | optional |
| INV-MCP-001 request identity | **required** | **required** | required | -- | -- | -- | -- | -- |
| INV-MCP-002 transport answers MCP | **required** | -- | -- | -- | -- | -- | -- | optional |
| INV-MCP-003 confirmation binding | **required** | **required** | -- | -- | -- | -- | -- | -- |
| INV-MCP-004 answered before written | **required** | **required** | -- | -- | -- | -- | -- | -- |
| INV-MCP-005 an unanswered confirmation never deletes or writes in bulk | **required** | **required** | -- | -- | -- | -- | -- | -- |
| INV-CURRENCY-001 currency delete | supporting | **required** | required | required | -- | -- | -- | optional |
| INV-ATTACHMENT-001 bytes present | supporting | -- | required | optional | -- | **required** | **required** | required |
| INV-ATTACHMENT-002 scan pair is one | **required** | **required** | **required** | -- | -- | -- | -- | **required** |
| INV-ATTACHMENT-003 read the row's backend, and a switch moves it | **required** | -- | required (not yet met) | optional | -- | optional | -- | optional |
| INV-SHARE-001 existing doors only | **required** | **required** | -- | -- | -- | -- | -- | **required** |
| INV-SHARE-002 reviewed, never applied | **required** | -- | -- | -- | -- | -- | -- | **required** |
| INV-SHARE-003 stash bounded and cleared | **required** | **required** | -- | -- | -- | -- | -- | optional |
| INV-SHARE-004 a share never dead-ends | **required** | -- | -- | -- | -- | -- | -- | supporting |
| INV-SHARE-005 a share belongs to one account | **required** | -- | -- | -- | -- | -- | -- | -- |
| INV-BACKUP-001 backup complete | supporting | -- | required | -- | optional | **required** | **required** | required |
| INV-BACKUP-002 encrypted before egress | required | **required** | -- | -- | -- | -- | -- | -- |
| INV-BACKUP-003 local copy first | **required** | -- | -- | -- | -- | optional | -- | -- |
| INV-BACKUP-004 egress adds, never replaces | required | **required** | -- | -- | -- | -- | optional | -- |
| INV-BACKUP-005 verified, claimed, leased | **required** | -- | required | **required** | optional | required (not yet met) | optional | -- |
| INV-BACKUP-006 published whole or not at all | **required** | -- | -- | -- | -- | optional | **required** | -- |
| INV-BACKUP-007 store and egress are two places | **required** | -- | -- | -- | -- | -- | -- | -- |
| INV-BACKUP-008 no recoverable password stored | **required** | -- | -- | -- | -- | -- | -- | -- |
| INV-BACKUP-009 restore stays inside the user's rows | **required** | **required** | **required** | -- | -- | -- | -- | -- |
| INV-BACKUP-010 restore outcome outlives its request | **required** | -- | **required** | required | -- | -- | -- | -- |
| INV-PUSH-001 subscription ownership | required | -- | **required** | required (not yet met) | -- | -- | -- | optional |
| INV-PUSH-002 private key stays server-side | supporting | **required** | -- | -- | -- | -- | -- | -- |
| INV-PUSH-006 channel offered only while usable | **required** | -- | optional | -- | -- | -- | -- | -- |
| INV-PUSH-003 rotation retires subscriptions | **required** | -- | required | -- | -- | -- | -- | -- |
| INV-PUSH-004 push failure is reported | **required** | -- | optional | -- | -- | required | required | -- |
| INV-PUSH-005 subscription not portable | supporting | -- | **required** | -- | -- | -- | -- | -- |
| INV-PUSH-007 one push sender | supporting | **required** | -- | -- | -- | -- | -- | -- |
| INV-PUSH-008 transport gates its wire | **required** | -- | optional | -- | -- | -- | -- | optional |
| INV-PUSH-009 unsupported channel forced off | **required** | **required** | -- | -- | -- | -- | -- | -- |
| INV-PUSH-010 endpoint validated, transport list held equal | **required** | **required** | -- | -- | -- | -- | -- | -- |
| INV-PUSH-011 a held device receives nothing until its own account resumes it | **required** | -- | **required** | -- | -- | -- | -- | optional |
| INV-CRON-001 one effect per tick | supporting | -- | required | required | **required** | optional | -- | -- |
| INV-PROVIDER-001 outage reported once | required | **required** | required | optional | required | -- | required | -- |
| INV-ALERT-001 system alert raised once | required | -- | **required** | optional | required | -- | -- | -- |
| INV-NOTIFY-001 one notification writer | supporting | **required** | -- | -- | -- | -- | -- | -- |
| INV-DISPATCH-001 seam never writes | supporting | **required** | -- | -- | -- | -- | -- | -- |
| INV-DISPATCH-002 in-app row always written | **required** | -- | optional | -- | -- | -- | -- | -- |
| INV-DISPATCH-003 throttle gates fan-out only | **required** | -- | optional | required | optional | -- | -- | -- |
| INV-DISPATCH-004 delivery failure never surfaces | **required** | -- | -- | -- | -- | required | -- | -- |
| INV-PORTMOVE-007 flow priced on its own date | **required** | supporting | **required** | -- | -- | -- | -- | optional |
| INV-PORTMOVE-008 late close restates the baseline | **required** | supporting | optional | -- | -- | -- | -- | optional |
| INV-RLS-001 role privilege | supporting | -- | **required** | -- | required | -- | -- | -- |
| INV-CACHE-001 cache invalidation | required | **required** | -- | -- | -- | -- | -- | required |
| INV-DAYNOTE-001 one note covering a day | supporting | -- | required | **required** (not yet met) | -- | -- | -- | optional |
| INV-PAYEE-001 lookup never overwrites | **required** | supporting | optional | optional | -- | -- | -- | -- |
| INV-PAYEE-002 Google Places monthly cap | optional | supporting | **required** | -- | -- | -- | -- | -- |
| INV-PAYEE-003 merge moves every payee reference | required | **required** | **required** | -- | -- | -- | -- | -- |
| INV-RELEASE-001 one revision | required | -- | -- | -- | -- | -- | -- | workflow self-test |
| INV-MIGRATION-001 numeric prefix order, collision-free prefix | required | **required** | supporting | -- | -- | -- | -- | -- |
| INV-HA-001 a replica serves only while what it shares is reachable | **required** | -- | -- | -- | optional | -- | -- | required (not yet met) |
| INV-HA-002 one attempt budget per deployment | supporting | **required** | required | **required** | optional | -- | -- | -- |
| INV-HA-003 a single-use artifact is spent once | supporting | -- | required | **required** | optional | required | -- | optional |
| INV-HA-004 one OIDC signing key set | supporting | -- | required | optional | **required** | -- | -- | optional |
| INV-HA-005 one claimant, one answer | supporting | -- | required | **required** | **required** | -- | -- | optional |
| INV-CATEGORY-001 a Transfer category only on a transfer row | required | **required** | **required** | required | -- | -- | -- | optional |
| INV-CATEGORY-002 one category per transfer | supporting | supporting | **required** | supporting | -- | -- | -- | optional |
| INV-CATEGORY-003 a category's type is its parent's | required | -- | **required** | -- | -- | -- | -- | -- |
| INV-CATEGORY-004 an expense is a category of type expense | required | **required** | -- | -- | -- | -- | -- | -- |
| INV-CATEGORY-005 a mark and treatment fit the type | required | required | **required** | -- | -- | -- | -- | -- |
| INV-CATEGORY-006 a category's tax lines each belong to their form | supporting | -- | **required** | -- | -- | -- | -- | -- |
| INV-CATEGORY-007 a percentage only on deductible or credit | supporting | -- | **required** | -- | -- | -- | -- | -- |
| INV-CATEGORY-008 unticking keeps the tax settings | required | required | **required** | -- | -- | -- | -- | -- |
| INV-CATEGORY-009 an abbreviation names one category | supporting | -- | **required** | -- | -- | -- | -- | -- |
| INV-CATEGORY-010 a line's effective group in one place | **required** | required | supporting | -- | -- | -- | -- | -- |
| INV-CATEGORY-011 groups, forms and lines read by a grantee | -- | -- | **required** | -- | -- | -- | -- | -- |
| INV-TAXSUM-001 a transfer counts once, on its outgoing leg | supporting | -- | **required** | -- | -- | -- | -- | -- |
| INV-CHARGE-001 commission is the sum of the charge lines | required | required | **required** | -- | -- | -- | -- | -- |
| INV-CHARGE-002 a distribution deposits gross less charges | **required** | -- | required | -- | -- | -- | -- | optional |
| INV-CHARGE-003 lines and income category per action, on every entry point | required | required | **required** | -- | -- | -- | -- | optional |
| INV-CHARGE-004 a line holds an expense category, a distribution an income one | required | required | **required** | required | -- | -- | -- | -- |
| INV-CHARGE-005 investment categories count once, through one query | supporting | required | **required** | -- | -- | -- | -- | optional |
| INV-CHARGE-006 a trading charge is in its category and inside the gain | supporting | -- | **required** | -- | -- | -- | -- | optional |
| INV-RULE-001 a rule moves only a structural action's counterpart | **required** | -- | **required** | -- | -- | -- | -- | -- |
| INV-RULE-003 a rule run commits only the plan that was previewed | **required** | -- | **required** | -- | -- | -- | -- | -- |
| INV-RULE-004 a rule runs only inside its active window | **required** | -- | **required** | -- | -- | -- | -- | -- |
| INV-RULE-005 a settling pass folds chronologically | **required** | -- | required | -- | -- | -- | -- | -- |
| INV-RULE-002 a rule applies inside the inserting transaction | supporting | **required** | **required** | -- | -- | required | -- | optional |
| INV-RECEIPT-001 a receipt mailbox is read, never written | required | **required** | -- | -- | -- | -- | optional | optional |
| INV-RECEIPT-002 a receipt email is stored once | supporting | -- | **required** | optional | -- | optional | -- | -- |
| INV-RECEIPT-003 a receipt reaches the ledger only through the card | required | -- | **required** | -- | -- | -- | -- | optional |
| INV-RECEIPT-004 a mailbox reaches only a public address | **required** | -- | -- | -- | -- | -- | -- | -- |
| INV-RECEIPT-005 a mailbox secret is encrypted and never returned | required | -- | **required** | -- | -- | -- | -- | -- |
| INV-RECEIPT-006 one poll per mailbox at a time | supporting | -- | required | optional | **required** | -- | -- | -- |
| INV-RECEIPT-007 an OAuth callback completes its own flow once | **required** | -- | required | -- | -- | -- | -- | -- |
| INV-RECEIPT-008 a trade confirmation creates a transaction only through the card | required | -- | **required** | -- | -- | -- | -- | optional |
| INV-SEARCH-001 one search door | supporting | **required** | -- | -- | -- | -- | -- | -- |
| INV-SEARCH-002 a bare term finds what it found | supporting | -- | **required** | -- | -- | -- | -- | -- |
| INV-SEARCH-003 terms hold on the counted row | supporting | -- | **required** | -- | -- | -- | -- | optional |
| INV-SEARCH-004 search never inflates an aggregate | -- | -- | **required** | -- | -- | -- | -- | -- |
| INV-SEARCH-005 assistant totals and rows agree | -- | required | **required** | -- | -- | -- | -- | -- |
| INV-WTY-001 a warranty never moves money | -- | **required** | -- | -- | -- | -- | -- | -- |
| INV-WTY-002 every warranty status is the server's | **required** | required | -- | -- | -- | -- | -- | optional |
| INV-WTY-003 an attachment has exactly one parent | required | required | **required** | -- | -- | -- | -- | optional |
| INV-WTY-004 one warranty reminder per threshold | required | -- | required | **required** | -- | -- | -- | -- |
| INV-WTY-005 a warranty refusal before the write | required | -- | **required** | -- | -- | -- | -- | -- |
| INV-WTY-006 an import's preview and commit agree | **required** | -- | required | -- | -- | -- | -- | -- |
| INV-WTY-007 no transaction through a warranty | required | -- | **required** | -- | -- | -- | -- | -- |
| INV-STATEMENT-001 one statement per account and date, recorded with the reconcile | required | -- | **required** | -- | -- | -- | -- | optional |
| INV-BUDGET-001 one function for every bucket figure | **required** | -- | -- | -- | -- | -- | -- | -- |
| INV-BUDGET-002 a line's bucket is its own budget's | required | -- | **required** | -- | -- | -- | -- | -- |
| INV-BUDGET-003 a closed period's buckets are frozen and carry once | required | -- | **required** | supporting | -- | -- | -- | -- |
| INV-BUDGET-004 a row counts on at most one budget line | **required** | -- | **required** | -- | -- | -- | -- | -- |
| INV-BUDGET-005 the float counts what no line counts | required | -- | **required** | -- | -- | -- | -- | -- |
| INV-BUDGET-006 one float line, shaped as a float | required | -- | **required** | -- | -- | -- | -- | -- |
| INV-BUDGET-007 a line plans its month amount in that month | required | **required** | **required** | **required** | -- | -- | -- | -- |
| INV-BUDGET-008 one wizard draft creates one budget | **required** | -- | **required** | **required** | -- | -- | -- | supporting |
| INV-BUDGET-009 a closed period follows its month's transactions | **required** | -- | **required** | **required** | -- | -- | -- | -- |
| INV-PAYROLL-001 a deduction rule never writes the ledger | -- | **required** | -- | -- | -- | -- | -- | -- |
| INV-PAYROLL-002 a post caps a ruled line and re-sums | **required** | -- | required | required | -- | -- | -- | -- |
| INV-PAYROLL-003 posting and projection cap alike | **required** | -- | required (not yet met) | -- | -- | -- | -- | optional |
| INV-PAYROLL-004 one reset reminder per rule and date | required | -- | required (not yet met) | **required (not yet met)** | -- | -- | -- | -- |
| INV-RETIRE-001 a retirement plan never writes the ledger | -- | **required** | -- | -- | -- | -- | -- | -- |
| INV-RETIRE-002 a row counts in one plan, kind and year | required | -- | **required** | **required** | -- | -- | -- | -- |
| INV-RETIRE-003 a plan's windows partition the calendar | **required** | -- | required | -- | -- | -- | -- | -- |
| INV-RETIRE-004 one function for a kind's rows | -- | -- | **required** | -- | -- | -- | -- | -- |
| INV-RETIRE-005 a row a treated kind counts is in no category's tax figure | required | -- | **required** | -- | -- | -- | -- | -- |
| INV-RETIRE-006 unknown is never zero or room | **required** | -- | required | -- | -- | -- | -- | -- |
| INV-DELIVERY-001 status and time follow the remaining events | **required** | -- | required | required (not yet met) | -- | -- | -- | -- |
| INV-DELIVERY-002 at most one event per stored email | required | -- | **required** | required | -- | -- | -- | -- |
| INV-DELIVERY-003 tracking never writes the ledger | -- | **required** | -- | -- | -- | -- | -- | -- |
| INV-DELIVERY-004 an event links only to its owner's transaction | required | -- | **required** | -- | -- | -- | -- | -- |
| INV-DELIVERY-005 dismissed or removed email events never rematch | required | -- | **required (not yet met)** | -- | -- | -- | -- | -- |
| SE-001 allocation conservation | **required** | -- | **required** | supporting | -- | -- | -- | required |
| SE-002 participant history and one invitation claimant | required | -- | required | **required** | -- | -- | -- | optional |
| SE-003 membership is not private access | required | required | **required** | optional | -- | -- | -- | optional |
| SE-004 one lasting bank effect | required | -- | **required** | **required** | -- | supporting | -- | required |
| SE-005 consumption differs from repayment | **required** | -- | **required** | -- | -- | -- | -- | required |
| SE-006 peer edits await private review | **required** | -- | **required** | -- | -- | -- | -- | required |
| SE-007 unknown inputs withhold settlement | **required** | -- | required | -- | -- | -- | -- | optional |
| SE-008 refusal leaves no partial writes | required | required | **required** | required | -- | **required** | -- | optional |
| SE-009 financial edit explanations | required | -- | **required** | supporting | -- | -- | -- | optional |
| SE-010 detached restore | required | **required** | **required** | -- | -- | supporting | -- | optional |
| SE-011 published documents and current access | required | required | **required** | supporting | -- | supporting | -- | required |
| SE-012 preserved accepted pennies | **required** | -- | required | -- | -- | -- | -- | supporting |
| SE-013 a link changes neither record | required | -- | **required** | -- | -- | -- | -- | optional |
| SE-014 one shared entry per transaction | required | required | **required** | **required** | -- | -- | -- | optional |
| SE-015 a link is private to its maker | required | **required** | **required** | -- | -- | -- | -- | optional |

Bold marks the kind that is load-bearing -- the one whose absence means the
invariant is unverified no matter how many others pass. `INV-PROFILE-001`'s is a
source scan rather than a unit test because the defect arrives via a change to a
different file: a new entity column. `INV-FX-001` and `INV-HOLDING-002` need
scans for the same reason -- both are scattered across call sites, and every
previous fix corrected one and left the others. `INV-RECONCILE-001` is the same
shape: the strict lock is only as strong as its least-guarded entry point -- a
single-row refusal was once walked around by `bulkUpdate` -- so
`reconciled-lock.guard.spec.ts` scanning every write path is the load-bearing
kind, not any one service test. `INV-REDEEM-001` too: proceeds and accrued
interest are added in exactly one place, and `accrued-interest.guard.spec.ts`
failing a hand-rolled addition anywhere else is what keeps the cash from being
moved twice.

`INV-LOAN-HISTORY-001` is the opposite arrangement, and worth stating because it
is the exception the previous paragraph would lead you to guess wrong. Its
load-bearing kind is the **unit** test, not the scan: there is exactly one
producer of historical loan interest (`deriveLoanPaymentHistory`, in the
frontend), so the defect cannot arrive from a second call site, and what has
actually gone wrong every time is the *arithmetic decision* inside it -- an
estimate substituted for an absent ledger fact, then a rate dropped along with
the interest, then escrow read as interest because it was listed first. Those are
caught by a case, not by a pattern. The scans
(`loan-history.guard.test.ts`) are `required` rather than load-bearing because
each proves a narrower thing: that no `catch` reappears in the module, since a
swallowed lookup resolves to `[]` and `[]` is read as "no interest was booked";
and that no surface reads a resolved annual rate for truthiness, since `0` is a
rate and five sites reported a recorded 0% as "Not set". That second one is the
shape where a scan *is* the right instrument -- one mechanical mistake repeated
across five files -- and it carries a self-test over known good and bad lines,
because a pattern that has silently stopped matching still passes.
The unit matrix is what has to be exhaustive -- every account type, compounding
flag, frequency and timeline combination was a separate door into the estimate,
and a single-fixture test closed only one of them.

`INV-IMPORT-002`'s load-bearing kind is a **failpoint**, and it is worth
understanding why the other columns cannot substitute. The MNY import has real
two-connection tests -- more than any other workflow -- and they all interleave
*starts* and *claims*. None of them commits the business write and then fails, so
none of them enters the window where a retry duplicates data. A suite can be
genuinely strong at one failure mode and blind to the neighbouring one, and
counting tests will not reveal it. The failpoint that would:

```text
1. let writeAll() commit
2. throw immediately after, before terminal job completion
3. retry the job against the same staged file
4. assert every imported row exists exactly once
5. assert the job state distinguishes committed-but-unfinalized from retryable
```

A test that throws *inside* the import transaction passes today and proves
nothing about this.

The `INV-HA-` rows are the horizontal-scaling set, and their load-bearing kinds
follow the failure each one actually has. `INV-HA-002`..`-005` are all "does this
still hold when a second process is doing the same thing", which no mocked
manager can answer, so the load-bearing kind is two connections or two instances
-- `INV-HA-004`'s is two *instances* rather than two connections because the race
is between two processes deciding at startup, not between two statements.
`INV-HA-002` carries a second load-bearing kind, a source scan, for the reason
`INV-PROFILE-001` does: the defect arrives from a file nobody is looking at.
Every attempt budget was a `Map` on a service until it was not, and the next one
will be written the same way unless something fails --
`backend/src/common/process-local-state.guard.spec.ts` is what fails it, and it is
the only kind that can, since a budget kept in memory passes every behavioural
test on one replica.

`INV-HA-001` is the exception in the set: its mechanism is a refusal rather than
a race, so its unit matrix is load-bearing, and its E2E is the one
`required (not yet met)` here. Two replicas do now serve one browser --
`e2e/tests/cluster.spec.ts` on the cluster shard asserts that each one reports its
wake-up channel healthy, and that `/health/ready` answers 200 for one of them --
but that is the positive half. What is still missing is the flip: taking one live replica's
channel away and watching readiness turn 503 while the other keeps serving.
Nothing in the E2E stack can sever one replica's `LISTEN` without taking the
database from both, so the invariant's entry says `partial` rather than claiming
a proof the suite does not make.

The off-machine backup rows (`INV-BACKUP-002`..`-005`) split along a line worth
naming, because the obvious reading of their columns is wrong. The S3 semantics
the copy depends on -- a conditional write refusing a taken key, server-side
checksum validation, the multipart sequence -- are proven against a local HTTP
endpoint that implements them (`backup-offsite-s3.uploader.spec.ts`, the pattern
`s3-storage.provider.deadline.spec.ts` established), so they are **unit** tests
against a fake destination, not PostgreSQL integration ones, and the provider
column stays `optional` rather than claiming a round trip nobody makes in CI.
What genuinely needs the database is the claim: one conditional `UPDATE ...
RETURNING` deciding which of two replicas uploads, and the backoff arithmetic the
database evaluates, both in
`backend/test/integration/backup-offsite-claim.integration.spec.ts`. The one
`required (not yet met)` is `INV-BACKUP-005`'s failpoint: a crash between the
verified put and the outcome write is exactly the window the claim lease exists
for, and nothing yet throws at that boundary.

`INV-BACKUP-006` divides the same way and lands on the opposite side of it. The
`local` half is a claim about what a directory looks like after an unfinished
write, so it is a unit test against a real `mkdtemp` and never a mocked `fs` --
what a mock can report is the call that was made, not the state that was left.
The `s3` half is a claim about a property of the *service*: that S3 applies an
object to its key only on a complete, checksum-matching upload. No double can
demonstrate that, whatever it is told to resolve, so the provider column is
`required` rather than `optional` and
`backend/test/integration/backup-store-s3.integration.spec.ts` is where it is
met, against MinIO. That suite is gated on `BACKUP_STORE_S3_TEST_ENDPOINT` and
the `backend-integration-tests` job does not yet run a MinIO service, which is
the outstanding half of the row and is recorded as such in task S2 rather than
left to read as met. `INV-BACKUP-007` is pure configuration arithmetic --
endpoint, bucket and normalised prefix -- so it needs nothing but a unit test,
and the boot-time refusal it also calls for is that task's third stage.
`INV-BACKUP-009` needs all three of its columns: the unit spec
(`restore-references.spec.ts`) proves the refusal and the canonicalisation, the
source scan in the same file proves `RESTORE_REFERENCE_COLUMNS` covers every
foreign key and UUID column in `database/schema.sql`, and only a real database
shows that a UUID spelling the remap missed is the same row to PostgreSQL --
`backup-restore.integration.spec.ts`, "a crafted file naming another user's
rows".
`INV-BACKUP-010` is held by the unit specs (`restore-run.service.spec.ts` for
how an outcome is recorded and that `track` never rejects,
`backup.controller.restore.spec.ts` for the 202 at acceptance and the refusal before
it) and by `restore-runs.integration.spec.ts`, which only a real database can
answer: the partial unique index lets one of two concurrent starts run, the
owner alone reads the row under RLS, a late commit is not overwritten as
failed, and the sweep purges only runs that finished over a day ago.

## 4. CI ownership

Every required test must be reachable by a named job. The jobs that exist in
`.github/workflows/ci.yml`:

| Job | Runs | Owns |
| --- | --- | --- |
| `Backend Lint & Type Check` | eslint, tsc, `npm run build` | the RLS lint bans, ban lists, the production build |
| `Backend Unit Tests (shard N/2)` | `npm run test:unit -- --coverage --shard=N/2`, thresholds off | unit, source scans in `backend/src` |
| `Backend Unit Tests` | `node scripts/merge-coverage.cjs` over the two shards | the backend coverage thresholds |
| `Backend Integration Tests (shard N/4)` | `npm run test:integration -- --shard=N/4`, 4 shards, each with its own postgres | PG integration, two-connection, two-instance, failpoint, provider round trip |
| `Frontend Unit Tests (shard N/4)` | `vitest run --coverage --shard=N/4`, thresholds off | unit, source scans in `frontend/src` |
| `Frontend Unit Tests` | `vitest run --merge-reports --coverage` over the four shards | the frontend coverage thresholds |
| `Frontend Lint & Type Check` | eslint, tsc | frontend conventions |
| `Schema vs Migrations Drift` | `scripts/verify-schema.sh` | migration replay is a no-op on `schema.sql` |
| `E2E Tests (shard N/4)` | Playwright, 4 shards | user-visible outcomes, browser cache state |
| `Lighthouse audit` | Lighthouse CI on applicable pull requests, using the shared `test-images` artifact | accessibility and performance budgets |
| `Frontend Bundle Size` | Reads metrics from the shared frontend image on pull requests | sizes of the original Next.js static and standalone output |

The Jest and Vitest shards split by recorded duration, not by file count:
`backend/test/sharding/sequencer.cjs` and `frontend/test-sharding/sequencer.ts`
pack files longest first onto the lightest shard, from the timing tables
committed beside them, so every shard computes the same partition.
`backend/src/common/test-sharding.guard.spec.ts` fails a workflow whose matrix
does not run every shard index it partitions into, and a partition that drops
or repeats a file. Stale timings cost balance, never coverage; refresh them
with `node scripts/update-test-timings.mjs`, which takes each file's median
over the last five successful runs' `shard-timings-*` artifacts.

Two structural points about this table:

**One job owns six test kinds.** `Backend Integration Tests` (all four shards) is where
two-connection, two-instance, failpoint and provider round-trip tests all live,
because they all need a real database. That makes it the single most important
job in the pipeline and the one whose silent failure is most costly -- which
brings us to the next point.

**That job no longer passes having run nothing -- but nothing asserts its suite
count.** `test:integration` previously carried an unconditional
`--passWithNoTests`, so a renamed directory or an edited `testPathPatterns` regex
turned a discovery failure into a green check across all six kinds at once. That
flag has since been removed from `backend/package.json`, so an empty match now
exits non-zero and fails the job, and
`backend/src/common/jest-config.guard.spec.ts` fails if the flag reappears on
any tracked surface that can start a runner -- manifest, runner config,
workflow, shell script or Dockerfile -- in every spelling the runners accept. What is still owed is the weaker guard against a regex that matches *some*
suites but silently drops a class: that guard asserts every tracked suite under
`backend/test/integration/` is discoverable by `test/jest-integration.json`, the
config `test:integration` selects (no CLI path filter is left outside the
model), but nothing asserts what the runner executed.
`docs/release-integrity.md` REL-001 and REL-002 cover the history and the
consequence, which is a verification one, not merely CI hygiene.

## 5. Known-wrong tests

A green test is evidence only for the behaviour it asserts. If the assertion
encodes the defect, the test is a regression protector for the wrong outcome --
and it is worse than no test, because it will be cited as coverage.

```text
VER-004
A test that asserts current behaviour without a reason to believe it correct is
not coverage. When an invariant is found violated, search the suites for tests
asserting the violation and correct them in the same change -- they are why the
defect survived.
```

### Located in the current suites -- all since corrected

Four known-wrong tests were found here and have since been corrected, in the same
work that moved their invariants to `enforced` (or, for the loan ones, to
`partial`). They are recorded rather than deleted, because the rule they
illustrate (VER-004) is the point, and a reader should be able to confirm the
correction rather than take it on trust.

| Test | Asserted (now corrected) | Was protecting |
| --- | --- | --- |
| `backend/src/scheduled-transactions/scheduled-transaction-loan.service.spec.ts` | That the loan recalculation **rewrites** a template it cannot account for. Two of these asserted the rewrite for a template carrying an unmanaged line, which leaves the parent unequal to the sum of its children -- so the posting path's exact-4dp validator refuses every occurrence and the schedule stops posting silently. They now assert the decline. | INV-LOAN-HISTORY-001 |
| `frontend/src/components/reports/LoanAmortizationReport.test.tsx` | That the account picker **disappears** when one loan's data fails to load (`queryByText('Select Loan')).not.toBeInTheDocument()`). The selection is persisted, so replacing the whole report restores that loan's error on every visit with no in-page way to choose another account. It now asserts the schedule is withheld and the picker stays. | INV-LOAN-HISTORY-001 |
| `backend/src/net-worth/net-worth.service.spec.ts` | Additive stock-split replay (`... + SPLIT 90 = 180 shares`). The suite now applies the **multiplicative** rule -- a 2-for-1 split multiplies the position (50 shares -> 100), and the comment records that the old additive fixture was replaced. | INV-HOLDING-002 |
| `frontend/src/components/settings/BackupRestoreSection.test.tsx`, `frontend/src/components/settings/DangerZoneSection.test.tsx`, `backend/src/users/users.service.spec.ts`, `backend/src/backup/backup.service.spec.ts` | `oidcIdToken: 'oidc-session-confirmed'` accepted as proof. The suites now send the real signed reauth artifact and **reject** the sentinel (and any non-empty string); the literal survives only in comments describing the old defect. | INV-AUTH-003 |

The AUTH-003 case is the clearest of the category: the sentinel was asserted on
both sides, so the tests did not merely tolerate the defect -- they specified it,
and a real OIDC round trip could not land until they changed.

The two LOAN-HISTORY cases are the youngest, and both were written by the same
work that then had to correct them -- which is the honest version of how this
category arises. Neither was careless: each asserted, precisely, what the code
did one commit earlier. That is exactly VER-004's warning, and the reason the
rule is "search the suites when an invariant is found violated" rather than
"trust that a green suite means the invariant holds".

The HOLDING-002 case is the more instructive one. It read as a careful test: five
actions, three months, arithmetic worked out in a comment -- and the arithmetic
was simply the wrong rule, applied consistently, which a reviewer checking code
against test would have found to match.

### Reported but not located

The audit that prompted this document also reported tests asserting a missing
exchange rate as 1:1, an overwritten scheduled override price, a failed logout
presented as successful, and unsafe backup naming expectations. **Searching the
current suites did not find them.** Each is one of three things, and they are
worth distinguishing before acting:

- already corrected on `main` since the audit -- the backup-naming case is
  probably this, since per-user sharding landed and the remaining filename
  assertions are about the filename, which is correct; the sharding is in the
  directory;
- present but not matched by the searches used;
- or never precisely located by the audit either.

They are recorded here as unconfirmed rather than dropped, because a reader
closing INV-FX-001 or INV-OCCURRENCE-002 should search once more before assuming
no test stands in the way. They are deliberately not in the table above: a
citation that cannot be checked is the thing this document exists to discourage.

Per `AGENTS.md`, each corrected unit test needs a production-boundary
companion wherever the defect depends on PostgreSQL, multiple processes,
providers or browser state. Correcting the assertion alone leaves the class open.

## 6. A green suite after a behaviour change is a finding

Restating `docs/financial-calculation-contract.md` section 8.1 because it is the
rule most often skipped: if you changed what the code produces and nothing
failed, either the change is a no-op or the suite had no case for it. Say which
in the change description, and if it is the second, add the case in the same
commit.

### The load-bearing source scans now exist

Section 3 marks a source scan as load-bearing for INV-FX-001, INV-HOLDING-002,
INV-PROFILE-001, INV-CURRENCY-001 and INV-CACHE-001. Each was owed when this
document was first written; each is now written, in the pattern of
`frontend/src/test/ui-conventions.test.ts`, alongside the fix to the invariant it
scans:

| Scan | Fails on | File |
| --- | --- | --- |
| FX fallback | a `: 1` else-branch beside a rate lookup, or `?? amount` beside a conversion | `backend/src/common/fx-fallback.guard.spec.ts` |
| Share replay | a `SPLIT` case outside the single shared reducer | `backend/src/securities/investment-replay.guard.spec.ts` |
| Profile response | an entity column absent from the response allowlist | `backend/src/users/user-profile.spec.ts` |
| Currency references | an FK to `currency_code` in `schema.sql` that the in-use check does not cover | `backend/src/currencies/currency-references.spec.ts` |
| Cache families | a cache prefix in `src/` that declares itself neither transaction-derived nor reference data | `frontend/src/lib/cache-prefix-classification.guard.test.ts` |
| Category classification | a writer of `budget_mark` or `tax_treatment` with no fit check (INV-CATEGORY-005), a path that nulls a tax column on untick (INV-CATEGORY-008), a second computation of a budget line's effective group (INV-CATEGORY-010) | `backend/src/common/category-classification.guard.spec.ts` |

Each had to be born with the fix rather than alone: a guard introduced against
still-broken code either breaks the suite or needs a baseline-exception list,
which is a decision about how much known-wrong code to bless. They landed the
right way -- with the fix, so no exception list -- which is why INV-FX-001 and
INV-HOLDING-002 are no longer guarded only by prose.

The corollary for this document: a test you have never seen fail protects
nothing. When adding a required test from section 3, run it against the
unfixed code first and confirm it fails for the right reason.

## 7. Running the suites so a green branch does not read as red

CI runs in UTC with one Playwright worker; a local run does neither, and both
differences produce failures that look like regressions and are not.

A container image CI pulls (a workflow's `image:`, the compose file CI runs,
a script's `*_IMAGE=` default, a Dockerfile's `FROM`) comes from Google's mirror
of the Docker Official Images, `mirror.gcr.io/library/<name>:<tag>` (the same
content and digests as Docker Hub), from `ghcr.io`, or -- for an image only
Microsoft publishes, the Playwright image `scripts/e2e-playwright.sh` runs the E2E
suites in -- from `mcr.microsoft.com`, which is not Docker Hub and needs no login;
never from Docker Hub: an
anonymous Docker Hub pull from a shared runner IP is rate-limited, and the login
that avoids it needs `DOCKERHUB_*` secrets a fork's repository does not have, so
the job fails before its own step runs (the schema-drift job did, with "Username
and password required"). `backend/src/common/ci-images.guard.spec.ts` scans the
workflows, `docker-compose.e2e.yml`, `scripts/*.sh` and every `FROM` in a
tracked Dockerfile (CI builds those images for the E2E, Lighthouse and ZAP jobs),
and fails a workflow that still reads `DOCKERHUB_*` secrets: no job needs that
login. `.hadolint.yaml` trusts `mirror.gcr.io` and `ghcr.io`, the registries
the Dockerfiles use. A tag alone is a name, not content, so the same files are
also scanned by `backend/src/common/image-digest-pin.guard.spec.ts`, which
fails a `mirror.gcr.io` or `mcr.microsoft.com` reference with no `@sha256:`
digest and keeps `docs/container-images.md`'s digest map from drifting from
the references in either direction. Not the ECR Public
mirror (`public.ecr.aws`): its anonymous pulls carry a data limit per source
IP, which GitHub's shared runners exhaust, and the E2E build failed with
"toomanyrequests: Data limit exceeded". A registry can still answer a burst of
pulls with a 429, so a job
that starts a compose stack runs `scripts/pull-ci-images.sh` first: one image at
a time, with a back-off, never compose's parallel pull.

- `TZ=UTC npm run test:unit` matches CI. Some tests read `new Date()` and count
  completed periods against fixtures; under another offset they land on the wrong
  side of a boundary. `insights-aggregator.service.spec.ts` and
  `net-worth.service.spec.ts` are the ones that bite.
- `npm test` in `backend/` runs `test:unit && test:integration` -- the two CI
  commands above, in that order, never concurrently. The integration suites share
  one `monize_test` and rebuild its schema (`synchronize` + `dropSchema`), so a
  second Jest worker is a race rather than a speedup: the parallel config pins
  `roots: ["<rootDir>/src"]` and `test/jest-integration.json` pins `maxWorkers: 1`, both
  asserted by `backend/src/common/jest-config.guard.spec.ts`. The default command
  therefore needs a reachable PostgreSQL; `npm run test:unit` is the offline path.
- `npm run test:changed` (backend and frontend) is the loop for an agent or a
  developer between commits: the tests related to files changed since
  `origin/main`, plus every guard test, with only failures printed and no
  coverage. Guards are always added because they scan source text and so never
  appear in an import graph. It selects from `git`, so a new file needs
  `git add -N` first (the backend script; the frontend script also reads
  untracked files). It does not run the integration specs, and it proves no
  coverage threshold, because a threshold over a subset means nothing. The full
  `test:cov` gate stays CI's, which runs it before merge. The rule is held by
  `backend/src/common/test-changed.guard.spec.ts`.
- The E2E suite runs `fullyParallel` (two workers in CI, half the cores
  locally): every test registers its own user, and
  `e2e/tests/zz-danger-zone.spec.ts` deletes only that user, so no test depends
  on another's order.
- `scripts/verify-schema.sh` reproduces the drift job locally and needs only
  Docker.

Believing an unqualified local failure means chasing a bug that does not exist.
A guard that walks the tree with `git ls-files` cannot see an untracked file;
`docs/guard-tests.md` has that and the other guard-authoring rules.

## 8. Definition of done

For a change that touches an invariant:

1. the invariant IDs are named in the pull request;
2. each required test from section 3 is added, or an existing one is cited by
   path and test name;
3. the load-bearing kind (bold in the matrix) is present, not substituted with a
   mock;
4. each new test was seen to fail against the unfixed code;
5. any test asserting the old, wrong behaviour is corrected in the same change;
6. the CI job from section 4 that enforces it is named;
7. the invariant's status in `docs/system-invariants.md` is updated, and the
   citation of the violation deleted if it no longer exists.

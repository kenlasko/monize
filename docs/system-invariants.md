# System Invariants

The conditions that must hold regardless of which controller, service, cron,
importer, provider or form is involved. An invariant here is a claim about the
system as a whole, so it cannot be satisfied by one call site behaving
correctly -- which is the failure mode this catalog exists to prevent. Several
of the entries below were broken by a change that was locally reasonable and
globally wrong, and the reviewer had no document to check it against.

**Status is stated honestly.** An invariant marked `enforced` has a mechanism
named in its entry. One marked `unenforced` describes a condition the system
currently violates, with the violation cited. This catalog is not a description
of the code; it is the target the code is measured against, and the gap is the
useful part. Nothing here is closed by editing this file.

How the statuses are used:

| Status | Meaning |
| --- | --- |
| `enforced` | A named mechanism makes the violation fail. Cite it in reviews. |
| `partial` | Some paths enforce it, others do not. The unenforced paths are listed. |
| `unenforced` | The system can violate this today. |

## Field template

Each entry carries these fields. Where a field says `--`, it is genuinely not
applicable, not merely unknown.

```text
Statement           what must always be true
Source of truth     the row, ledger, provider object or job state that decides
Enforcement         constraint, index, lock, CAS, claim, allowlist, or "none"
Concurrency scope   account, user, holding, occurrence, token, provider key, global
Retry semantics     which retries are safe, and what prevents duplication
Crash semantics     expected state before commit, after commit, mid-finalization
Failure response    409, 404, null, reconcile, refuse, partial
Required tests      per docs/verification-contract.md
Status              enforced | partial | unenforced
```

Two fields a reader might expect are deliberately absent. **CI owner** lives in
`docs/verification-contract.md` section 4 instead, so the job names appear once
rather than in thirty entries that would drift independently of the workflow.
**Subsystem owner** is omitted because this project does not have per-subsystem
owners; adding a column that would read "maintainer" throughout would be
ceremony. Reinstate either the moment it would carry real information.

An entry states only what has been checked. Where a field would require a claim
that was not verified against the source, it says so in the field rather than
guessing. Several entries also name a gold-standard test still owed (a
two-connection race, a two-instance cron) even where the mechanism is enforced:
the mechanism is cited as present, and the missing proof is stated rather than
implied.

## Index

| ID | Invariant | Status |
| --- | --- | --- |
| INV-IMPORT-001 | At most one pending or running MNY or KMY import per user | enforced |
| INV-IMPORT-002 | A retry never double-imports | partial |
| INV-IMPORT-003 | A category collision does not abort an import | enforced |
| INV-IMPORT-004 | A possible duplicate is never written without the person's decision | enforced |
| INV-IMPORT-005 | A KMyMoney transaction is written at most once per sync file | partial |
| INV-IMPORT-006 | A KMyMoney sync never overwrites a Monize change | partial |
| INV-IMPORT-007 | An import never invents a tax meaning it cannot resolve | enforced |
| INV-IMPORT-008 | An MNY or KMY import is verified against the file's own figures, never its own mapped rows | partial |
| INV-IMPORT-009 | An OFX statement is imported into an account in its own currency, apart from other bank accounts, unless the person confirms it | enforced |
| INV-BANKSYNC-001 | A bank transaction is imported into a Monize account at most once | partial |
| INV-BANKSYNC-002 | Bank sync provider secrets never leave the server | enforced |
| INV-BANKSYNC-003 | A synced row is written in the Monize account's currency or not at all | enforced |
| INV-BANKSYNC-004 | Nothing imports a bank account awaiting its first preview except the confirmed single-account sync | enforced |
| INV-API-001 | An API create carrying an `externalId` produces at most one row per account and key | partial |
| INV-BALANCE-001 | `current_balance` equals opening balance plus included ledger rows | enforced |
| INV-HOLDING-001 | A holding equals a deterministic replay of the investment ledger | enforced |
| INV-HOLDING-002 | Every view replays the ledger the same way | enforced |
| INV-HOLDING-003 | A deactivated security's investment ledger does not change | enforced |
| INV-HOLDING-004 | A security's split history changes no holding, balance or cost basis | enforced |
| INV-HOLDING-005 | A cost basis adjustment moves the basis and nothing else | enforced |
| INV-OPTION-001 | A traded option trade moves cash, units and basis exactly as its base action | enforced |
| INV-OPTION-002 | An option's expiry closes exactly the position open before it, at zero, moving no cash | enforced |
| INV-OPTION-003 | An exercise or assignment is two linked rows written, edited and deleted together, and realizes nothing on the option | enforced |
| INV-OPTION-004 | A stock leg's basis adjustment always equals what its option leg relieved | enforced |
| INV-OPTION-005 | An employee stock option moves no cash, no shares and no value into any total | enforced |
| INV-TRANSFER-001 | A transfer's two legs share the VOID boundary and one balance decision | enforced |
| INV-ACCOUNTDELETE-001 | An account delete refuses rather than takes a ledger row or a schedule naming the account with it | partial |
| INV-SPLITFX-001 | A cross-currency split transfer line credits its stated received amount at the implied rate, or the market conversion | enforced |
| INV-SPLITFX-002 | A split line's recorded received amount survives every rewrite that does not change the line | enforced |
| INV-SPLITFX-003 | Only the owner's read carries a split line's counterpart | enforced |
| INV-SCHEDSPLITFX-001 | A posted occurrence's cross-currency transfer line credits the received amount stated for it, else the market conversion | enforced |
| INV-SCHEDSPLITFX-002 | An override line's received amount belongs to the currency pair the server stored with it | enforced |
| INV-SCHEDSPLITFX-003 | An occurrence's transfer line reports its applicable received amount, and no surface derives one | enforced |
| INV-REGISTER-001 | A row's running balance is the same figure whichever way the date register runs, and no balance is shown under any other order | enforced |
| INV-REGISTER-002 | A select-all bulk update or delete never reaches a row the register hid under the same filters, and is confirmed at the count it acts on | enforced |
| INV-REDEEM-001 | A redemption's accrued interest moves cash once and is income once | enforced |
| INV-RECONCILE-001 | While the strict lock is on, a reconciled transaction is not altered | enforced |
| INV-DELEGATION-001 | A grantee's write is authorized in the transaction that writes it, and a revoke is final | enforced |
| INV-DELEGATION-002 | A linked investment half joins a figure only when the reader may open that account | partial |
| INV-FX-001 | An unavailable rate never becomes 1:1, a rate from after the date, or an unboundedly old one | partial |
| INV-FX-002 | A row that carries its own exchange rate is converted at that rate on every surface | enforced |
| INV-FX-003 | A currency pair is stored in one orientation | partial |
| INV-FX-004 | A user-supplied rate never replaces a global exchange-rate observation | enforced |
| INV-FX-005 | A provider-written rate names its provider, every provider question goes through the chain, and an outage is never remembered as an empty answer | enforced |
| INV-FX-006 | Whether an amount is provisional is read from `amount_is_provisional` and nowhere else | enforced |
| INV-FX-007 | No request body sets or edits `amount_is_provisional`, and no edit of a description, memo, payee, category, tags or status changes it | enforced |
| INV-FX-008 | A provisional leg is a transfer leg: a path that ends its life as one clears the flag | enforced |
| INV-FX-009 | A figure that sums a provisional amount reports a provisional count above zero on the same response | enforced |
| INV-FX-010 | Confirming replaces the estimate and moves the balance by the difference in the same transaction; the confirm action moves nothing | enforced |
| INV-FX-011 | Undo restores `amount_is_provisional` with the row | enforced |
| INV-CRYPTO-001 | An account's type and its currency's kind agree: a crypto wallet holds a coin, every other account and every security a fiat currency | partial |
| INV-CRYPTO-002 | A pair with a coin on either side is priced only by the crypto provider, through the coin's Yahoo pair, and that provider prices nothing else | enforced |
| INV-MONEY-001 | An amount in an account's currency is stored and rounded at that currency's money precision: never more places than it carries, never fewer | enforced |
| INV-TRADE-001 | The executed total is the fact; the per-share price is derived from it | enforced |
| INV-PRICE-001 | A stored price is in the currency the security is recorded in | partial |
| INV-PRICE-002 | A converted price uses the rate for its own date and says it was converted | enforced |
| INV-PORTRESULT-001 | A period change is not a return: value change, external flows and investment result are three figures | enforced |
| INV-PORTRESULT-002 | Cash is not an investment: the invested part's P&L and TWR exclude deposits, withdrawals and idle cash | enforced |
| INV-PORTCHART-001 | A portfolio chart opens and closes on the closes its figures are measured between | enforced |
| INV-PORTTWR-001 | The portfolio's time-weighted return series ends on the period result's figure and is withheld where that figure is | enforced |
| INV-INTRADAY-001 | An intraday bar is valued at its own day's positions, and a finished session closes on the daily series' figure | enforced |
| INV-REPORT-001 | A report's account scope is investment linkage, not account type | enforced |
| INV-REPORT-002 | A chart's down-sampling never reaches a count, a total or an export | enforced |
| INV-REPORT-003 | A transfer leg appears in a report only as a named flow, never inside income, expenses or net | enforced |
| INV-REPORT-004 | A category's cost is its signed sum within the category, on every report surface | enforced |
| INV-REPORT-005 | A report figure is rounded once, from its own components: no part enters a total as its rounded reading | enforced |
| INV-REPORT-006 | A split line reads as the whole row it stands for: a transfer line is a leg, and a tag filter counts it once | enforced |
| INV-REPORT-007 | A liability-type account in credit is held, not owed, on every assets / liabilities split | enforced |
| INV-REPORT-008 | A pivot table counts a posting once in every total, however many headers it sits under | enforced |
| INV-SANKEY-001 | The Cash Flow Sankey closes: income + inflows + deficit = expenses + outflows + unspent | enforced |
| INV-SANKEY-002 | A Sankey transfer leg is counted at most once, by its own account's scope and its counterpart's class | enforced |
| INV-SANKEY-003 | Investment linkage and VOID are excluded on every Sankey branch | enforced |
| INV-SANKEY-004 | A Sankey total carries a value only when every link converted | enforced |
| INV-SANKEY-005 | The Sankey's "Other" merge never reaches a figure | enforced |
| INV-LOAN-001 | A recurring overpayment's cadence is a calendar, not a payment interval | enforced |
| INV-LOAN-002 | A schedule truncated by the projection horizon yields no lifetime total | enforced |
| INV-LOAN-003 | One named compounding convention, from preview to projection to displayed EAR | enforced |
| INV-LOAN-004 | The final payment is the residual payoff, not another installment | enforced |
| INV-LOAN-005 | The first payment date is payment number 1 | enforced |
| INV-LOAN-006 | A scheduled loan installment prices the ledger debt, the rate, and the remaining count through its own due date | enforced |
| INV-LOAN-007 | One amortization method per mortgage type, from preview to pricing to projection | enforced |
| INV-LOAN-008 | One settlement per scheduled occurrence, and the claim commits with the split | enforced |
| INV-LOAN-009 | An annuity installment's payment is the one stated for its own due date | enforced |
| INV-LOAN-010 | A loan's interest category and its managed payment template's interest line change together | enforced |
| INV-LOAN-011 | A mortgage fee line is priced from its own terms at the installment's date, and the bill is the loan portion plus its fee lines | enforced |
| INV-LOAN-HISTORY-001 | Historical loan interest counted as paid is ledger-backed | partial |
| INV-BOND-001 | A bond's published terms, period rates, instruments and programs are immutable | enforced |
| INV-BOND-002 | A missing bond rate is unknown, never substituted | enforced |
| INV-BOND-003 | Bond money is exact until the issue document rounds it | enforced |
| INV-BOND-004 | Known and projected bond values never mix | enforced |
| INV-BOND-005 | A linked security's automatic price comes only from the bond engine, and only for series priced by their terms; the engine replaces every non-manual row and never a manual one | enforced |
| INV-BOND-006 | Bond terms enter the catalog only from an adapter's fetch of its official source or an administrator's manual entry on the adapter's template; a person who is not an administrator supplies only a country and a series code | enforced |
| INV-BOND-007 | A program-linked security's acquisitions with a date of their own are inferred, TRANSFER_IN and ADD_SHARES name their series, a removal the account cannot cover is refused at write time, and an import may store NULL which the lots name | enforced |
| INV-INTEREST-001 | Interest may name any security (not only a bond), and interest with no security stays account-level | partial |
| INV-BOND-008 | No country's bond data (series, terms version, benchmark observation) is fetched or stored without a person's action | enforced |
| INV-BOND-009 | A bond redemption's cash splits into returned principal and interest, never into a capital gain | enforced |
| INV-BOND-010 | A bond-linked holding's current value is its own account's lots' value, never quantity times the security's blended price | partial |
| INV-BONDNOTIFY-001 | The bond notification producer reads stored terms, observations and the ledger, fetches nothing and writes nothing but notification rows | enforced |
| INV-BONDNOTIFY-002 | Each bond notification event has one row per person: a re-run, a second replica or a restart raises nothing new, and a state-keyed event is raised once while its state lasts | enforced |
| INV-BONDNOTIFY-003 | Every amount, rate and date in a bond notification is the engine's | enforced |
| INV-BONDNOTIFY-004 | A bond amount the engine cannot work out is null in a notification and its copy says it is not known and why, never zero | enforced |
| INV-BONDNOTIFY-005 | The bond notification producer names no country, program, publisher or benchmark | enforced |
| INV-OCCURRENCE-001 | One scheduled occurrence has at most one financial effect | enforced |
| INV-OCCURRENCE-002 | A stored override price survives reopening | enforced |
| INV-OCCURRENCE-003 | Every surface reports the effective occurrence: its current amount and currency, its direction, on the date it falls | enforced |
| INV-OCCURRENCE-004 | An estimated schedule's occurrence is its month's history estimate unless an override states its amount, and is auto-posted only when that override states its amount and opts in | partial |
| INV-PAYROLL-001 | A payroll deduction rule never writes a ledger row; changing one changes no posted transaction | enforced |
| INV-PAYROLL-002 | The cap on a deduction line is decided under the posting lock from the ledger as it stands | enforced |
| INV-PAYROLL-003 | The posting and the projection reduce a line by one definition over the server's own figures | enforced |
| INV-PAYROLL-004 | A rule's reset reminder is raised once per reset date, however many replicas or days are in the window | enforced |
| INV-RETIRE-001 | A retirement plan never writes a ledger row; creating, changing or deleting one changes no posted transaction | enforced |
| INV-RETIRE-002 | A ledger row counts at most once in the retirement plans: in one plan, one contribution kind and one plan year | enforced |
| INV-RETIRE-003 | A retirement plan's contribution windows are contiguous and never overlap | enforced |
| INV-RETIRE-004 | The retirement plans page and the Tax Summary read a kind's rows for a year through one function | enforced |
| INV-RETIRE-005 | A ledger row counted by a retirement plan's kind that has a tax treatment is in no category's Tax Summary figure, in any tax year | enforced |
| INV-RETIRE-006 | A retirement plan figure that cannot be known reads as unknown with its reason, never as zero or as room | enforced |
| INV-CLAIM-001 | An emergency-access claim token is consumed exactly once | enforced |
| INV-AUTH-001 | A refresh token rotates once, or the family is revoked | enforced |
| INV-AUTH-002 | A failed-login counter records every failure | enforced |
| INV-AUTH-003 | A destructive OIDC action requires a provider round trip | enforced |
| INV-AUTH-004 | A logout reports only what it achieved | enforced |
| INV-AUTH-005 | A replaced password ends every credential issued on the old one | enforced |
| INV-AUTH-006 | A personal access token reaches only opted-in routes, with the scope the request needs | enforced |
| INV-ACTIVITY-001 | Activity is attributed to whoever acted, not to whoever was acted for | enforced |
| INV-PROFILE-001 | A user-profile response is an allowlist | enforced |
| INV-DISPLAY-001 | A figure addressed to a person is rendered in that person's number locale | partial |
| INV-DISPLAY-002 | A partial figure is relabelled where it is shown: a scalar total is null with its known subtotal named, a series point is plotted as unknown | partial |
| INV-MCP-001 | Identity comes from the credential on the request | enforced |
| INV-MCP-002 | An MCP request is answered by the MCP transport, never by the app shell | enforced |
| INV-MCP-003 | A write confirmation is bound to one credential and one change | enforced |
| INV-MCP-004 | A write happens only on the round a human answered | enforced |
| INV-MCP-005 | A deletion or multi-row write over MCP needs a human's answer; a write nobody answered for is logged | partial |
| INV-CURRENCY-001 | A shared currency is deleted only by its creator, on a global count; a user's action never creates or leaves one offered to every user | partial |
| SE-001 | Accepted shares and contributions conserve the entry total | enforced |
| SE-002 | An invitation claims a participant without replacing their history | enforced |
| SE-003 | Group membership grants no private ledger access | enforced |
| SE-004 | A matched bank fact has one lasting ledger effect | enforced |
| SE-005 | Own consumption is a cost and repayment is a transfer | enforced |
| SE-006 | A peer edit waits for the private ledger owner’s review | enforced |
| SE-007 | An incomplete journal does not produce settlement instructions | enforced |
| SE-008 | A refused shared command leaves no financial writes | enforced |
| SE-009 | Shared financial changes retain their accepted inputs and history | enforced |
| SE-010 | A restored shared snapshot is separate from the live group | enforced |
| SE-011 | Group documents expose only explicitly published files | enforced |
| SE-012 | Reopening or cancelling a split preserves accepted allocations | enforced |
| SE-013 | Linking or unlinking a transaction changes neither record | enforced |
| SE-014 | A transaction is linked to at most one shared entry, always its owner's | enforced |
| SE-015 | A link is visible only to the person who made it | enforced |
| INV-ATTACHMENT-001 | Available metadata resolves to committed bytes | enforced |
| INV-ATTACHMENT-002 | A scanned document and its original are one attachment | enforced |
| INV-ATTACHMENT-003 | An attachment's bytes are read from the backend that holds them, and a provider switch moves them | enforced |
| INV-SHARE-001 | A shared file reaches the server only through an endpoint that already existed | enforced |
| INV-SHARE-002 | Nothing is imported, attached or saved from a share without an explicit action | enforced |
| INV-SHARE-003 | The share stash holds only files within the declared limits, and outlives neither its lifetime nor the session | enforced |
| INV-SHARE-004 | A share always lands on a Monize page that explains what happened | enforced |
| INV-SHARE-005 | A stashed share belongs to one account, and no other account can see it | enforced |
| INV-BACKUP-001 | A backup file is complete, verified and owner-namespaced | enforced |
| INV-BACKUP-002 | An artifact is encrypted before it leaves the machine | enforced |
| INV-BACKUP-003 | A complete local copy exists before any off-machine copy | enforced |
| INV-BACKUP-004 | The application can add an off-machine copy and never delete or overwrite one | partial |
| INV-BACKUP-005 | An off-machine copy is verified before it is recorded as done, and a claim nobody finishes is reclaimed | partial |
| INV-BACKUP-006 | An artifact is published whole or not at all, on every storage target | partial |
| INV-BACKUP-007 | The automatic backup store and the off-machine destination are two places | enforced |
| INV-BACKUP-008 | The server stores nothing that decrypts to a user's password | partial |
| INV-BACKUP-009 | A restore writes only the restoring user's rows, and every reference it writes names a row of the same file | enforced |
| INV-BACKUP-010 | A restore's outcome outlives its request, and one user runs one restore at a time | enforced |
| INV-PUSH-001 | A push subscription belongs to the authenticated caller, and no request touches another account's device | enforced |
| INV-PUSH-002 | The VAPID private key never leaves the server, and is never stored unencrypted | enforced |
| INV-PUSH-006 | A push channel is offered only while its key pair can actually be used | enforced |
| INV-PUSH-003 | A key rotation retires every subscription minted under the superseded pair | enforced |
| INV-PUSH-004 | A push failure never rolls back what produced it, and a dead subscription stops being attempted | enforced |
| INV-PUSH-005 | A push subscription is instance-bound state, never portable backup data | enforced |
| INV-PUSH-007 | UnifiedPush is delivered by the one Web Push sender; no second transport importer exists | enforced |
| INV-PUSH-008 | A subscription's transport gates its delivery: the `push` and `unifiedpush` channels reach only their own wire's devices | enforced |
| INV-PUSH-009 | A channel a category does not expose is forced off at resolution, whatever the stored row says | enforced |
| INV-PUSH-010 | A UnifiedPush endpoint is validated as a server-outbound URL, and its transport is bounded to one list held equal across DTO, schema and client | enforced |
| INV-PUSH-011 | A held device receives nothing until its own account resumes it | enforced |
| INV-CRON-001 | One logical cron effect per schedule tick, across replicas | partial |
| INV-PROVIDER-001 | An unreachable provider stops being called, and produces at most one alert pair per outage | enforced |
| INV-ALERT-001 | A system alert row lands at most once per (recipient, dedupe key), and only the insert winner emails | enforced |
| INV-NOTIFY-001 | Producers use NotificationService.create; restore shares its field bounds through boundRestoredNotification | enforced |
| INV-DISPATCH-001 | The dispatch seam never writes a notification row itself; `create` stays the sole writer | enforced |
| INV-DISPATCH-002 | The in-app row is written for every `notify`, whatever the matrix or the throttle says | enforced |
| INV-DISPATCH-003 | The throttle gates only the notification-mode fan-out, never the in-app row or a report, and never an escalation | enforced |
| INV-DISPATCH-004 | A failed push or email never rolls back, or surfaces through, the notification it is about | enforced |
| INV-PORTMOVE-007 | A portfolio movement's external flow is converted at the date each amount crossed the boundary | enforced |
| INV-PORTMOVE-008 | A late close restates a portfolio movement's baseline instead of being booked as the period's move, and a carried close never withholds it | enforced |
| INV-RLS-001 | Enforced mode refuses to run on a role that can bypass RLS | enforced |
| INV-CACHE-001 | A money-moving write invalidates every derived cache | enforced |
| INV-DAYNOTE-001 | A calendar date is covered by at most one of a user's notes, and a save never reads first | enforced |
| INV-PAYEE-001 | A contact lookup never overwrites a value the user entered, and the automatic one runs at most once per payee | enforced |
| INV-PAYEE-002 | Google Places requests in one Pacific calendar month never exceed the cap for the key's owner | enforced |
| INV-PAYEE-003 | A payee merge moves every reference to the payee it deletes; nothing is cleared by the delete | enforced |
| INV-RELEASE-001 | The tested, imaged and tagged revisions are one revision | partial |
| INV-MIGRATION-001 | Migrations apply in numeric prefix order, and a new migration's prefix cannot collide | enforced |
| INV-HA-001 | A replica serves traffic only while what it shares with the others is reachable | partial |
| INV-HA-002 | An authentication attempt budget is one number per deployment, not per process | enforced |
| INV-HA-003 | A single-use artifact is consumed at most once across every replica | enforced |
| INV-HA-004 | One deployment publishes one OIDC signing key set, stable across restarts | enforced |
| INV-HA-005 | A relay prompt is claimed by exactly one agent poll of the credential serving the chat, and answered at most once, by that credential | enforced |
| INV-CATEGORY-001 | A Transfer category is held only by a transfer row: no ordinary row, split category line, scheduled category row or override of one holds one | enforced |
| INV-CATEGORY-002 | A category write on a transfer sets both of its legs, the writer's leg only across two owners | enforced |
| INV-CATEGORY-003 | A category's type is its parent's, and `category_type` is the only statement of it | partial |
| INV-CATEGORY-004 | An expense is a category of type expense, never one that is merely not income | enforced |
| INV-CATEGORY-005 | A category's budget mark and tax treatment fit its type | enforced |
| INV-CATEGORY-006 | A category's tax lines each belong to their tax form | enforced |
| INV-CATEGORY-007 | A tax percentage exists only on a deductible or credit treatment | enforced |
| INV-CATEGORY-008 | Unticking Include on Tax Reports keeps the tax settings | enforced |
| INV-CATEGORY-009 | An abbreviation names one category of its owner | enforced |
| INV-CATEGORY-010 | A budget line's effective group is computed in one place | enforced |
| INV-CATEGORY-011 | Groups, forms and lines are the ledger owner's reference data, read by a joint grantee | enforced |
| INV-TAXSUM-001 | The Tax Summary counts a transfer once, on its outgoing leg, and only under a tax-included category; a deductible or credit one only into a tax-advantaged account | enforced |
| INV-CHARGE-001 | `commission` equals the sum of the row's charge lines, and only an action that takes lines owns any | enforced |
| INV-CHARGE-002 | A cash distribution's total and deposit are its gross less its charges; its reported income is the gross and a return counts the net | enforced |
| INV-CHARGE-003 | Charge lines and the income category are accepted or refused per action on every entry point, and a legacy `commission` never guesses between lines | enforced |
| INV-CHARGE-004 | A charge line holds an expense category and a distribution an income category | enforced |
| INV-CHARGE-005 | An investment row's categories reach a category figure through one shared query, and its linked cash row never does | enforced |
| INV-CHARGE-006 | A trading charge is in its category and inside the gain; a category changes no investment figure, and both sides say so | enforced |
| INV-RULE-001 | A transaction rule never changes the matched row's amount, account, date or status; the only balance it moves is a structural action's counterpart | enforced |
| INV-RULE-002 | A transaction rule applies inside the transaction that inserts the row, on every creation path | partial |
| INV-RULE-003 | The preview, the draft test and the commit of a transaction rule are one planner, and a run commits only the plan the person previewed | partial |
| INV-RULE-004 | A transaction rule is evaluated only for a row whose date is known and inside the rule's active window | partial |
| INV-RULE-005 | A rule pass that settles loan installments folds chronologically, and its preview and commit fold the same | enforced |
| INV-RECEIPT-001 | A receipt mailbox is read, never written | enforced |
| INV-RECEIPT-002 | A receipt email is stored once, and the poll cursor moves with the rows it covers | enforced |
| INV-RECEIPT-003 | A receipt changes the ledger only through the review card and the confirm path, and never moves money (a trade confirmation is INV-RECEIPT-008) | enforced |
| INV-RECEIPT-004 | A receipt mailbox connection reaches only a public address unless the owner is an admin or the operator allowed the host | enforced |
| INV-RECEIPT-005 | A mailbox password or OAuth token is encrypted at rest and never returned | enforced |
| INV-RECEIPT-006 | One poll per mailbox at a time across replicas | enforced |
| INV-RECEIPT-007 | An OAuth callback completes only the flow the same user started, once | enforced |
| INV-RECEIPT-008 | A trade confirmation creates an investment transaction only through the review card and the confirm path | enforced |
| INV-DELIVERY-001 | A delivery's status is the furthest of what its events count as (after an order was ready for pickup, picked up counts as collected, and so does delivered from six hours on), its time the earliest of that status, and a delivery with no events does not exist | enforced |
| INV-DELIVERY-002 | One stored email yields at most one delivery event | enforced |
| INV-DELIVERY-003 | Delivery tracking writes no ledger row and no transaction column | enforced |
| INV-DELIVERY-004 | An event is linked only to a transaction its owner owns, checked in the linking transaction before the write | enforced |
| INV-DELIVERY-005 | A dismissed or removed email event is never matched again automatically; only a person's Reprocess of that email revives it | enforced |
| INV-SEARCH-001 | A transaction search string has one door: one parser, one clause builder, escaped once | enforced |
| INV-SEARCH-002 | A single bare search term finds exactly what it found before the search syntax | enforced |
| INV-SEARCH-003 | Every term of a search holds on the row the query counts; every call site searches at split grain | enforced |
| INV-SEARCH-004 | Matching a search never multiplies a counted row | enforced |
| INV-SEARCH-005 | The assistant's totals and rows read the search string alike | enforced |
| INV-WTY-001 | A warranty never writes a ledger row, a balance or a holding | enforced |
| INV-WTY-002 | Every warranty status a surface prints is the server's, from one function | enforced |
| INV-WTY-003 | An attachment has exactly one transaction, warranty, shared-group, shared-entry, account or account-statement parent; a transaction's attachments include linked warranty documents through one fragment | enforced |
| INV-WTY-004 | Each warranty reminder threshold notifies once per (warranty, expiry date, threshold), across replicas | enforced |
| INV-WTY-005 | A warranty or claim write naming a row the caller does not own is refused before the write | enforced |
| INV-WTY-006 | A warranty import's preview and commit are one computation | enforced |
| INV-WTY-007 | A delegate never learns a transaction outside their readable accounts through a warranty | enforced |
| INV-STATEMENT-001 | An account has at most one statement per statement date, and finishing a reconciliation records it in the same transaction as the status writes | enforced |
| INV-BUDGET-001 | Every bucket figure is produced by one pure function | enforced |
| INV-BUDGET-002 | A line's bucket belongs to the line's own budget, and an income line has none | enforced |
| INV-BUDGET-003 | A closed period's bucket figures are frozen, and the next period's carry_in equals the closed period's carry_out | enforced |
| INV-BUDGET-004 | A row counts on at most one line of a budget: its own category's, else the nearest ancestor's that includes subcategories | enforced |
| INV-BUDGET-005 | The float line counts exactly the spending no other line of its budget counts | enforced |
| INV-BUDGET-006 | A budget has at most one float line, and it has no category, no transfer account and is not income | enforced |
| INV-BUDGET-007 | A line's plan for a month is its month amount when one is stored, else its amount, on every surface that reads it | enforced |
| INV-BUDGET-008 | A wizard draft creates at most one budget, and a refused request keeps the draft | enforced |
| SE-001 | Accepted contributions and shares conserve both currency totals | enforced |
| SE-002 | Joining preserves the existing participant's history | enforced |
| SE-003 | Group membership grants no private finance access | enforced |
| SE-004 | A matched bank fact has one lasting effect | enforced |
| SE-005 | Consumption and repayment have different ledger meanings | enforced |
| SE-006 | Peer edits await the ledger owner's review | enforced |
| SE-007 | Unknown inputs withhold settlement instructions | enforced |
| SE-008 | Refused financial commands leave no partial writes | enforced |
| SE-009 | Application edits retain their financial explanation | enforced |
| SE-010 | A user's restore creates an independent group snapshot | enforced |
| SE-011 | Shared documents require explicit publication and current access | enforced |
| SE-012 | Editing preserves accepted pennies until redistribution | enforced |
| SE-013 | A link to a shared entry is a reference and changes neither record | enforced |
| SE-014 | A transaction is linked to at most one shared entry, its owner's | enforced |
| SE-015 | A link is private to the person who made it | enforced |

## Imports

### INV-IMPORT-001 -- at most one pending or running MNY or KMY import per user

```text
Statement           For one user, at most one import job may be pending or running.
Source of truth     import_jobs.status
Enforcement         Partial unique index idx_import_jobs_one_active_per_user on
                    import_jobs(user_id) WHERE status IN ('pending','running'),
                    added by database/migrations/135_import_jobs_single_active.sql.
                    The service's hasActiveJob() pre-check is advisory only and
                    is commented as such; isActiveJobConflict() translates
                    SQLSTATE 23505 into the same 409.
Concurrency scope   per user
Retry semantics     A retry after failure is a new job row; safe.
Crash semantics     A crashed worker leaves status='running' with a stale
                    heartbeat; reapStaleJobs fails it retryably after 5 minutes.
Failure response    409 Conflict
Required tests      Two-connection: two concurrent starts, one winner. Present in
                    backend/test/integration/mny-import-job.integration.spec.ts
                    ("has exactly one winner when two starts race over the same
                    staged file", "has one winner across four concurrent starts",
                    "lets two users start imports concurrently").
Status              enforced
```

This is the reference implementation for the whole catalog. The migration's own
comment explains why the constraint rather than the check: the service counted
active jobs and inserted in a second transaction, so two overlapping starts both
saw zero, and because each parse pre-generates fresh transaction UUIDs nothing
downstream deduplicated the second run. With `wipeExistingData` both requests
could also reach the destructive wipe.

### INV-IMPORT-002 -- a retry never double-imports

```text
Statement           Retrying a failed import, starting a new one over the same
                    staged file, or importing a re-upload of the same bytes must
                    not insert a second copy of rows a previous attempt committed.
Source of truth     import_jobs.data_committed, import_jobs.content_sha256 and
                    import_jobs.attempt_token, written in writeAll's own transaction
Enforcement         A durable commit checkpoint claimed under an attempt fence.
                    import_jobs.data_committed (migration 140) is set by
                    markDataCommitted as the LAST statement of writeAll's
                    transaction (mny-import.service.ts, mny-import-job.service.ts),
                    a fenced compare-and-set WHERE status='running' AND
                    attempt_token=$n -- so a zero-row result throws and rolls the
                    rows back with it. attempt_token (migration 144) gives each
                    claim an identity a reaped-and-reclaimed job cannot forge, and
                    migration 145's reject_unfenced_import_checkpoint trigger
                    refuses a false->true data_committed on a non-running job from
                    either binary during a rolling deploy. fail() ANDs the caller's
                    retryable with data_committed = false and switches error_key to
                    mnyImportFailedAfterCommit on it; the reaper does the same with
                    mnyJobStalledAfterCommit; the job DTO carries dataCommitted and
                    the wizard's copy follows it. The same checkpoint statement
                    copies the staged file's sha256 into content_sha256, held by
                    the partial unique index idx_import_jobs_committed_content
                    (user_id, content_sha256) WHERE content_sha256 IS NOT NULL
                    (migration 20261022061534, schema.sql, ImportJob entity):
                    MnyImportJobService.create refuses a start over bytes a job of
                    this user holds, under LockScope.UserImport and before its row
                    is inserted, and the index makes a second commit of the same
                    bytes abort its import transaction (MnyAlreadyImportedError,
                    non-retryable). A start with wipeExistingData is exempt and
                    releases the keys after its wipe succeeded
                    (releaseCommittedContent).
Concurrency scope   per user, per attempt, per file content
Retry semantics     Safe. A failure inside writeAll rolled everything back; a
                    committed run is recognised by data_committed and refused a
                    replay; a new start over the same bytes is refused with a 409
                    naming the earlier import.
Crash semantics     A crash after writeAll commits leaves data_committed=true and
                    content_sha256 set, so the reaper finalizes rather than
                    re-runs and the next start over the file is refused; a crash
                    before it leaves nothing, since the checkpoint is the
                    transaction's last statement.
Failure response    reconcile -- finalize the committed run rather than replay it;
                    409 on a start over committed bytes.
Required tests      Failpoint present: backend/test/integration/mny-import-job.integration.spec.ts
                    commits writeAll then fails before terminal completion, retries,
                    and asserts the checkpoint is refused after a reap, the whole
                    transaction rolls back so nothing is doubled, a legacy
                    previous-release checkpoint is refused, and a retry claims a
                    fresh token while the stale worker is fenced; "a run that
                    committed before it failed" asserts the committed key and
                    retryable=false from fail() and the reaper on real rows, the
                    start-time refusal, and the index refusing a second commit with
                    its rows rolled back. mny-import.integration.spec.ts "a
                    committed import" runs the real job on sample-cd-redemption.mny
                    with a failpoint after the commit and asserts the balances stay
                    5000.00 / 4061.00 / 1000 shares across a second start and a
                    re-upload.
Status              partial
```

Residual (why `partial`): the key is the exact bytes. A Money file saved again
between two exports differs byte for byte and is not recognised, so its second
import still duplicates (no source-record key exists on an imported row, DR-S09-04).
A KMyMoney file with a file identity is keyed by its transactions instead
(INV-IMPORT-005): a re-saved file syncs, and a sync records no content hash;
a KMyMoney file without one still duplicates and is gated the next time
(`docs/specs/kmymoney-sync.md` 6.3);
a "delete my data" from Settings removes the rows but not the keys, so the file is
refused until the person imports it with "replace existing data"; and committed
jobs from before migration 20261022061534 are keyed only where their staged file
still existed when it ran. A post-commit failure is reported, not repaired: the
post-processing recompute it interrupted is not re-dispatched (maintainer decision
named in A26-H08).

This entry was itself marked `enforced` in an earlier revision on the strength of
a source comment ("The whole write is one transaction, so a failure leaves nothing
behind and Retry cannot double-import") that was true of `writeAll` alone and not
of the import, which was not finished when `writeAll` committed. It was marked
`enforced` a second time on the strength of the fence, which covered a retry of the
same job but not a new start over the same file: the 2026-10 audit (A26-H08) doubled
every balance through that path, behind copy that said "Nothing was saved". It
remains the catalog's cautionary tale that a status copied from a comment, or from
a mechanism that covers a narrower scope than the statement, is not a verified
status. `docs/concurrency-and-idempotency.md` CONC-007 is the rule that a
named mechanism has to cover the scope claimed; the "Deciding a worker is dead"
section of `docs/backend/cron-and-background-work.md` has the fence in full.

### INV-IMPORT-003 -- a category collision does not abort an import

```text
Statement           A category the import needs, created concurrently by the same
                    user, must not fail the import.
Source of truth     categories, UNIQUE(user_id, name, parent_id)
Enforcement         Every import path that creates a category inserts it with
                    INSERT ... ON CONFLICT DO NOTHING RETURNING id and adopts the
                    existing row when the insert loses:
                    insertCategoryIfAbsent (backend/src/import/insert-category-if-absent.ts)
                    from the MNY writer (writeCategories, writers/write-reference.ts)
                    and the QIF importer (ImportService.findOrCreateCategoryDef,
                    import.service.ts), and ImportEntityCreatorService's own
                    insertCategoryIfAbsent on the CSV path. The insert still waits
                    for a concurrent uncommitted insert of the same key; only the
                    abort is removed.
Concurrency scope   per user
Retry semantics     None needed: the import adopts the winner's row.
Failure response    The import continues with the category the other writer
                    created.
Required tests      Two-connection: backend/test/integration/import-category-collision.integration.spec.ts
                    holds an INSERT of "Auto:Fuel" open on a second connection,
                    runs the MNY writer and a QIF import that need it, commits,
                    and asserts both adopt that row.
Status              enforced
```

Residual: the constraint does not cover top-level categories (`parent_id` is NULL,
and NULL never equals NULL), so a top-level category created concurrently is not a
collision at all; the import does not abort, and two rows of that name can exist.
Closing it needs a `COALESCE`-style unique index, a separate schema proposal.
Payees carry no unique constraint, so a payee created concurrently cannot abort an
import either.

The conflict path re-reads the winner in a new statement rather than reusing the
pre-insert snapshot (`docs/financial-calculation-contract.md` section 6). This
entry named only `import.service.ts` while it was `unenforced`; the 2026-10 audit
(A26-L15) found the MNY writer had the same gap after the CSV path was fixed, so
the enforcement above lists every path.

### INV-IMPORT-004 -- a possible duplicate is never written without the person's decision

```text
Statement           An incoming bank sync, CSV, QIF or OFX row that pairs with a
                    transaction already in the destination account (same
                    amount, dates at most 3 days apart, one to one) is written
                    only by a decision about that pair: import anyway or delete
                    the existing one and import. Without one it is held (bank
                    sync) or kept (file), and a decision about a pair other than
                    the one shown writes nothing.
Source of truth     transactions, bank_sync_imported_transactions,
                    bank_sync_accounts.held_duplicate_count
Enforcement         matchPossibleDuplicates / loadDuplicateCandidates
                    (backend/src/import-preview/possible-duplicates.ts), called by
                    the preview and inside the write transaction of
                    BankSyncWriterService.write and
                    ImportService.importParsedTransactions; the existing rows a
                    decision names are row-locked and re-paired before the
                    check. Bank sync: planFingerprint covers the pairs, and
                    merge/keep/replace need it (400 otherwise). File: the
                    decisions are re-checked against the pairs (409).
Concurrency scope   account
Retry semantics     A refused decision wrote nothing; preview or check again.
Failure response    409 (pair changed), 400 (decision not allowed or not a pair)
Required tests      Unit: possible-duplicates.spec.ts, bank-sync-writer and
                    import.service specs. Integration: bank-sync.integration.spec.ts
                    "possible duplicates", import-duplicates.integration.spec.ts.
Status              enforced
```

The specification is `docs/specs/import-duplicate-review.md`. Not covered: the
Microsoft Money and multi-account QIF imports, and investment rows.

### INV-IMPORT-005 -- a KMyMoney transaction is written at most once per sync file

```text
Statement           For one KMyMoney file (its kmm-id) of one user, a KMyMoney
                    transaction produces its Monize rows at most once, across a
                    retry, a repeated upload of the same or a re-saved file, and
                    a concurrent writer.
Source of truth     kmy_sync_transactions(sync_file_id, kmy_transaction_id) and
                    kmy_sync_transaction_rows (migration 20261211020105)
Enforcement         The unique constraint uq_kmy_sync_transactions_key, written
                    inside writeAll's one transaction by a plain INSERT
                    (insertKmySyncKeys, backend/src/import/kmy/sync/kmy-sync-store.ts)
                    after the group's rows: a conflict aborts the whole import
                    transaction. prepareKmySync classifies every transaction of
                    the file against the stored keys first, so a key already
                    stored is never passed to the writers (classifyKmySync,
                    kmy-sync-classify.ts, docs/specs/kmymoney-sync.md 5.2). A
                    sync records no content_sha256 (markDataCommitted's
                    recordContentHash), so its keys, not the bytes, are its
                    retry guarantee (spec 6.6).
Concurrency scope   per user and sync file, under INV-IMPORT-001's one active
                    import
Retry semantics     Safe: a failed write rolled its keys back with its rows; a
                    committed one is found by its keys and every group reads
                    unchanged.
Failure response    The import job fails and nothing of it is written.
Required tests      Unit: kmy-sync-classify.spec.ts (every truth-table row).
                    Integration: backend/test/integration/kmy-sync.integration.spec.ts
                    "records a key per written group on a first import, and a
                    second upload of the same file writes nothing" and the spec
                    5.5 example's third upload.
Status              partial
```

Residual (why `partial`): no failpoint case yet retries a sync that failed inside
its write, and no two-connection case drives two writers at the key; both are
named in `docs/specs/kmymoney-sync.md` section 11. The keys' survival of a
backup round-trip is wired (export, restore plan, restore references) and held
by the restore guards, but no `backup-restore.integration.spec.ts` case restores
a synced profile and syncs again; the start-fresh and delete-my-data wipes are
covered by unit cases on their statements, not by an integration case that
imports after them. A profile imported before the keys existed is not covered
at all: the keyless marker gates its next KMyMoney import (spec 6.3) rather than
matching it row by row.

### INV-IMPORT-006 -- a KMyMoney sync never overwrites a Monize change

```text
Statement           A group of Monize rows a KMyMoney transaction produced is
                    updated from the file only when nobody changed it in Monize
                    since it was written or last acknowledged, none of its rows
                    is RECONCILED, it holds no investment row, and the new
                    mapping has the same shape; otherwise nothing of the group is
                    written and the difference is reported once.
Source of truth     kmy_sync_transactions.monize_fingerprint and row_count, and
                    the rows themselves
Enforcement         prepareKmySync (kmy-sync-session.ts) locks the differing
                    groups in the order of spec 6.2 (lockKmySyncGroups: accounts
                    ascending, then transactions and splits FOR UPDATE ascending)
                    and re-reads their fingerprint under the locks
                    (readKmySyncRows then kmySyncFingerprintOf, kmy-sync-fingerprint.ts, numerics
                    and dates as text) before classifyKmySync decides; only a
                    group whose fingerprint equals the stored one, with no
                    RECONCILED row and a same-shape pairing (planKmySyncUpdate,
                    kmy-sync-shape.ts), reaches applyKmySyncUpdates
                    (kmy-sync-update.ts), which writes only the columns 5.3 lets
                    differ and moves balances by the change in contribution
                    through applyAccountBalanceDelta.
Concurrency scope   per group, under the locks of 6.2
Retry semantics     A conflict is acknowledged in the same transaction (5.4), so
                    a retry or a later upload reports nothing new.
Failure response    The group is kept as Monize has it and listed in the result.
Required tests      Unit: kmy-sync-classify.spec.ts rows 4 to 9 and the shape
                    cases. Integration: kmy-sync.integration.spec.ts "keeps
                    Monize's version of a row both sides changed", "reports a
                    reconciled row and a row deleted in Monize as conflicts",
                    the contribution and transfer-split cases, and the two
                    connection case that an unchanged group's lock is not
                    waited on.
Status              partial
```

Residual (why `partial`): a Monize edit between the preview and the commit is
covered sequentially ("turns an update the preview showed into a conflict"), not
by a second connection committing while the sync waits on the lock. The straddling
share transfer of spec 5.6 is covered by unit cases only (kmy-sync-session.spec.ts),
with no investment file driven through the job; and that `current_balance`
before the post-commit recompute equals the recompute's is shown per delta in
kmy-sync-update.spec.ts, not asserted on a real account between the two.

### INV-IMPORT-007 -- an import never invents a tax meaning it cannot resolve

```text
Statement           A Money or QIF import writes a tax form and line from a refnum only through the catalogue of the file's own edition. A file with no catalogue, or a refnum the catalogue lacks, keeps the grouping under neutral names and a warning.
Source of truth     DHD.lcid, TXSRC.txn, backend/src/import/mny/model/money-tax-lines.ts.
Enforcement         moneyTaxCatalogueFor(lcid) returns a catalogue for 1033 (US) and 4105 (US
                    and CA) only. Any other lcid, or an unlisted refnum, becomes a line named
                    "Line <txn>" with external_ref MNY:<lcid>:<txn> on the one form "Microsoft
                    Money tax lines", and the warning neutralTaxLine (map-category-attributes.ts,
                    write-category-attributes.ts). qif-category-tax.ts resolves a QIF R against
                    the US and CA catalogues together (the ranges are disjoint) and does the
                    same for an R that is no known refnum. The treatment of a neutral line follows the category
                    type alone.
Concurrency scope   per import job
Retry semantics     Re-importing reuses the same form and lines (find-or-create by name).
Crash semantics     One transaction with the import.
Failure response    import report warning, not a refusal
Required tests      Integration: mny-import-category-attributes.integration.spec.ts
                    ("sample-money2000-de.mny (no catalogue)": 21 lines on one neutral form, and
                    reused on a second import); import-qif-category-tax.integration.spec.ts.
                    Unit: write-category-attributes.spec.ts, qif-category-tax.spec.ts.
Status              enforced
```

Plan: CT-8.

### INV-IMPORT-008 -- an import is verified against the file's own figures, never its own mapped rows

```text
Statement           The figure a verification report calls the file's is computed
                    from the file's own rows. A row the mapper skips or misreads
                    is missing from one side only, so the report differs. A share
                    count the file's rows cannot settle is null, never a match.
Source of truth     MNY: ACCT.amtOpen, TRN, TRN_SPLIT, TRN_XFER, LOT and TRN_INV.
                    KMY: the raw splits.
Enforcement         MNY: moneyRegisterBalances, openLotPositions and
                    moneyTradePositions (backend/src/import/mny/map/money-file-figures.ts)
                    give MnyParsedFile.fileBalances and holdingChecks; the total of
                    the mapped rows travels apart, as mappedBalance. KMY:
                    computeFileExpectations (backend/src/import/kmy/map/kmy-file-expectations.ts).
                    An import guard on each file refuses a mapper.
Concurrency scope   per import job
Retry semantics     Pure functions of the file and the cut-off day.
Crash semantics     None: nothing is written.
Failure response    Never a refusal. The preview warns with mappedBalanceDiffers,
                    the report marks the line, and rows left out of a Money import
                    keep the report from reading as an all-clear. An orphaned transfer
                    side is not one of those rows: Money does not show it either. A
                    difference caused by leaving out the account that paid for a trade
                    is named by tradeCashAcrossExcludedAccount.
Required tests      backend/src/import/mny/mny-verification-independence.spec.ts makes
                    act 8 and act 28 unknown again on the regression file and
                    requires the two differences of issue #3350, and requires every
                    committed Money file to agree, on shares also when its lots
                    are ignored and only its trade rows are read. Guards:
                    money-file-figures.guard.spec.ts, kmy-file-expectations.guard.spec.ts.
Status              partial
```

Partial, for a Money file: which rows Money posts (`mny-model.ts`) and, for a
security with no tax lots, which way an `act` code moves shares (`mny-actions.ts`)
are read through the same tables by both sides, so a wrong entry there still agrees
with itself. A split leg whose parent row is missing from the file is in neither
figure; it is counted as not imported instead.

### INV-IMPORT-009 -- an OFX statement goes only where the person confirmed it

```text
Statement           A request imports one statement of an OFX file. It is refused
                    when the file has several and it names none, when the
                    statement's currency is not the account's, and when the
                    account is remembered only for other bank accounts; the last
                    two pass on the person's confirmation. The bank's account
                    number is never stored.
Source of truth     The file's STMTRS / CCSTMTRS; import_source_accounts
Enforcement         ImportService.ofxStatementForImport, and
                    ImportSourceAccountsService.assertDestination inside the
                    import's transaction before its first write, on the account
                    row-locked FOR UPDATE and read again under that lock
                    (ImportService.lockDestination); remember is an
                    upsert in that same transaction on
                    uq_import_source_accounts_user_identity.
Concurrency scope   the destination account (its row lock, held to the commit),
                    and user and bank account (the unique index)
Retry semantics     A refusal wrote nothing. Rows already imported are skipped by
                    FITID (INV-API-001).
Failure response    400
Required tests      Unit: ofx-statements.spec.ts,
                    import-source-accounts.service.spec.ts, import.service.spec.ts.
                    Integration: ofx-statement-accounts.integration.spec.ts,
                    with two bank accounts imported at once into one account and
                    a currency change racing the import.
Status              enforced
```

The specification is `docs/specs/ofx-statement-accounts.md`. A statement that
names no currency, or does not identify its account, cannot be checked and is imported; the wizard
says so. Two statements of one file sent to one account in separate requests are
caught by the server only once the first is remembered there.

## Bank sync

The specification is `docs/specs/bank-sync.md`.

### INV-BANKSYNC-001 -- a bank transaction is imported into a Monize account at most once

```text
Statement           For one Monize account, a provider transaction (identified
                    by its external key, docs/specs/bank-sync.md section 6)
                    produces at most one transaction row, across every sync,
                    replica, reconnection and re-authorization.
Source of truth     bank_sync_imported_transactions(account_id, external_key)
Enforcement         Unique index on (account_id, external_key), over a key that
                    is a function of the bank row alone: the entry reference
                    with the date and signed amount, or the content hash
                    (keyFor, bank-transaction-planner.ts), never a function of
                    the other rows of the fetch. Under the link and account row
                    locks the writer skips a row the ledger already holds under
                    its key or a key written before A26-H09's fix
                    (findHeldRows, bank-sync-plan-fingerprint.ts, which the
                    preview reads too), then inserts every other row's ledger
                    row with ON CONFLICT DO NOTHING RETURNING before the
                    transaction row, in the same withScopedDb transaction; no
                    returned row means nothing else is written for that
                    provider row. The ledger is keyed on the Monize account, so
                    a new connection does not re-import.
Concurrency scope   Monize account
Retry semantics     A retry re-fetches and re-plans; every already-imported row
                    hits the index and is skipped. The per-account lease
                    (JobClaimType.BankSyncAccount) only saves provider quota.
Crash semantics     Before commit: nothing written. After commit: the ledger and
                    the rows exist together; the next sync skips them.
Failure response    skipped (counted in the result), never an error
Required tests      Integration against real PostgreSQL: a second sync of the
                    same rows imports nothing; two concurrent syncs import each
                    row once; an entry reference the bank repeats on a later
                    day neither re-imports the earlier row nor drops the new
                    one, alone or in two concurrent writes, and keys written
                    before the fix still hold their rows
                    (backend/test/integration/bank-sync.integration.spec.ts).
Status              partial -- the index holds one row per external key, and
                    the key no longer depends on the fetch (A26-H09 closed). A
                    bank transaction keeps one key only while the bank keeps
                    its entry reference, date and amount: a bank that sends no
                    entry reference on one fetch and one on a later fetch
                    changes the key from hash: to ref:, and a bank that
                    rewrites a booked row's amount or booking date gives it a
                    new key; either row is imported twice. A ledger row written
                    before the fix under a bare ref: key recorded no amount, so
                    it holds every row of its reference and booking date, and a
                    second same-day transaction under that reference is not
                    imported. BS10 verifies the provider's behaviour against a
                    sandbox.
```

A deleted transaction keeps its ledger row with `transaction_id` NULL, so a
deleted row is not brought back by the next sync. The ledger is not in the
backup yet (docs/future-plans/bank-sync-tasks.md BS11); the link form's
default cut-off date is the mitigation after a restore.

### INV-BANKSYNC-002 -- bank sync provider secrets never leave the server

```text
Statement           RSA private keys and SimpleFIN access URLs are never returned
                    by any route, logged, or written to a backup.
Source of truth     bank_sync_credentials.private_key_enc / access_url_enc
Enforcement         Encrypted with EncryptionService (AES-256-GCM). The view type
                    has privateKeySet: boolean and no field for the key; the
                    table is in INTENTIONALLY_EXCLUDED_TABLES; the column is not
                    named api_key_enc, so the backup key transport ignores it.
                    Stored SimpleFIN downloads (bank_sync_simplefin_reads,
                    issue #3134), whose raw responses can echo the access URL,
                    are encrypted the same way, keyed by the access URL's
                    SHA-256 rather than the URL, excluded from every backup, and
                    reach a client only as the redacted rows the mapping makes.
Concurrency scope   user
Retry semantics     --
Crash semantics     --
Failure response    --
Required tests      Unit: the credentials view and every controller answer carry
                    no key material (bank-sync-credentials.service.spec.ts and
                    simplefin-credentials.service.spec.ts). Integration: a
                    stored download is ciphertext at rest and answers no other
                    user or access URL
                    (test/integration/simplefin-read-store.integration.spec.ts).
Status              enforced
```

### INV-BANKSYNC-003 -- a synced row is written in the Monize account's currency or not at all

```text
Statement           A provider transaction whose currency differs from the
                    linked Monize account's currency is refused and counted; it
                    is never converted, and never written with the foreign
                    amount in the account's currency.
Source of truth     accounts.currency_code
Enforcement         planBankImport refuses the row (currency_mismatch); the
                    writer derives currency_code from the locked account row
                    (assertTransactionCurrencyMatchesAccount). Linking refuses
                    an account whose currency differs from the bank account's
                    known currency.
Concurrency scope   Monize account
Retry semantics     A refused row is refused again on every sync.
Crash semantics     --
Failure response    refused (counted per reason in the sync result)
Required tests      Unit: planner truth table; integration: a mismatched row
                    writes nothing.
Status              enforced
```

### INV-BANKSYNC-004 -- nothing imports an unconfirmed bank account

```text
Statement           A bank account that needs its preview (linked, and
                    last_success_at NULL after a link or cut-off change, or
                    possible duplicates held back by the last write) is
                    imported only by the single-account sync the user confirms
                    from the preview; the daily sync and the sync-all routes skip
                    it.
Source of truth     bank_sync_accounts.account_id, sync_from_date,
                    last_success_at, held_duplicate_count
Enforcement         One predicate, bankAccountNeedsPreview, read by the account
                    view, BankSyncService.syncConnection and syncAll, and
                    the daily cron;
                    linkAccount clears last_success_at on every link or cut-off
                    change.
Concurrency scope   bank account
Retry semantics     A skipped account stays skipped until the user confirms.
Crash semantics     --
Failure response    needs_preview entry in the sync-all answers; the cron
                    leaves the account out
Required tests      Unit (predicate, sync-all) and integration (the cron does not
                    import a needs-preview account).
Status              enforced
```

## API writes

### INV-API-001 -- an API create with an externalId makes at most one row

```text
Statement           For one account, a create (POST /transactions, POST
                    /transactions/transfer, or a row of POST
                    /transactions/bulk) carrying an externalId produces at most
                    one transaction row holding that key, however often and
                    however concurrently it is sent. A repeat returns the row
                    that holds the key and writes nothing, moves no balance and
                    records no history, for as long as that row still holds
                    the key in that account (see Status).
Source of truth     transactions(account_id, external_id)
Enforcement         Partial unique index idx_transactions_account_external_id
                    on (account_id, external_id) WHERE external_id IS NOT NULL.
                    The lookup before the insert is advisory; a create whose
                    insert the index refuses catches the violation by the
                    index's name (isExternalIdConflict) and answers with the
                    committed row. A transfer keeps the key on its source leg,
                    and a retry from the caller's own source account is
                    answered before the transfer is validated or its rate
                    resolved (findOwnTransferByExternalId). An OFX import
                    writes the same column (ofx:<FITID>, ofxExternalId) and
                    skips a row whose key the account holds on a row of the
                    same date and amount; a keyed transfer row takes its key
                    over on a recorded transfer of its signature that has
                    none (a conditional update on external_id IS NULL) and is
                    skipped as that transfer; an insert the index refuses
                    rolls back to the row's savepoint and counts as skipped.
Concurrency scope   account
Retry semantics     Safe to repeat whole: a create, a transfer or a bulk batch
                    sent again returns the committed rows as existing. The key
                    must be the caller's stable id for the row; a fresh key per
                    attempt is a new row (docs/concurrency-and-idempotency.md
                    section 6).
Crash semantics     Each create is one withScopedDb transaction: before commit
                    nothing is written, after commit the row holds the key and a
                    retry finds it. A bulk batch commits row by row, so a crash
                    mid-batch leaves the rows before it committed and a resend
                    finishes the rest.
Failure response    the existing row with 200 (201 for a new one; a bulk row
                    says existing); 409 when a transfer's key is held by a row
                    that is not a transfer to the same destination; 409 when an
                    edit moves a keyed row into an account that already holds
                    its key.
Required tests      Integration against real PostgreSQL: the index refuses a
                    second row by name, two concurrent creates end as one row
                    and one balance movement, a resent batch duplicates nothing
                    (backend/test/integration/transaction-external-id.integration.spec.ts);
                    unit: the lookup, the race path and the transfer refusals
                    (backend/src/transactions/transactions.service.spec.ts);
                    the OFX import's skip, key takeover and race path
                    against real PostgreSQL
                    (backend/test/integration/ofx-import-fitid.integration.spec.ts).
Status              partial -- the index holds one row per account and key,
                    but two paths take a key away from the account it was
                    created in, and a retry there then makes a second row:
                    an undo of a delete restores the row without its key (the
                    undo snapshot is an explicit column list), and an edit
                    that moves a keyed row to another account takes the key
                    with it. A plain create also answers with whatever row
                    holds the key, a transfer leg included, because a
                    convert_to_transfer rule makes the row a plain create
                    wrote into one.
```

## Ledger and derived values

### INV-BALANCE-001 -- current_balance equals its ledger

```text
Statement           accounts.current_balance equals opening balance plus every
                    included, non-void, non-child ledger transaction up to the
                    applicable date.
Source of truth     transactions, summed; accounts.opening_balance
Enforcement         Every absolute recompute takes the account lock before reading
                    the ledger. lockAccountsForBalanceWrite (common/db/locks.ts,
                    SELECT ... FOR UPDATE, owner-scoped, id-sorted) is taken by
                    recalculateCurrentBalance, the hourly applyDueTransactionBalances,
                    import-post-processing, action-history and net-worth before they
                    recompute, so a delta can no longer commit between a recompute's
                    read and its write. The atomic delta path (updateBalance) is
                    unchanged. A VOID transfer moves neither balance
                    (transaction-transfer.service.ts skips both updateBalance calls).
                    A closed account takes no new row: updateBalance refuses
                    it (is_closed = false is a predicate of its UPDATE), and
                    the future-dated form of the same write,
                    recalculateCurrentBalance with openOnly, refuses it under
                    its balance-write lock before the recompute. Every writer
                    that adds a row to an account passes openOnly on its
                    future-dated branch (TransactionsService create and an edit
                    that moves the row in, a transfer create and a transfer edit
                    that moves a leg in, a split's transfer lines on create,
                    split save and an added line, the conversion to a
                    transfer; convertRowToTransfer checks it under the same
                    lock), so a close that committed after the writer's own
                    open check, while it waited on the account, is refused
                    rather than receiving a future-dated row. A recompute that
                    repairs or removes (a delete, an undo, the nightly fold)
                    leaves it off.
                    A deletion removes every row it would orphan: the bulk delete
                    expands a selected split-transfer leg (whose link names its
                    split parent, not a mirror) to the parent and every sibling
                    leg, locks the parents before the legs and reverses each
                    locked row through deletionBalanceEffect, as the single
                    delete does (A26-H05).
                    Removing one split line (removeSplit) from a set that
                    added up to the locked parent re-totals it by the line's
                    amount and moves the parent's account by its contribution
                    through deletionBalanceEffect (an addSplit-built partial
                    set, which moved neither, moves neither back);
                    a last transfer line becomes the parent's plain transfer
                    with its counterpart kept, never deleted (issue #2025).
                    Adding a line (addSplit) to such a set is the mirror: the
                    parent grows by the line and its account moves by it,
                    through retotalSplitParent, as removal and the edit of a
                    split-transfer leg do (issue #2039).
                    A transfer edit derives every delta from rows locked inside
                    its own transaction and refuses with 409 when they differ
                    from what the edit was built on: both legs ascending
                    (same-owner and connected cross-owner, each under its own
                    owner), and for a split-transfer leg the parent and then the
                    leg (A26-H03). derived-state-writers.guard.spec.ts fails an
                    update/remove/delete/bulk method that moves a balance
                    without taking a lock itself, not only a file.
                    Undo and redo of an account edit never write
                    current_balance (nor is_closed, closed_date,
                    linked_account_id) from the snapshot; a restored opening
                    balance recomputes current_balance from the ledger under
                    lockAccountsForBalanceWrite (A26-H06).
                    No whole-entity save writes a snapshot's current_balance:
                    the investment-pair rename and re-currency, and the account
                    delete's unlink, update only the changed columns of the
                    other half; an imported opening balance is
                    applyOpeningBalanceChange (accounts.service.ts), a delta
                    rounded at the account currency's precision, of new - old read under lockAccountsForBalanceWrite
                    (A26-M13).
                    An investment edit or delete decides its cash leg from the
                    locked row: update() and remove()
                    (investment-transactions.service.ts) take lockHoldingScope
                    first, then row-lock the investment row (remove(): each
                    transfer leg, ascending id) through
                    lockUnchangedInvestmentRow
                    (securities/investment-row-lock.util.ts) and refuse before
                    any write a row that is gone (404) or differs in any column a
                    reversal or reapplication reads (409), so a double-submitted
                    edit cannot post a second cash row and a delete behind an edit
                    cannot orphan the edit's cash row (A26-H04). The controller,
                    the assistant's actions and the MCP tool all reach update() /
                    remove(); undo takes the same lock (action-history.service.ts).
                    The cash leg itself, reached through the ordinary transaction
                    paths, is the trade's: TransactionsService.update refuses a
                    change of amount, account, date, VOID-ness or split set on it
                    and remove(), removeAny() and the bulk delete refuse it
                    (investmentCashLegLocked, void-status-transition.util.ts);
                    the bulk update writes only payee, category, memo, tags and a
                    non-VOID status and skips a VOID crossing; the split routes
                    refuse it; transfer and conversion routes refuse it; a rule
                    run never selects it (investmentLinkedTransactionExclusion in
                    rule-run-candidates.ts). The assistant, MCP and the joint
                    register reach the same methods. What remains editable (payee,
                    memo, category, tags, reconciliation state) moves no balance.
                    The assistant's and MCP's cards (TransactionToolPrepService
                    over previewUpdate, previewDelete and previewUpdateTransfer)
                    refuse what the commit refuses through the same two helpers,
                    editChangesCashLegFigures and assertNoInvestmentCashLeg
                    (void-status-transition.util.ts), so a card is never offered
                    for a write its commit refuses.
                    The register edit and the investment edit both row-lock the
                    cash leg (lockTransactionRow) and compare against the locked
                    row, so an edit resent from a form built before the trade
                    changed is refused rather than written. Undo of a register
                    edit restores the row's snapshot, whose amount, account, date
                    and VOID-ness the edit could not change; undo is LIFO, so a
                    later investment edit is undone first and the snapshot's
                    figures are the trade's again when it is restored.
Concurrency scope   per account
Retry semantics     A recompute is idempotent against another recompute and, under
                    the lock, against a concurrent delta.
Failure response    balances reflect every included non-void non-child row.
Required tests      Source scan: common/db/derived-state-writers.guard.spec.ts --
                    only sanctioned services write current_balance, and each reads
                    under a lock. Two-connection (delta interleaved with a recompute,
                    the delta must survive): backend/test/integration/balance-delta-recompute.integration.spec.ts.
                    A real account close racing each future-dated write into the
                    account (create, a split create, a transfer, an edit and a
                    transfer edit that move a row in, a split save, an added
                    split line, a conversion to a transfer), each refused with
                    nothing written:
                    backend/test/integration/closed-account-future-write.integration.spec.ts.
                    Bulk delete of a split-transfer leg, parent, both legs and a
                    cross-owner leg, on the schema's ON DELETE actions:
                    backend/test/integration/bulk-delete-split-leg.integration.spec.ts.
                    Removing a split's category line and its transfer line:
                    backend/test/integration/remove-split-line.integration.spec.ts.
                    Two concurrent transfer edits, same and different values, on a
                    split-transfer leg and a connected cross-owner pair:
                    backend/test/integration/transfer-edit-race.integration.spec.ts.
                    Undo of a rename after an unrecorded movement, redo, and an
                    opening-balance undo:
                    backend/test/integration/account-undo.integration.spec.ts.
                    A pair rename with a posting in its window, and an imported
                    imported opening balance beside a concurrent movement:
                    backend/test/integration/investment-pair-stale-balance.integration.spec.ts,
                    backend/test/integration/import-balance-delta.integration.spec.ts.
                    An investment file's opening balance on the cash half:
                    backend/test/integration/import-qif-investment-opening-balance.integration.spec.ts.
                    Two concurrent edits of one BUY (exactly one cash row, balance
                    equals the ledger, the second refused 409) and an edit racing
                    a delete (no ownerless cash row, the loser refused 409 or
                    404): backend/test/integration/investment-edit-race.integration.spec.ts.
                    The cash leg edited, split or deleted through the transaction
                    routes and through the assistant's and MCP's cards, and a
                    register edit racing an edit of its trade on two connections:
                    backend/test/integration/investment-cash-leg-direct-edit.integration.spec.ts.
Status              enforced
```

The 2026-10 audit's breach outside the ledger remediation stream -- an investment
transaction edited twice at once, or while it is deleted, duplicating or orphaning
its cash leg (A26-H04) -- is closed by the locked-row check above.

See `docs/concurrency-and-idempotency.md` CONC-003. The former secondary breach --
transfers created as `VOID` moving both balances -- is closed on the create path
too.

### INV-REGISTER-001 -- one balance per row, whichever way the register runs

```text
Statement           A transaction's running balance is the same figure whether
                    the register lists newest first or oldest first, on every
                    page. Under any order but the date, no running balance is
                    shown at all, and the response says why.
Source of truth     the account's ledger rows in applyRegisterOrder's total
                    order, plus AccountsService.getProjectedBalance (or the
                    matched total, where a content filter makes the balance
                    zero-based). The rows summed are the rows the register
                    LISTS: one filter shape (RegisterRowFilters) and one
                    query (buildFilteredIdsSubquery) decide that set, and the
                    page a deep link lands on is counted over it too.
Enforcement         The server sends one number per page -- startingBalance,
                    the balance AFTER that page's newest row -- and the client
                    walks it down the page newest-first. Four things are
                    direction-aware, and each is written once: the ORDER BY
                    (applyRegisterOrder, whose amount tiebreak runs opposite
                    through creditsBeforeDebitsDirection), the page window,
                    the deep link's comparison operators, and the client's
                    walk.
                    restrictToRowsNewerThanPage (transactions/register-order.ts)
                    is the window whose sum turns the listing's balance into
                    the page's: the pages above under DESC, everything from
                    skip + limit under ASC. Because the ASC order is the exact
                    reverse of the DESC one (every key flips, the credits-
                    before-debits amount tiebreak included), the two windows
                    name the same rows. isNewestPage decides which page needs
                    no window at all, and takes the total because the newest
                    page is the last one when the register runs oldest-first.
                    walkRunningBalances (frontend lib/running-balance.ts) is
                    the one walk, and reverses an oldest-first page before
                    walking it. Under a non-date sort findAll computes no
                    balance and sets startingBalanceWithheld: "sort", which the
                    register reads (=== 'sort') to hide the column and name the
                    fix; absent means there was no balance to withhold.
                    Guards: register-order.spec.ts holds the service to one
                    applyRegisterOrder call and three restrictToRowsNewerThanPage
                    calls, with no hand-written order or page window beside a
                    select("t.id"); ui-conventions.test.ts holds the column to
                    the balance AND the date order; register-sort.contract.spec.ts
                    holds the two layers' sortable-field lists equal.
Concurrency scope   per page of one listing (a read)
Retry semantics     idempotent; a re-read of the same page yields the same
                    figures.
Failure response    no seed and no column, never a zero: a balance that cannot
                    be stated is withheld with its reason, not defaulted.
Required tests      PG integration (required): backend/test/integration/register-sort.integration.spec.ts
                    walks every page in both directions over a ledger holding a
                    VOID row, a partially filtered split, a future-dated row
                    and a same-created_at credit and debit, and asserts every
                    row's balance agrees and the oldest row anchors to the
                    opening balance. Unit: register-order.spec.ts (the window
                    and the order), frontend running-balance.test.ts (the walk,
                    on the same numbers).
Status              enforced
```

The register's ordering is a display order, not an economic one: `applyRegisterOrder`
answers "what does the reader see first", while `INVESTMENT_REPLAY_ORDER` answers
"what happened first". The running balance is the one figure that depends on the
first of those, which is why the sort and the balance are one invariant rather
than two.

### INV-REGISTER-002 -- a select-all bulk command never reaches a row the register hid

```text
Statement           "Select all matching" followed by a bulk update or a bulk
                    delete writes only rows the register lists under the same
                    filters, and the count the person confirms is the number
                    of transactions the command acts on, never the register's
                    total.
Source of truth     the register's list filters (the page's calendarFilters
                    plus its date range) and the listing's own predicates.
Enforcement         Client: bulkSelectionFilters (frontend
                    lib/bulk-selection-filters.ts) derives the select-all
                    payload by spreading the register's own list filters, so a
                    filter added to the register reaches the bulk request, and
                    the API's forbidNonWhitelisted refuses one the bulk DTO
                    does not know instead of ignoring it.
                    Server: BulkUpdateFilterDto carries every register filter;
                    the status, entry-currency, attachment and KEY:VALUE tag
                    filters are one DTO base (RegisterNarrowingFiltersDto)
                    shared with the report scope, parsed with
                    parseTagKeyFilter and applied by applyRegisterRowNarrowing
                    (transactions/register-row-narrowing.ts), the predicate the
                    paged listing and the running balance's id subquery call
                    too. The bulk filter also applies the listing's brokerage
                    exclusion (brokerageExclusionForEntity).
                    The count: the bulk update and delete confirmations show
                    POST /transactions/bulk-selection/count
                    (TransactionsService.countBulkSelection), the length of
                    the id list the write's own selection resolves
                    (TransactionBulkUpdateService.countSelection over
                    resolveTransactionIds; a report scope counts the
                    distinct transactions of reportBulkPostings, the postings
                    its write reads). The bulk selection is narrower than the
                    register in three places, and the count follows it: the
                    "uncategorized" and "transfer" category arms take whole
                    rows only, never a split carrying such a line
                    (split-bulk-update.md I2), and the selection is the
                    caller's own rows, never another joint member's. The
                    page opens neither confirmation until the count has
                    answered, and opens none when it fails.
Concurrency scope   a confirmed snapshot (the maintainer's decision on #2886):
                    a select-all acts on the selection it reads at the start
                    of the command, before the write transaction, as a
                    hand-picked (ids) selection acts on its ids. A row that
                    stops matching the filter between that read and the write
                    is still written; the row locks and refusals inside the
                    write (VOID crossing, reconciled lock, category fit) still
                    apply to it.
Retry semantics     a retried select-all resolves the selection again under
                    the same filters.
Failure response    a tag-key contains/notContains filter without a term is no
                    condition, as on the register (parseTagKeyFilter); an
                    unknown filter field is a 400. A count that fails opens no
                    confirmation.
Required tests      PG integration (required):
                    backend/test/integration/bulk-select-all-register-filters.integration.spec.ts
                    runs a select-all update and delete under a tag-key
                    (contains, noValue), status, entry-currency and attachment
                    filter, asserts the register's own query lists exactly the
                    expected rows, and that the command changes only those;
                    also a lower-case currency code in both scopes, a tag key
                    sent in filters on a report-scoped delete, a category
                    subtree and a category that is not the person's (nothing
                    selected, never everything), and a 70,000-id exclusion
                    list bound as one parameter. Its "confirmed count" cases
                    assert count == rows changed where the register lists one
                    more: a split with one uncategorised line under
                    "uncategorized", a split with a transfer line under
                    "transfer", another joint member's row, and a
                    report-scoped selection. Its snapshot case changes a
                    selected row's status between the selection read and the
                    write and asserts the row is still written.
                    Unit: register-row-narrowing.spec.ts,
                    transaction-bulk-update.service.spec.ts (every filter
                    reaches the selection query; the count is the resolved
                    ids), transactions.service.spec.ts and
                    transactions.controller.spec.ts (the count route),
                    bulk-update.dto.spec.ts (accepted and bounded), frontend
                    bulk-selection-filters.test.ts, transactions.test.ts and
                    the transactions page.test.tsx select-all delete payload
                    and its confirmation at the server's count.
Status              enforced
```

The bulk selection is deliberately narrower than the register in three places
(the maintainer's decision on #2886 was to narrow the count to the bulk scope
rather than widen the write): the "uncategorized" and "transfer" arms (the
`shortcut:` in `applyCategoryFilters` of `transaction-bulk-update.service.ts`;
widening either lets a recategorisation rewrite a split's hidden lines,
split-bulk-update.md I2) and another joint member's rows. The confirmation
counts the bulk scope, so the person confirms what changes. A select-all over
more than about 65,000 rows fails before any write, because the bulk
pipeline's internal id lists bind one placeholder per id; the maintainer
declined to change that on #2886. What a reviewer should still watch: the
category, payee, tag-id, amount and
search arms are still the bulk service's own clauses (the same parser for
search), not shared with the listing. They had already drifted once: the tag
arm joined a split line's tags off its own alias, so line 1's category and
line 2's tag together selected a split the register hid; the line-level arms
now share one split alias, as the listing's do (covered by the integration
spec). Sharing the clauses themselves is what would close this for good.

### INV-HOLDING-001 -- a holding is a deterministic ledger replay

```text
Statement           holdings.quantity and average_cost equal a deterministic
                    replay of that account's investment ledger, whatever order
                    the rows were entered in.
Source of truth     investment_transactions
Enforcement         No path writes the columns incrementally. Every ledger write
                    -- create, update, delete, status change, account or security
                    change, both legs of a transfer, the embedded-split rows, and
                    a QIF/CSV/OFX import block -- finishes by re-deriving the
                    touched (account, security) scopes from the ledger through
                    HoldingsService.rebuildScopesFromTransactions
                    (securities/holdings.service.ts), in the SAME withScopedDb
                    transaction as the write, so the projection commits or rolls
                    back with it. Undo/redo rebuilds the whole account the same
                    way; POST /holdings/rebuild rebuilds every account.
                    Economic order comes from INVESTMENT_REPLAY_ORDER
                    (securities/investment-replay.util.ts): transaction_date,
                    then created_at, then id. The id leg is what makes the replay
                    a function of the ledger rather than of the plan -- rows
                    written by one import or one split share created_at to the
                    microsecond. The basis fold itself is computeHoldingsMap,
                    over applyActionToQuantity and acquisitionCost.
                    A closed account's ledger rows do not change under a write:
                    beginClosedLedgerGuard (securities/closed-ledger-guard.ts)
                    compares them before and after, in the write's transaction,
                    and refuses; the wipe of every investment row is not guarded.
                    lockHoldingScope (common/db/locks.ts) is still taken by every
                    writer before it reads -- advisory rather than a row lock
                    because a rebuild must serialize against
                    investment_transactions inserts that no holdings row-lock
                    covers -- so a concurrent trade cannot be replaced by a
                    projection that never saw it.
                    update() and remove() then row-lock the investment row they
                    read (and remove() its transfer leg) through
                    lockUnchangedInvestmentRow
                    (securities/investment-row-lock.util.ts) and refuse, before
                    any write, a row that is gone (404) or no longer the one
                    read (409): the cash row a reversal deletes and the values a
                    save writes back are the locked row's, so a double-submitted
                    edit cannot post its cash twice and a delete behind an edit
                    cannot orphan the edit's cash row (A26-H04). The
                    security-transfer edit (updateLinkedTransfer) takes the same
                    holdings lock on every account the pair leaves or joins as its
                    first statement and locks both legs the same way, so it
                    validates an oversell seeing a concurrent trade (A26-L19).
                    Undo and redo re-derive through the same fold
                    (HoldingsService.rebuildAccountsFromTransactions); the copy in
                    action-history.service.ts, which added a DIVIDEND's total to the
                    basis and stored 6 decimals, is gone (A26-L21).
                    A transfer is not a purchase: the fold hands a TRANSFER_IN the
                    basis its paired TRANSFER_OUT relieved (orderTransferOutBeforeIn
                    puts the OUT leg first when the two share an instant), and
                    transferSecurity and updateLinkedTransfer write both legs'
                    price from HoldingsService.releasedBasisPerShare inside their
                    transaction -- the source's basis at the transfer's own place
                    in the replay, never today's stored average and never a
                    client price -- so a rebuild of the destination alone, which
                    cannot see the OUT leg, falls back to the right figure
                    (A26-M22). Residual: an IN leg's stored price is refreshed only
                    when its transfer is written; a later back-dated change to the
                    source's earlier rows reaches the destination at its next
                    full or paired rebuild.
                    UNIQUE(account_id, security_id) still prevents duplicate rows.
                    A scope the ledger has no rows for projects to "no holding":
                    the row is deleted. Every writer takes that decision, and
                    the average cost a short position stores, through
                    projectedHoldingRow. An imported opening position is an
                    ADD_SHARES row, not a holding with nothing behind it. The fold
                    snaps a position to zero only below the stored scale
                    (HOLDING_QUANTITY_EPSILON, 1e-8), never at 0.0001 per step, so
                    purchases under 0.0001 shares form a holding (A26-M23).
Concurrency scope   per (account, security)
Retry semantics     Serialized by the lock; a lost update cannot occur.
Failure response    the stored holding equals a deterministic replay of the ledger.
Repair path         a row written before this rule can still be wrong, and
                    nothing in the database says which: an average cost is a bare
                    number with no record of how it was arrived at.
                    HoldingsDriftReportService
                    (securities/holdings-drift-report.service.ts) reports them at
                    boot, read-only, through
                    HoldingsService.findLedgerDiscrepancies -- the same fold the
                    rebuild writes from, compared through projectedHoldingRow
                    (securities/investment-replay.util.ts), the same projection
                    of that fold the rebuild writers store, so what is reported
                    is what a rebuild would change and nothing else. Deriving
                    the expected average in the report instead reported every
                    short position at every boot: the writers store
                    average_cost = 0 for a negative quantity, so the rebuild
                    wrote back exactly the figure the report refused to expect.
                    It names both figures and
                    POST /holdings/rebuild. It writes nothing: no migration and
                    no unattended rebuild, because the same replay that repairs
                    pre-rule drift would silently overwrite an incomplete
                    imported history, and the owner is the one who can tell the
                    two apart.
Known gap           an unpriced acquisition (acquisitionCost returns null) adds
                    shares but no basis, so the average cost it produces is a
                    partial figure with nothing marking it as one. The column has
                    no completeness flag; the surfaces that need one derive it
                    from the ledger (docs/financial-calculation-contract.md).
                    One narrower risk is open and unclosed, recorded here rather
                    than fixed in passing: a security recorded in a minor quote
                    unit (GBX, ZAC, ILA) normalizes to its major currency (GBP,
                    ZAR, ILS) for the provider currency check
                    (quote-currency.util.ts) while currency_code keeps the minor
                    unit, so every reader of that column sees a unit the prices
                    are not in.
Required tests      Two-connection (concurrent trades on one holding, the stored
                    row compared against the replay):
                    backend/test/integration/holding-concurrent-trades.integration.spec.ts.
                    Two-connection edit/edit and edit/delete of one BUY, the
                    funding account's cash rows and balance against its ledger:
                    backend/test/integration/investment-edit-race.integration.spec.ts.
                    A back-dated transfer carries the source's basis on its date,
                    follows a date edit, and ignores a client price:
                    backend/test/integration/security-transfer-basis.integration.spec.ts.
                    Two BUYs of 0.00005 hold 0.0001:
                    backend/test/integration/holding-fractional.integration.spec.ts.
                    A SELL racing a transfer edit cannot oversell:
                    backend/test/integration/security-transfer-edit-race.integration.spec.ts.
                    An undo stores the canonical average:
                    backend/test/integration/holding-undo-fold.integration.spec.ts.
                    Out-of-order entry through the real service, stored row
                    compared against the replay:
                    backend/test/integration/holding-ledger-projection.integration.spec.ts.
                    Read-only drift report, seeded mismatch logged and nothing
                    written: securities/holdings-drift-report.service.spec.ts and
                    the findLedgerDiscrepancies cases in holdings.service.spec.ts.
                    Source scan: no average-cost arithmetic outside the fold,
                    and no hand-written replay order over the investment ledger
                    (an ORDER BY or a TypeORM `order` naming transaction_date
                    without the id leg), both in
                    backend/src/securities/investment-replay.guard.spec.ts.
Status              enforced
```

### INV-HOLDING-002 -- every view replays the ledger the same way

```text
Statement           Every surface that derives a share count from the investment
                    ledger must apply each action identically.
Source of truth     the shared reducer applyActionToQuantity
Enforcement         One shared reducer, called by every surface.
                    applyActionToQuantity (securities/investment-replay.util.ts)
                    folds each action into the running share count -- multiplying
                    on SPLIT, with SHARE_MOVING_ACTIONS naming the set -- and both
                    holdings.service.ts and net-worth.service.ts (all three of its
                    reducers) call it rather than hand-rolling the fold. The old
                    disagreement (net-worth adding on SPLIT and omitting
                    ADD_SHARES/REMOVE_SHARES) is gone. Whether a share
                    movement carries a cost is one row-level predicate,
                    isUnknownCostShareMovement (same file): a REMOVE_SHARES or
                    an ADD_SHARES without a positive price. The holdings
                    rebuild and as-of replay (holdings.service.ts), the basis
                    fold (position-basis-replay.ts), the period flows
                    (portfolio-calculation.service.ts) and the investment
                    report (investment-report-data.service.ts) all switch on
                    it, so a priced ADD_SHARES joins the basis at
                    acquisitionCost(row) on every surface at once. An
                    ADJUST_COST_BASIS row moves the basis alone, through one
                    helper in the same file, applyBasisAdjustment, in all four
                    basis folds (INV-HOLDING-005).
                    AddSharesBasisRefreshService rebuilt, once per deployment,
                    the stored positions holding such a row when the rule
                    shipped (#2964). A refinement (SHORT_SELL, BUY_TO_COVER,
                    the medium-term pair, MISC_INCOME) folds as its base
                    through baseInvestmentAction, and the four OPTION_* events
                    are in no share-moving set (#2975,
                    docs/specs/money-investment-activities.md). Rows of one
                    instant reach every fold through orderTransferOutBeforeIn,
                    which moves only the transfer legs, so a same-instant
                    import of a moved short is covered after its credit
                    arrives.
Concurrency scope   --
Failure response    The holdings page and the historical net-worth charts report
                    one share count for a position after any split.
Required tests      Source scan: securities/investment-replay.guard.spec.ts fails
                    on any SPLIT branch computing a quantity outside the reducer,
                    a hand-listed disposal set, a `quantity *=` anywhere, and
                    an ADD_SHARES branch in one of the four basis folds that
                    does not ask isUnknownCostShareMovement. Unit: the Add
                    Shares examples (docs/specs/realized-gain-basis-and-currency.md
                    examples 8 to 10) through the holdings rebuild, realized
                    gains, lots, by period and the investment report.
Status              enforced
```

The arithmetic the reducer centralises: 90 shares at ratio 2.0 is 180, and the
additive form the net-worth reducers once used gave 92. This invariant is separate
from INV-HOLDING-001 on purpose -- that one is about concurrency, this one about
two implementations of the same rule.

Replaying the same count everywhere still leaves the question of whether the count
could be **priced**. `getDailyInvestments` values each day at the latest accepted
close on or before it (`positionCloseAsOf`) and skips a held position that has
none, so `value` was a subtotal with nothing beside it to say so. Each point now
carries `pricesComplete` and `unpricedSecurityIds` naming the securities behind a
false one, which is what lets a consumer withhold the figure and tell the reader
which security to price. `value` itself is unchanged -- making it `null` on such a
day is the contract's real answer and a behaviour change to four charts, reported
as its own proposal. Every consumer reads the flag as `pricesComplete === false`:
absent means an older backend said nothing, not that the day was complete.

Cash is the same question asked of the other half of the point. The per-day
balance query is asked for every account in the resolved scope, so an account
with no row for a day it was asked about is missing data: the day carries
`cashComplete: false` and `unknownCashAccountIds`, read the same way and folded
into `DailyMovementService`'s `complete` as the `cashIncomplete` reason. Before
#1389 that walk was over the maps the query returned, keyed by a day name a
local `Date` had shifted, so the first day of every range reported a portfolio
with no cash in it at all.

The by-security breakdown answers the same two questions per point:
`InvestmentBreakdownPoint` carries `pricesComplete`, `unpricedSecurityIds` and
its own `missingRatePairs` beside `cashComplete`, because the response-level
`fxComplete` names pairs without saying which dates need them. And the flags
reach the pixel: `PortfolioValueReport` plots `null` for an incomplete point
rather than the subtotal, with `connectNulls={false}`, and
`IncompleteDataDetails` folds the per-point causes into dated ranges naming the
security, the pair and the account. The replay itself never filtered by what is
held today -- a security bought, held and sold out is valued over its holding
period from the ledger -- but `backfillHistoricalPrices` used to skip inactive
securities, so the one operation that fills price history could not fill the
history of exactly those positions (#1389).

### INV-HOLDING-003 -- a deactivated security's investment ledger does not change

```text
Statement           While securities.is_active is false, no request adds, edits,
                    deletes or voids an investment transaction of that security,
                    nor moves a row onto it. Deactivation requires a zero
                    position, so the security stays at zero until the person
                    activates it again. A status change that stays on one side
                    of VOID (clear, reconcile) moves no shares and is allowed.
Source of truth     securities.is_active, read by the writing transaction
Enforcement         assertSecuritiesActiveIn
                    (backend/src/securities/inactive-security.util.ts), inside
                    each write's own transaction after lockHoldingScope and
                    before the first write: InvestmentTransactionsService create,
                    transferSecurity, update, updateLinkedTransfer, updateStatus
                    (VOID crossings), remove, createEmbeddedForSplit,
                    reverseAndRemoveEmbedded and applyParentStatusToEmbeddedRows
                    (VOID crossings); the investment undo/redo in
                    ActionHistoryService; the QIF/OFX/CSV investment row. The AI
                    and MCP previews refuse the same rows before a card is
                    offered (assertSecurityActive). The row is read FOR KEY SHARE
                    and SecuritiesService.deactivate locks it FOR UPDATE before
                    it counts the holdings, so a write in flight commits before
                    the count and a write after the deactivation sees it.
                    backend/src/securities/inactive-security.guard.spec.ts lists
                    every write path and fails when one stops asking or asks
                    outside its transaction. Exempt, as whole-ledger rewrites
                    rather than edits of a security's rows: the backup restore,
                    the MNY/KMY import, removeAll and the account and user
                    deletes.
Concurrency scope   per security row (FOR KEY SHARE against FOR UPDATE)
Retry semantics     A refusal is terminal until the security is activated;
                    nothing is written, so a retry is harmless.
Crash semantics     Not applicable -- the guard writes nothing.
Failure response    409 Conflict, errors.securities.inactiveSecurityLocked,
                    naming the security and where to activate it
Required tests      Unit: the helper reads FOR KEY SHARE and refuses with the
                    symbol (inactive-security.util.spec.ts); each service path
                    refuses before writing, and a reconcile is still allowed
                    (investment-transactions.service.spec.ts, "#2323"); the undo
                    and import paths (action-history.service.spec.ts,
                    import-investment-processor.service.spec.ts); deactivate
                    locks before it counts (securities.service.spec.ts). PG
                    integration: an adjustment on an inactive security is
                    refused and writes nothing, and the cleanup goes through
                    once it is activated
                    (backend/test/integration/security-transaction-history.integration.spec.ts).
                    Source scan: inactive-security.guard.spec.ts. Still owed: a
                    two-connection test of deactivate against a concurrent BUY.
Status              enforced
```

Issue #2323: a mutual fund deactivated at zero shares had one of its
transactions deleted afterwards, which left shares on an inactive security,
and the Securities list hid Activate whenever shares were held. Both halves
are fixed: Activate is always offered on an inactive security (the recovery
path for data already in that state), and the write that caused it is refused.


### INV-HOLDING-004 -- a security's split history changes no holding

```text
Statement           Adding, editing, deleting or importing a split history entry
                    leaves every holding, balance and cost basis as it was. The
                    share counts already include the split; one that is still to
                    be applied is an investment transaction with action SPLIT
                    (FIN-003).
Source of truth     security_splits for the history; the investment ledger for
                    the shares (INV-HOLDING-001)
Enforcement         No code that computes a position can see the table:
                    backend/src/securities/security-splits.guard.spec.ts lists
                    every file that may name the table, its entity or its
                    service, and fails on any other.
                    uq_security_splits_security_date keeps one entry per
                    security and date.
Concurrency scope   per security and date (the unique constraint)
Retry semantics     A second create for a date is refused with 409 and writes
                    nothing; an import skips a date that has an entry
                    (ON CONFLICT DO NOTHING).
Crash semantics     Each write is one row in one transaction; the import writes
                    its entries inside the import's transaction.
Failure response    409 Conflict, errors.securities.splitDateTaken
Required tests      Source scan: security-splits.guard.spec.ts. PG integration:
                    an entry leaves the holding and the ledger as they were, a
                    second entry on a date is refused, and a repeated import
                    keeps the entry stored for each date (backend/test/integration/security-splits.integration.spec.ts).
Status              enforced
```

The Money importer once multiplied positions by these ratios and was wrong at
seven measured positions (`backend/src/import/mny/README.md`), which is why the
rule is held by keeping the table out of reach rather than by convention.

### INV-HOLDING-005 -- a cost basis adjustment moves the basis and nothing else

```text
Statement           An ADJUST_COST_BASIS row changes the cost basis of one
                    position by its signed basis_adjustment, from its own place
                    in the replay order, and changes no share count, cash
                    balance, income, invested or external flow, or price. It
                    realizes nothing, whatever its sign. A write that has no
                    held shares or no known basis to change, or that would take
                    the basis below zero, is refused and has written nothing.
                    docs/specs/adjust-cost-basis.md.
Source of truth     the row's own basis_adjustment, in the security's currency.
                    A stated target is resolved to that difference in the
                    write's transaction and is not stored.
Enforcement         The row stores quantity 0, price NULL, commission 0, total
                    0 and no funding account or cash row, and the action is in
                    no share-moving, income or priced-trade set
                    (securities/investment-replay.util.ts), so every other
                    figure reads it as nothing. The basis folds apply it
                    through applyBasisAdjustment. resolveBasisAdjustmentWrite
                    (securities/basis-adjustment-write.ts) is the one check,
                    run by create, update, the previews and the crossing back
                    from VOID, before the first statement that writes.
Concurrency scope   holding (the holdings advisory lock, taken before the basis
                    is read and held until the row and the projection commit)
Retry semantics     as any investment write: a repeated change is a second row;
                    a repeated target finds no difference and is refused
Crash semantics     as any investment write: one transaction
Failure response    400, an errors.securities.basisAdjustment* key naming the
                    security, the date and what to correct. A row that a later
                    edit of the history made impossible leaves the basis
                    unknown (basis_adjustment_unusable).
Required tests      Unit: the truth tables of the spec's sections 4 and 5
                    (basis-adjustment-write.spec.ts,
                    position-basis-replay.spec.ts) and one history through each
                    fold. PG integration: create, edit, void, restore, undo and
                    redo leave the shares and the cash balance as they were
                    (backend/test/integration/adjust-cost-basis.integration.spec.ts).
Status              enforced
```

### INV-OPTION-001 -- an option trade acts as its base action

```text
Statement           BUY_TO_OPEN, SELL_TO_CLOSE, SELL_TO_OPEN and BUY_TO_CLOSE move
                    cash, units and cost basis exactly as BUY, SELL, SHORT_SELL
                    and BUY_TO_COVER do. Writing an option (SELL_TO_OPEN) opens
                    a short position as a short sale does; closing it
                    (BUY_TO_CLOSE) covers it. The quantity is units of the
                    underlying (contracts x contract size), the price the
                    per-unit premium. They are allowed on any security.
                    docs/specs/stock-options.md SO-1.
Source of truth     investment_transactions rows; the action's base.
Enforcement         baseInvestmentAction (securities/investment-replay.util.ts)
                    maps each to its base, so applyActionToQuantity,
                    acquisitionCost, computeInvestmentCashImpact and the
                    invested-flow table read the base. SHORT_OPENING_ACTIONS
                    names the actions that open a short (SHORT_SELL,
                    SELL_TO_OPEN), read by the four basis folds and the oversell
                    check in place of a comparison with SHORT_SELL.
Concurrency scope   holding (the holdings advisory lock of the write)
Retry semantics     as any investment write
Crash semantics     as any investment write: one transaction
Failure response    --
Required tests      unit: truth tables A and D row for row in
                    position-basis-replay.spec.ts, holdings.service.spec.ts and
                    investment-report-data.service.spec.ts; the refinement and
                    flow-kind tables in investment-replay.util.spec.ts.
Status              enforced
```

### INV-OPTION-002 -- an expiry closes exactly the position before it

```text
Statement           An EXPIRATION row is allowed only on a security typed
                    OPTION. Its quantity is the absolute position in its account
                    and security just before it in replay order, derived by the
                    server: a request may omit it, and one stating another
                    figure, or a flat position, is refused before anything is
                    written. It takes no price, commission, charge line or
                    funding account, stores a total of 0 and moves no cash. It
                    closes the position at zero: a long realizes minus its
                    remaining basis, a written one realizes its remaining
                    credit, and an unknown basis gives an unknown gain, never
                    zero. No edit may leave a stored EXPIRATION closing anything
                    but exactly the position before it. It is refused in a split
                    and on a schedule. Nothing records an expiry without a
                    person, and an open position past its expiration date is
                    valued as missing a price on every valuation surface. A
                    security with an EXPIRATION row, VOID or not, cannot be
                    retyped away from OPTION.
                    docs/specs/stock-options.md SO-2, SO-5, sections 7.1 and 11.
Source of truth     investment_transactions rows in INVESTMENT_REPLAY_ORDER;
                    securities.security_type and expiration_date.
Enforcement         resolveExpirationWrite (securities/option-expiration-write.ts),
                    called in the write's transaction by
                    InvestmentTransactionsService create, update and the
                    preview, which the AI assistant, MCP and createBulk also
                    reach. EMBEDDED_INVESTMENT_SPLIT_ACTIONS leaves it out,
                    UNSCHEDULABLE_ACTIONS holds it. The folds share
                    expirePosition / expiryRealizedGain
                    (securities/option-expiry.util.ts).
                    validateNoNegativeHoldingsHistory refuses a history in which
                    an EXPIRATION's quantity differs from the position before
                    it. isOptionPastExpiry decides "no current price" for every
                    valuation reader. No cron or read path writes an option row.
                    assertRetypeKeepsExpirations (securities/
                    security-option-terms.ts) refuses the retype in the
                    security update and its AI / MCP preview.
Concurrency scope   holding (the holdings advisory lock of the write)
Retry semantics     as any investment write. A repeated create of the same
                    expiry is refused: resolveExpirationWrite finds the
                    position before it flat, because the first expiry is on or
                    before its date. One dated earlier than a stored expiry
                    leaves that one closing nothing, which the oversell check
                    refuses.
Crash semantics     one transaction: refused before any write
Failure response    400, naming the security and the date (and the derived
                    quantity, in the person's number format, on a mismatch)
Required tests      unit: option-expiration-write.spec.ts (each refusal, the
                    derived quantity, a moved date); investment-transactions
                    .service.spec.ts (create and update refuse before save,
                    split and preview); holdings.service.spec.ts (rebuild,
                    as-of, oversell); option-expiry.util.spec.ts (the expired
                    flag across time zones); one test per valuation surface.
                    PG integration: investment-transactions.integration.spec.ts
                    writes an expiry and reads the holding back closed.
Status              enforced
```

### INV-OPTION-003 -- an exercise or assignment is one linked pair

```text
Statement           An EXERCISE (of a long call or put) or ASSIGNMENT (of a
                    written one) is allowed only on a security typed OPTION
                    with an underlying that is not itself an option, a call or
                    put, and a strike. It writes two rows in one transaction,
                    linked both ways by linked_transaction_id: the option leg
                    (its action, the units, the strike as its price, total 0,
                    no cash, no funding account, no charges) and a stock leg on
                    the underlying in the settlement account (the option's by
                    default, else an investment account of the caller's that
                    holds securities): a long call exercised and a written put
                    assigned BUY, a long put exercised and a written call
                    assigned SELL, at the strike, with the commission, charges,
                    cash and rate of any BUY or SELL. An EXERCISE closes at
                    most the long and an ASSIGNMENT at most the written
                    position open in that account just before it in replay
                    order; no edit may leave either crossing zero. The stock
                    leg is marked by investment_transactions.exercise_leg,
                    set with its link and cleared with it; the column, never
                    the link alone, decides a stock leg (an imported BUY or
                    SELL linked to its accrued-interest INTEREST is none and
                    keeps its cost). Neither
                    realizes: the option's basis or credit moves to the stock
                    leg (INV-OPTION-004). An edit of either leg rewrites both
                    (units, date, accounts, fees); the stock leg's security,
                    price and action follow the option and are never edited
                    alone. A delete of either deletes both. Refused in a split
                    and on a schedule; the stock leg's strike price never
                    stands in for a market quote.
                    docs/specs/stock-options.md SO-3, sections 6.3 and 7.
Source of truth     investment_transactions rows in INVESTMENT_REPLAY_ORDER;
                    securities.security_type, underlying_security_id,
                    option_right and strike_price.
Enforcement         resolveExerciseWrite and assertExercisePairEdit
                    (securities/option-exercise-write.ts), called in the
                    write's transaction under the holdings lock of both
                    accounts by InvestmentTransactionsService create (through
                    createExercise), update (through updateExercise) and the
                    previews, which the AI assistant, MCP and createBulk also
                    reach. remove() and updateStatus() take the linked leg
                    with the row. The folds share exercisePosition
                    (securities/option-exercise.util.ts).
                    validateNoNegativeHoldingsHistory refuses an EXERCISE
                    below zero (the long) and an ASSIGNMENT above it
                    (assignmentCrossesZero). EMBEDDED_INVESTMENT_SPLIT_ACTIONS
                    leaves both out, UNSCHEDULABLE_ACTIONS holds both, and
                    notExerciseStockLegSql keeps the stock leg out of every
                    transaction-derived price. isExerciseStockLeg
                    (securities/investment-replay.util.ts),
                    notExerciseStockLegSql and the client's
                    isOptionStockLegRow all read exercise_leg.
Concurrency scope   holding (the advisory lock of the option's and the
                    settlement account, taken first)
Retry semantics     as any investment write: a repeated create closes the
                    position again and is refused once it is flat
Crash semantics     one transaction: every refusal before the first write
Failure response    400 naming the security, the date and the units open (in
                    the person's number format); 409 when the option's terms
                    or the pair moved under the write
Required tests      unit: option-exercise-write.spec.ts (each refusal),
                    option-exercise.util.spec.ts, position-basis-replay.spec.ts,
                    holdings.service.spec.ts and
                    investment-report-data.service.spec.ts (tables B and C, a
                    put exercise, a call assignment, oversell);
                    investment-transactions.service.spec.ts (create and edit
                    refuse before save). PG integration:
                    investment-transactions.integration.spec.ts writes,
                    edits and deletes a pair and reads holdings and cash back.
Status              enforced
```

### INV-OPTION-004 -- the stock leg carries what the option leg relieved

```text
Statement           The stock leg's basis_adjustment is plus the option basis
                    (long) or credit (written) the option leg relieved on a
                    call, minus it on a put, replayed in INVESTMENT_REPLAY_ORDER
                    in the option's currency. Every fold adds it to the
                    acquiring leg's cost or the disposing leg's proceeds. NULL
                    means unknown (an unpriced opening, an option struck in
                    another currency than its stock): that leg's cost or
                    proceeds is unknown, never the strike trade alone; 0 means
                    known to be nothing. Any create, update, delete, status
                    change, transfer, import or undo of a row of the option,
                    in any account, re-derives it in the same transaction,
                    before the holdings of both securities are rebuilt: the
                    relief is replayed across accounts (a position moved
                    between accounts carries its basis or credit), so an
                    exercise in one account relieves what a trade in another
                    cost. The terms it is derived from (the option's type,
                    right, currency, underlying and strike) cannot change while
                    the option has an exercise or an assignment, VOID or not,
                    and neither can the currency of a stock holding a stock
                    leg.
                    docs/specs/stock-options.md SO-6, section 6.3.
Source of truth     the option position's rows; the stored column is a cache
                    of them.
Enforcement         syncExerciseBasisAdjustments
                    (securities/option-exercise-basis.ts), called first by
                    HoldingsService.rebuildScopesFromTransactions,
                    rebuildAccountsFromTransactions and rebuildFromTransactions,
                    the one door every ledger write, import, delete and undo
                    already shares; it picks the exercises by the option's
                    security, whatever account the rebuilt position is in,
                    and the changed stock positions join the rebuild.
                    exerciseLegAccountIds (same file) names the stock legs'
                    accounts, by the option, for the opening lockHoldingScope
                    of create, update, remove, updateStatus, transferSecurity,
                    the transfer-pair edit, createExercise, updateExercise,
                    lockEmbeddedHoldingScopes, the create undo and the
                    rebuild's own first lock, so the sync's leg write never
                    precedes a new advisory lock. acquisitionCost,
                    exerciseBasisAdjustment and exerciseProceedsAdjustment
                    (securities/investment-replay.util.ts) are the one
                    reading, on a row isExerciseStockLeg names: a BUY or SELL
                    stored with exercise_leg and still linked, so a linked
                    row without the column reads no adjustment. assertExercisedTermsUnchanged and
                    assertExerciseStockCurrencyUnchanged (securities/
                    security-option-terms.ts) refuse the change in the
                    security update's transaction, under its row lock, and in
                    its AI / MCP preview (SecuritiesService
                    .assertOptionHistoryKept). Not yet holding the leg
                    accounts first: TransferPairLinkService.linkPair (row
                    locks before any advisory lock) and the delete and edit
                    undos, which take no opening holdings lock.
Concurrency scope   holding (the rebuild's advisory lock)
Retry semantics     idempotent: re-derived from the rows, written only when it
                    differs
Crash semantics     inside the caller's transaction
Failure response    none of its own
Required tests      unit: option-exercise-basis.spec.ts (an exercise in
                    another account of the option named),
                    security-option-terms.spec.ts and securities.service
                    .spec.ts (the refusals, update and preview), the lock
                    cases in investment-transactions.service.spec.ts,
                    holdings.service.spec.ts and action-history.service
                    .spec.ts. PG integration:
                    investment-transactions.integration.spec.ts edits the
                    opening BUY_TO_OPEN's price, once with the call moved to
                    and exercised in another account, and reads the stock
                    leg's adjustment and the stock's average cost back.
Status              enforced
```

### INV-OPTION-005 -- an employee option is in no total

```text
Statement           An employee stock option (security type EMPLOYEE_OPTION)
                    is tracked by its own summary and is in no valuation
                    total: not net worth (current, daily, sampled, monthly,
                    breakdown, the brokerage snapshot), the portfolio summary
                    and its holdings, an account's market value, the sector,
                    country and asset-class weightings, the account balances
                    report, the investment report, Monte Carlo, the holdings
                    summary, or the dashboard, AI assistant and MCP reads
                    built on them. Its rows (OPTION_GRANT, OPTION_VEST,
                    OPTION_EXERCISE, OPTION_EXPIRE) move no cash and no shares,
                    and live only on an EMPLOYEE_OPTION security. A position
                    in one is skipped where positions are valued, neither
                    counted nor named unpriced: the total is complete without
                    it. docs/specs/stock-options.md SO-4, section 3 decision 3.
Source of truth     securities.security_type; the four OPTION_* actions.
Enforcement         Write side: the four actions are outside
                    SHARE_MOVING_ACTIONS and move no cash in any fold;
                    assertOptionEventSecurity
                    (securities/employee-option-write.ts) refuses them on any
                    other security, and any other action on an
                    EMPLOYEE_OPTION, in InvestmentTransactionsService create
                    and update (form, bulk, AI, MCP) and in
                    createEmbeddedForSplit; a split and a schedule refuse the
                    four outright; the QIF importer types the security of an
                    event (typeImportedOptionEventSecurity, refused when the
                    security already has any other row, VOID included) and
                    holds every other row to assertOptionEventSecurity.
                    Never more exercised than vested: every writer of a
                    grant's rows (create, update, remove, updateStatus, the
                    employee exercise, and the undo and redo of an
                    investment entry) refuses a write that leaves the grant
                    exercising more options beyond its vests, on some
                    exercise day, than before the write
                    (beginGrantExerciseGuard and firstDeepenedOverExercise,
                    securities/employee-option-over-exercise.ts, read
                    before the write and judged after it in its
                    transaction). A grant already over-exercised can still
                    have a row edited or voided, or a partial vest added. A
                    file import (QIF, Money) records the history as the
                    file has it and takes no over-exercise refusal. The
                    undo and redo also hold each restored row to
                    assertOptionEventSecurity. Read side: one list,
                    UNVALUED_SECURITY_TYPES / isUnvaluedSecurity
                    (securities/unvalued-security.util.ts), read by every
                    position-valuing loop: NetWorthService
                    (foldDailyInvestments, foldInvestmentBreakdown,
                    recalculateBrokerageAccount),
                    PortfolioCalculationService.calculateHoldingsWithValues,
                    PortfolioService.getAccountMarketValues,
                    SectorWeightingService, AccountBalancesReportService
                    (positionsAsOf, in SQL with the list as a parameter),
                    InvestmentReportDataService, MonteCarloService and
                    HoldingsService.getHoldingsSummary. No source guard holds
                    a new valuation surface to the list.
Concurrency scope   none (a read rule and a refusal inside the write)
Retry semantics     n/a
Crash semantics     the refusal runs inside the write's transaction, before
                    its first write
Failure response    400 naming the Employee Stock Option type
Required tests      unit: unvalued-security.util.spec.ts, and one case per
                    surface in net-worth.service.spec.ts (daily, breakdown,
                    brokerage snapshot), portfolio-calculation.service.spec.ts,
                    portfolio.service.spec.ts, sector-weighting.service.spec.ts,
                    account-balances-report.service.spec.ts,
                    investment-report-data.service.spec.ts,
                    monte-carlo.service.spec.ts and holdings.service.spec.ts;
                    employee-option-write.spec.ts,
                    employee-option-over-exercise.spec.ts,
                    investment-transactions.service.spec.ts,
                    action-history.service.spec.ts (the undo and redo) and
                    import-investment-processor.service.spec.ts (the
                    refusals). PG integration:
                    employee-options.integration.spec.ts (a grant moves no
                    cash and stores no holding; a VOID crossing, and an undo,
                    that would over-exercise is refused) and
                    employee-options-imported-history.integration.spec.ts
                    (an imported over-exercise takes an edit, a VOID and a
                    partial vest, and refuses a second exercise).
Status              enforced
```

### INV-TRANSFER-001 -- both legs, one decision

```text
Statement           A transfer's legs share the VOID boundary, and any balance
                    movement is decided once for the pair. Reconciliation states
                    (PENDING/CLEARED/RECONCILED) are deliberately per-ledger and
                    are not mirrored -- only VOID inclusion is shared.
Source of truth     the two linked transactions rows
Enforcement         The balance decision is made once per pair, keyed on VOID.
                    Creating a VOID transfer moves neither balance
                    (transaction-transfer.service.ts skips both updateBalance
                    calls when status is VOID). A status edit crossing the VOID
                    boundary mirrors the counterpart leg and a split parent's
                    transfer children (applyVoidTransitionToMirrorLeg,
                    applyParentStatusToTransferCounterparts in
                    transaction-reconciliation.service.ts). Only VOID-ness
                    itself is shared: entering VOID writes VOID onto the
                    counterpart, but leaving it writes UNRECONCILED with no
                    reconciled date, never the CLEARED/RECONCILED status chosen
                    for the leg the user opened -- the same rule covers
                    updateTransfer's inline pairing and the bulk path's
                    dragged-in mirror legs (#2071). markCleared / reconcile
                    / unreconcile deliberately do NOT mirror, because a reconcile
                    state is per-ledger. Guards: deletion-balance.guard.spec.ts,
                    investment-void-classification.guard.spec.ts,
                    void-status-transition.util.ts.
                    The crossing is decided on the LOCKED status, never on a read
                    taken before the row lock (A26-M09): the bulk status update
                    discovers its lock set structurally (every mirror leg and every
                    leg of a selected split parent, whatever its status), takes the
                    holdings advisory lock, locks the split parents and then the
                    rest, and only then expands the crossing; a row the locked
                    expansion names outside that set is refused with 409. addSplit
                    and updateSplits write the new counterparts with the locked
                    parent's status, not the caller's copy.
                    An account delete counts its rows again inside the deleting
                    transaction, after lockAccountsForBalanceWrite on the account
                    (the lock a row writer's balance update and FK check conflict
                    with), so a sync or import that wrote a transfer leg into it
                    is refused rather than cascaded away, leaving the other leg
                    one-sided (A26-M19):
                    backend/test/integration/account-delete-race.integration.spec.ts.
                    A conversion between a transaction and a transfer leg
                    (TransactionConversionService) creates or removes the
                    counterpart in the same transaction as the row's rewrite,
                    posting the pair from the create's column set and reversing
                    the removed leg through removeLockedTransactionLeg; a VOID
                    row moves nothing in either direction:
                    backend/test/integration/transaction-conversion.integration.spec.ts.
                    An investment's cash leg never carries split lines: the
                    register edit (TransactionsService.update with splits),
                    updateSplits, addSplit and removeSplit refuse it under the
                    parent's row lock, before any write, with
                    investmentCashLegLocked. A transfer line on the leg put
                    money in another account the trade never paid there, and
                    deleting the trade deleted the leg and left that line's
                    counterpart unlinked with its amount still in the balance.
                    A cash leg split before that refusal is held too: a new
                    amount on its transfer line's leg (updateSplitTransferLeg,
                    which re-totals the parent) and a single delete of that leg
                    (remove(), which deletes a split line's leg with its parent)
                    are refused the same way. Such a leg returns to a plain row
                    through the register edit with an empty split array, which
                    removes each transfer line's leg with its balance and keeps
                    the leg's amount. Until then every write of its trade is
                    refused before it writes (assertInvestmentCashLegsNotSplit,
                    investmentCashLegSplit: update, updateStatus, remove,
                    removeAll and the update and delete previews in
                    investment-transactions.service.ts), since a delete would
                    strand the lines' legs, an edit re-total the leg under them
                    and the VOID mirror skip a split parent:
                    backend/test/integration/investment-cash-leg-direct-edit.integration.spec.ts.
Concurrency scope   per transfer pair
Failure response    consistent balances across the pair on every VOID transition.
Required tests      Per status-changing path, both legs' balances stay consistent
                    across a VOID transition, including the split-transfer variant
                    that links through the split parent rather than a mirror leg.
                    Two connections, a status change committing between the
                    caller's read and the row lock (bulk VOID of a pair, addSplit,
                    updateSplits): backend/test/integration/void-crossing-lock.integration.spec.ts.
Status              enforced
```

The statement was narrowed on purpose. "Both legs share one status" was too broad:
a reconcile state is genuinely per-ledger (a cross-owner transfer's two ledgers
reconcile independently), and only the VOID boundary -- where money either moved
or did not -- is shared. See `docs/financial-semantics.md` section 11, "Editing one row must not leave
the pair describing two different events".

### INV-ACCOUNTDELETE-001 -- a delete takes nothing it was not asked to

```text
Statement           Permanently deleting an account removes only the account
                    (and a loan or mortgage's own payment schedule). An account
                    any ledger row or any scheduled transaction names is refused,
                    with the count, and the reader is told to close it instead.
Source of truth     transactions, investment_transactions, scheduled_transactions,
                    scheduled_transaction_splits and scheduled_transaction_overrides
                    rows naming the account
Enforcement         AccountsService.delete runs one transaction: the account's
                    lockAccountsForBalanceWrite, assertAccountUnreferenced (one
                    409 RECORD_IN_USE with a count per kind, from
                    findAccountReferences over ACCOUNT_REFERENCES in
                    accounts/account-references.ts, which the spec checks
                    against schema.sql), the loan's own
                    schedule as the locked row names it (removeWithoutHistory),
                    then the account. A refusal, or a failure to remove that
                    schedule, writes nothing. After the commit the schedule's undo
                    entry is written, awaited, before the account's, whose snapshot
                    drops the pointer to it, so undo restores the loan and then
                    the schedule. A row insert's FK lock
                    conflicts with the account lock (see INV-TRANSFER-001). The
                    schedule count is countSchedulesReferencingAccounts
                    (backend/src/accounts/account-schedule-references.ts), one
                    indexed lookup per reference, unioned: a schedule paid from
                    the account (ON DELETE CASCADE), a scheduled transfer into it
                    (ON DELETE SET NULL, which turned the transfer into an
                    uncategorized plain transaction), an investment funded from it
                    (no action: the delete failed on the FK), a split line
                    transferring into it (ON DELETE CASCADE, which left the other
                    schedule's lines short of its amount), a split line trading in
                    it (investment_brokerage_account_id, no action), or a pending
                    split override's line transferring into it or trading in it
                    (scheduled_transaction_overrides.splits[].transferAccountId
                    and .investment.brokerageAccountId,
                    matched case-insensitively; an override of a slot before
                    next_due_date, or with is_split false, never posts those lines
                    and is not counted, while a NULL is_split follows the
                    schedule's and counts) (#2028). That JSONB has no foreign
                    key, so an override write share-locks every account its lines
                    transfer into or trade in, owned by the schedule's user, and refuses a
                    missing one, over the lines the saved override will post
                    (lockOverrideLineAccounts in
                    backend/src/scheduled-transactions/override-line-brokerages.ts):
                    it either commits before the delete's count or waits and finds
                    the account gone.
                    The delete also refuses on rows that keep an account id with
                    no foreign key: transaction_rules (condition, actions),
                    custom_reports.filters and investment_reports.config
                    (matched as text, LIKE), the trade account ids of
                    email_receipt_parsers.definition (read from their JSON
                    paths, not text), the trade account of a waiting
                    ai_review_requests.proposal (kind email_trade; status
                    pending, claimed or proposed and not past expires_at,
                    read from $.trade.accountId, so an approval is not left
                    to fail at confirm with a 404; the category delete reads
                    the proposal's category paths the same way, in
                    ai-review/ai-review-proposal-paths.ts; the payee and
                    security deletes read $.action.descriptor.payeeId and
                    .securityId of the same waiting requests), and
                    monte_carlo_scenarios.account_ids (a UUID[], matched with
                    ANY). Nothing locks the account row
                    for a save of one of these, so a save that names the account
                    while the delete runs is not blocked: it can commit after
                    the count and leave a dangling id.
                    The list's canDelete and GET /accounts/:id/can-delete read the
                    same counts, so the delete action is not offered for a refused
                    account.
                    Unenforced: a rule-run undo that rewinds a schedule cursor
                    re-inserts the overrides the advance pruned
                    (backend/src/scheduled-transactions/schedule-cursor.ts) without
                    checking their lines' accounts, so one naming an account
                    deleted since comes back pointing at nothing.
Concurrency scope   account
Failure response    400 (404 for an override line naming a missing account),
                    nothing written
Required tests      PG integration per referencing column, that a loan's own
                    schedule is left out and goes with the loan, and that a
                    refused loan keeps it; two connections for an override write
                    against the delete's lock, both ways:
                    backend/test/integration/account-delete-schedules.integration.spec.ts;
                    the ledger re-count under the lock:
                    backend/test/integration/account-delete-race.integration.spec.ts.
Status              partial
```

### INV-SPLITFX-001 -- a split transfer line credits what arrived

```text
Statement           A split's transfer line moves `amount` (parent currency).
                    Its counterpart is the line's stated `transferTargetAmount`,
                    signed opposite to the line, at the implied rate
                    roundFxRate(received / |amount|); without one it is the
                    market conversion for the parent's date, and no rate refuses
                    the write. A same-currency line moves the same amount on both
                    sides; zero on one side only is refused; a received amount on
                    a line that is not a transfer is refused.
Source of truth     The counterpart transactions row (amount, exchange_rate),
                    linked through transaction_splits.linked_transaction_id.
Enforcement         TransactionSplitService.resolveSplitTransferAmount, called
                    by createSplits and addSplit, over
                    statedSplitTransferCounterpart for a stated figure;
                    assertTargetAmountOnTransfer in
                    validateSplits and addSplit. The rules follow the plain
                    transfer's toAmount (TransactionTransferService.resolveTransferFx).
                    Editing the counterpart leg from its own account
                    (TransactionTransferService.updateSplitTransferLeg) follows
                    the same reading in a cross-currency pair: `toAmount` is the
                    leg's amount, `amount` is the line's, and the leg stores the
                    implied rate.
Concurrency scope   The parent row (lockTransactionRow) on every replacement.
Retry semantics     A replacement is one transaction; a retry rewrites the same
                    lines.
Crash semantics     Nothing commits before the counterparts are written.
Failure response    400 (transferRateUnavailable, transferSameCurrencyMustConserve,
                    transferAmountsMustAgreeOnZero, transferImpliedRateInvalid,
                    splitTransferTargetAmountRequiresTransfer), before any write.
Required tests      transaction-split.service.spec.ts "transferTargetAmount";
                    transaction-transfer.service.spec.ts "form payload";
                    split-transfer-received-amount.integration.spec.ts.
Status              enforced
```

Spec: `docs/specs/split-cross-currency-transfer.md`.

### INV-SPLITFX-002 -- a recorded received amount survives a rewrite

```text
Statement           A split write replaces every line. A line that continues a
                    recorded one keeps the received amount its counterpart holds
                    unless the caller states another: the server fills it for a
                    line with the same target and amount whose parent account is
                    unchanged, a line stating its own figure claims its recorded
                    match first, and the client sends back what it loaded. A
                    received amount belongs to one currency pair: the client tags
                    it with the parent currency it was stated against, neither
                    shows nor sends it for another, and restores it when the
                    parent returns to that currency with the line unchanged
                    (same counterpart account, same amount); a line pointed at
                    another account starts empty. A
                    duplicate or quick fill copies none. Undo compares it, so an
                    edit of that figure alone is refused like any leg change.
Source of truth     The counterpart's amount before the replacement deletes it.
Enforcement         carryRecordedReceivedAmounts through
                    TransactionSplitService.withRecordedReceivedAmounts, in
                    updateSplits and TransactionsService.update, inside the
                    replacement's transaction after the parent lock;
                    useSplitTransferFxAutofill (transferTargetFromCurrency,
                    the stated-figure restore); toSplitRows receivedAmountsIn;
                    splitsEqualByValue over snapshotTransaction's receivedAmount.
Concurrency scope   The parent row.
Retry semantics     Idempotent: a retry carries the same figure.
Crash semantics     --
Failure response    --
Required tests      split-received-amount.util.spec.ts; the integration cases
                    "re-save omits it", "amount changed", "parent moves to
                    another account"; SplitEditor.crossCurrency.test.tsx; the hook
                    tests; action-history.service.spec.ts "changed only what a
                    line received"; TransactionForm.test.tsx received amounts.
Status              enforced
```

### INV-SPLITFX-003 -- only the owner reads a split line's counterpart

```text
Statement           A read returns a split transfer line's counterpart (`id`,
                    `amount`, `currencyCode` and nothing else) only on the
                    reader's own split. A joint reader sees the owner's split
                    but cannot edit its lines, and the counterpart may sit in an
                    account of the owner's that was never shared.
Source of truth     transactions.user_id of the split parent.
Enforcement         TransactionsService.attachSplitCounterpartAmounts (findOne)
                    and ownSplitCounterpartsOnly (findAll).
Concurrency scope   --
Retry semantics     --
Crash semantics     --
Failure response    The counterpart is null.
Required tests      split-received-amount.util.spec.ts "ownSplitCounterpartsOnly";
                    the integration "joint reader" cases (findOne and findAll).
Status              enforced
```

### INV-SCHEDSPLITFX-001 -- a posted occurrence credits what was stated

```text
Statement           A posted occurrence's cross-currency transfer line credits
                    the received amount stated for it: the inline line's figure
                    (the Post dialog); else, for an inline line that states none
                    and continues an override line (same id, target and amount),
                    or for a posting with no inline lines, the override line's
                    figure while it applies (INV-SCHEDSPLITFX-002); else the
                    market conversion for the posting date. No rate and no
                    figure refuses the posting. A template line states none.
Source of truth     The posted counterpart transactions row (amount,
                    exchange_rate), as for INV-SPLITFX-001.
Enforcement         ScheduledTransactionsService.post passes the figure as the
                    posted line's transferTargetAmount (overrideReceivedAmounts)
                    to TransactionsService.create, so the conversion and every
                    refusal are statedSplitTransferCounterpart's
                    (transactions/split-transfer-stated-amount.ts), the function
                    a hand-entered split runs.
Concurrency scope   The posting's transaction: the occurrence claim, the money
                    and the schedule cursor commit together (INV-OCCURRENCE-001).
Retry semantics     As INV-OCCURRENCE-001: the occurrence key refuses a second
                    posting.
Crash semantics     Nothing commits before the counterpart is written.
Failure response    400 before any write (transferRateUnavailable and the
                    refusals of INV-SPLITFX-001).
Required tests      scheduled-transactions.service.spec.ts "a transfer line's
                    received amount at posting";
                    scheduled-split-received-amount.integration.spec.ts
                    (credited figure, refusal that wrote nothing, auto-post path).
Status              enforced
```

Spec: `docs/specs/scheduled-split-received-amount.md`.

### INV-SCHEDSPLITFX-002 -- an override's figure belongs to one pair

```text
Statement           An override line's transferTargetAmount is stored beside
                    the currency pair it was stated for
                    (transferTargetFromCurrency, transferTargetToCurrency),
                    derived on the server from the schedule's account and the
                    line's target; a request naming the pair is refused by the
                    DTO. The figure applies only while both accounts still have
                    that pair; otherwise, and for a figure with no recorded
                    pair, it is ignored. A line a posting would refuse is
                    refused when the override is saved; a same-currency line
                    stores no figure. The override editor saves only a figure
                    the user typed or the override already held, never one it
                    prefilled from a rate (transferTargetDerived).
Source of truth     scheduled_transaction_overrides.splits (JSONB).
Enforcement         stampOverrideReceivedAmounts inside the override's write
                    transaction, after lockOverrideLineAccounts, on the
                    lines a request sends (stored lines keep their pair);
                    applicableReceivedAmount on every read
                    (scheduled-transactions/scheduled-split-received-amount.ts).
                    rekeyOverrideSplits carries the keys through a template save.
Concurrency scope   The override row; the target accounts are share-locked.
Retry semantics     Idempotent: a retry stores the same figure and pair.
Crash semantics     --
Failure response    400 before the write (splitTransferTargetAmountRequiresTransfer,
                    transferSameCurrencyMustConserve,
                    transferAmountsMustAgreeOnZero, transferImpliedRateInvalid).
Required tests      scheduled-split-received-amount.spec.ts;
                    scheduled-transaction-override.service.spec.ts "a transfer
                    line's received amount"; scheduled-transaction-override.dto.spec.ts
                    "received amount"; the integration "pair is not the
                    accounts' pair" case; splitSerialization.test.ts;
                    OverrideEditorDialog.crossCurrency.test.tsx "saves no
                    figure for a prefill the user left alone".
Status              enforced
```

### INV-SCHEDSPLITFX-003 -- the occurrence reports its received amount

```text
Statement           An occurrence's transfer line carries receivedAmount and
                    receivedCurrencyCode (the target's currency) when a figure
                    applies under INV-SCHEDSPLITFX-002, and neither otherwise.
                    No consumer derives one from the line amount, which is in
                    the schedule's currency. The balance forecast charts an
                    account that only receives such a line by the stated figure
                    and keeps its crossCurrencyTransfer gap without one. A
                    delegate who cannot read the target account is sent neither
                    the figure nor its pair. The client's cash-flow forecast
                    reads the figure from the override's splits and applies the
                    same pair test, so the two forecasts agree.
Source of truth     ScheduledOccurrenceService (INV-OCCURRENCE-003).
Enforcement         effectiveTransferLines; BalanceForecastService and
                    deltaFor (accounts/balance-forecast.util.ts);
                    statedLineCredit (frontend lib/forecast.ts);
                    DelegateScheduledTransferMaskInterceptor, which also walks
                    the overrides a schedule carries.
Concurrency scope   --
Retry semantics     --
Crash semantics     --
Failure response    The fields are absent; the forecast reports the gap with
                    its pair.
Required tests      scheduled-occurrence.service.spec.ts "a transfer line's
                    stated received amount"; balance-forecast.service.spec.ts
                    "a line into an account in another currency";
                    forecast.test.ts "a line stating what the target receives";
                    delegate-scheduled-transfer-mask.interceptor.spec.ts.
Status              enforced
```

### INV-REDEEM-001 -- a redemption's accrued interest moves cash once

```text
Statement           A REDEEM carrying accrued interest produces exactly one cash
                    transaction, for proceeds plus interest, and the interest is
                    counted exactly once as interest income.
Source of truth     the REDEEM row and its linked INTEREST companion
Enforcement         disposalCashAmount (securities/accrued-interest.util.ts) is
                    the only place the two are added; the companion is written
                    with transaction_id null, so it can produce no second cash
                    row. accrued-interest.guard.spec.ts fails a hand-rolled
                    addition elsewhere. The companion is created, statused and
                    deleted with the redemption inside one withScopedDb.
Concurrency scope   per redemption pair
Retry semantics     None needed: create, edit and delete each run in one
                    transaction, and the companion has no independent write path.
Crash semantics     Before commit, neither row exists. After commit, both rows
                    and the single cash row exist. There is no mid-state where a
                    companion exists without its redemption.
Failure response    400 before any write for a non-REDEEM action, a negative
                    value, or a row embedded in a split.
Required tests      docs/specs/redemption-accrued-interest.md section 6.
Status              enforced
```

### INV-DELEGATION-001 -- a grantee's write is authorized where it is written

```text
Statement           A write made on another owner's ledger by a grantee (a
                    cross-owner transfer, a joint-register row) commits only if
                    the grant that authorizes it is still held when it commits;
                    once a revoke has committed, nothing the grantee started
                    lands, and a revoked delegation is never re-instated by a
                    settings save.
Source of truth     account_delegates and account_delegate_grants.
Enforcement         CrossOwnerAccessService.assertAccessStillHeld, on the
                    write's own manager under the system bypass, after its row
                    locks and before its first write: FOR SHARE on the
                    delegation and grant rows, so a revoke (a DELETE of the
                    delegation) waits for the write or the write sees the grant
                    gone and refuses with the first check's 404 / 403. Called
                    from writeTransferLegs, the connected cross-owner edit and
                    delete, and the joint register's create, update, remove and
                    cleared toggle (through the beforeWrite hook of the
                    TransactionsService operation it reuses; update, remove and
                    the toggle also refuse a row the owner moved out of the
                    joint account), the grantee's move of an own row into a
                    joint account (the create half's beforeWrite, in the
                    same transaction as the original's delete), and the
                    joint category create (the
                    beforeWrite hook of CategoriesService.create, which also
                    re-reads categories_can_create FOR SHARE on the
                    delegation). Delegation section and capability flags are
                    one conditional UPDATE keyed on the owner (A26-M05);
                    createDelegate's link reads the login FOR UPDATE, and
                    resetDelegatePassword decides "no other owner" in the
                    transaction that writes the credential, after the
                    delegation FOR SHARE and the login FOR NO KEY UPDATE (which
                    conflicts with the link's FOR UPDATE but not with a token
                    rotation's foreign-key FOR KEY SHARE).
Concurrency scope   per delegation; per login for a link against a reset
Failure response    404 / 403, nothing written.
Required tests      Under the unprivileged role with RLS enforced, the owner's
                    change committed between the grantee's authorization and the
                    write: backend/test/integration/delegated-write-recheck.integration.spec.ts.
                    A link and a reset of one login forced to interleave on its
                    row lock, in both orders:
                    backend/test/integration/delegate-password-reset-race.integration.spec.ts.
Status              enforced
```

Both gaps left open by the 2026-10 remediation split are closed. The joint
category create passes a `beforeWrite` hook to `CategoriesService.create`, and
the recheck spec commits a revoke, a withdrawn capability and an un-shared
account between its authorization and its write. `resetDelegatePassword`
re-reads the delegation, locks the login and counts the login's other owners
inside the transaction that writes the credential, so a link that commits first
refuses the reset (403, password unchanged) and a link that comes second finds
the login already delegated and leaves the credential alone. Only the link waits
on that lock: an account or a delegation the login itself comes to own is
inserted under the foreign key's FOR KEY SHARE, which does not conflict with it.

### INV-DELEGATION-002 -- a linked half joins a figure only when the reader may open it

```text
Statement           A brokerage and its cash account are one portfolio, so an
                    investment read that names one half covers both. While a
                    delegate acts, the other half is added only when their
                    delegation grants READ on it; with one half granted, the
                    other's balance, holdings and trades are in no total,
                    series, count or list row. What a trade paid between the
                    halves is then money in or out of the scope, never a
                    market move. A trade's funding account the delegate may not
                    open is the "Hidden account" stub, with its id alone. An
                    owner's read always covers the pair, and shows the account.
Source of truth     account_delegate_grants (can_read) of the delegation the
                    access token names.
Enforcement         JwtStrategy.validate loads the granted account ids on every
                    acting request; RequestContextInterceptor puts them in the
                    request context as readableAccountIds (missing reads as
                    none). The widening is written once, in
                    securities/investment-scope.util.ts
                    (resolveInvestmentScopeAccountIds, missingLinkedHalves), and
                    drops an account outside that set. It is ambient, not a
                    parameter, so a read path cannot forget to pass it. The
                    portfolio memo, the intraday cache and the in-flight daily
                    valuation carry the set in their keys
                    (readableAccountsKey), so an answer made under one set of
                    grants is not served under another.
                    loadExternalFlowSubtotals adds the settlements between a
                    divided pair's halves while a delegate acts
                    (securities/divided-pair-flow.util.ts). A cash half with
                    no brokerage in scope is reported as an account of its own
                    (dividedCashHalves), so its balance is net invested, not
                    gain; a brokerage with no cash half in scope draws no flow
                    from its own ledger rows (dividedBrokerageIds).
                    linked-pair-widening.guard.spec.ts fails a hand-written
                    widening in securities/, net-worth/ or investment-reports/.
                    InvestmentTransactionsService.findAll ends with
                    hideUnreadableFundingAccounts (same file). The settlement
                    currency stays on the row: it is the unit of the trade's own
                    exchange rate.
Unenforced paths    GET /transactions and GET /transactions/:id: a split line
                    carries its investment row and security whole
                    (registerRowsQuery, findOne), so a delegate who may open the
                    cash account alone reads the brokerage's trade.
                    GET /scheduled-transactions, /due and /upcoming: a scheduled
                    trade carries investmentFundingAccount whole, name and
                    balance, readable or not.
                    DelegateScheduledTransferMaskInterceptor masks transfer
                    counterparts only.
Concurrency scope   per request: a grant changed mid-request applies to the next
Failure response    none: the figure covers the readable half
Required tests      backend/test/integration/delegate-linked-half.integration.spec.ts
                    (each surface as owner, as a delegate with both halves, and
                    with either half alone; and each shape a trade settles in,
                    over one half; the report summary through its route, over
                    real grants; the funding account of a register row),
                    investment-scope.util.spec.ts,
                    investment-transaction-summary.controller.spec.ts,
                    portfolio.service.spec.ts (a grant added inside the memo's
                    minute), jwt.strategy.spec.ts,
                    request-context.interceptor.spec.ts. Missing: a case for
                    each unenforced path.
Status              partial
```

The accounts a request names are narrowed separately, by each controller
(`scopeIds`, or `delegateReadableAccountScope` for the report summary).

### INV-RECONCILE-001 -- while the strict lock is on, a reconciled transaction is not altered

```text
Statement           While user_preferences.lock_reconciled_transactions is true,
                    no request may change a RECONCILED transaction of that user:
                    not its fields, not its splits, not its existence, and not
                    its status -- unreconciling included, since an escape hatch
                    one click from the row is not a lock. Turning the preference
                    off is the only way through, and that is a deliberate
                    decision about the whole ledger rather than an accident on
                    one row.
Source of truth     transactions.status, read from the row locked by the writing
                    transaction; user_preferences.lock_reconciled_transactions
                    for whether the lock applies.
Enforcement         assertReconciledRowsMutable / assertReconciledIdsMutable /
                    assertReconciledRowsMatchingMutable
                    (backend/src/transactions/reconciled-lock.util.ts), called
                    inside each mutation's own withScopedDb, after the row lock
                    and before the first write.
                    backend/src/transactions/reconciled-lock.guard.spec.ts
                    enumerates the covered entry points, extracts each method's
                    body and fails when one stops asking -- and separately fails
                    when an assertion sits before its transaction opens.
                    Covered: TransactionsService.update / remove,
                    TransactionReconciliationService.applyStatusTransition (the
                    resolver behind clear / reconcile / unreconcile and
                    PATCH :id/status) and its bulkReconcile,
                    TransactionTransferService.removeTransfer /
                    updateTransfer and each branch they hand off to, scanned on
                    its own (updateSplitTransferLeg,
                    updateConnectedCrossOwnerTransfer, updateFrozenTransferLeg,
                    removeCrossOwnerTransfer; the delete of a
                    split-transfer leg is TransactionSplitService.removeSplit,
                    listed below; an assertion in one
                    branch no longer satisfies the whole route, A26-M11). A
                    cross-owner leg is asked under its own owner's setting,
                    since each owner reconciles their own statement.
                    TransactionBulkUpdateService.bulkUpdate /
                    bulkDelete, TransactionSplitService.updateSplits / addSplit /
                    removeSplit, and the transfer legs a split parent holds in
                    other accounts: deleteSplitSideEffects (behind updateSplits,
                    the update with splits, remove, the conversion and
                    bulkDelete) and removeSplit lock and ask every leg they
                    delete or relink before the first write (issue #2039),
                    the mirror transfer leg or investment cash leg a VOID
                    crossing writes, on the status route, the generic update
                    and InvestmentTransactionsService.updateStatus
                    (assertMirrorLegVoidTransitionMutable before the first
                    write, and applyVoidTransitionToMirrorLeg again before it
                    writes the leg; issue #2072),
                    ActionHistoryService.undoTransactionUpdate (undo
                    and redo of a transaction edit), ActionHistoryService.undoBulkUpdate
                    (undo and redo of a bulk update, every row of the snapshot
                    locked first),
                    InvestmentTransactionsService.updateEmbeddedSplitParent (the
                    split parent's amount recomputed when an embedded investment
                    row changes), CategoriesService.reassignCategoryRows (a
                    category delete with reassign and the reassign route),
                    PayeesService.mergePayees and
                    PayeeAutoMergeService.applyGroup (issue #2709), and
                    confirmProvisionalLeg (a banking or investment file
                    confirming an estimated transfer leg, issue #3302).
                    undoTransactionUpdate, undoBulkUpdate,
                    updateEmbeddedSplitParent, reassignCategoryRows and
                    confirmProvisionalLeg
                    receive an ambient EntityManager
                    rather than opening their own withScopedDb, so the guard scans
                    them with a `beforeWrite` marker -- the assertion must precede
                    the method's first write. The AI assistant, the MCP tools and
                    the joint register reach the ledger through these same methods,
                    so they inherit the refusal rather than needing their own.
                    The backup restore is deliberately exempt: it rewrites the
                      whole ledger under withPreserveTimestamps, and a
                      per-row refusal there would produce a half-restored
                      database, which is worse than the thing the lock prevents.
Concurrency scope   per transaction row, under the same lock as the write
Retry semantics     A refusal is terminal, not retryable: the answer does not
                    change until the user changes the preference. Nothing is
                    written, so a client retry is harmless.
Crash semantics     Not applicable -- the guard writes nothing. A crash before
                    commit rolls back the whole mutation, guard included.
Failure response    409 Conflict, errors.transactions.reconciledLocked
Required tests      Unit: the guard refuses on a reconciled row, allows the same
                    write with the lock off, refuses a mixed set on the strength
                    of one reconciled row, and does not read the preference when
                    no row is reconciled
                    (backend/src/transactions/reconciled-lock.util.spec.ts).
                    Service: a refusal leaves the row and the balance untouched
                    (backend/src/transactions/transaction-reconciliation.service.spec.ts,
                    "the strict reconciled lock"). Source scan: every listed
                    entry point still asks, inside its transaction
                    (backend/src/transactions/reconciled-lock.guard.spec.ts),
                    now including the undo/redo and embedded-investment paths.
                    A reconciled split-transfer leg refuses the removal of
                    either line and the replacement of the set, writing
                    nothing: backend/test/integration/remove-split-line.integration.spec.ts.
                    Still owed: a two-connection test that the refusal holds
                    against a concurrent write.
Status              enforced
```

### INV-FX-001 -- an unavailable rate is not 1:1

```text
Statement           A cross-currency value must never become a valid-looking 1:1
                    value, and an unconverted amount must never be returned under
                    the target currency's label. Nor may a valuation date be
                    priced by an observation struck AFTER it (look-ahead), nor by
                    one older than FX_MAX_RATE_AGE_DAYS: both produce a
                    valid-looking figure from evidence that does not describe the
                    date, which is the same failure wearing a timestamp.
Source of truth     exchange_rates
Enforcement         The 1:1 half is enforced. Consumers return null on an absent
                    rate, and accumulate through FxAggregate. net-worth.service.ts
                    convertCurrency returns number | null (the `result ?? amount`
                    fallback is gone); portfolio-calculation.service.ts returns
                    null when neither direct nor reverse rate exists (the `: 1`
                    else-branch is gone). A scanning guard,
                    common/fx-fallback.guard.spec.ts, bans `?? amount` beside a
                    conversion, `rate ... : 1` / `?? 1`, and an unreviewed
                    `1 / reverse` reciprocal, and asserts each reviewed
                    reciprocal returns null when neither direction exists.
                    The date half is enforced by
                    common/time-series/fx-rate-resolver.ts (resolveFxRate), the
                    one door: historical mode takes the newest observation dated
                    on or before the date, in either stored direction, within
                    FX_MAX_RATE_AGE_DAYS, and answers `unknown` with a named
                    reason otherwise; live mode takes the freshest observation
                    under the same bound. rate-index.util.ts (convertAtDate,
                    resolveIndexedRate), ExchangeRateService.resolveStoredRate /
                    getRateForDate / getLiveRate,
                    PortfolioCalculationService.resolveDailyRate and
                    convertToDefault (the last two `live` mode) and
                    InvestmentReportDataService.fxRate all route through it.
                    calculateCapitalGains' local fxRate resolves the
                    security->account pair AT EACH BOUNDARY'S OWN DATE in
                    historical mode (start at priceLookupStart, end at periodEnd,
                    cached per (pair, date)); it used to resolve once at
                    todayYMD() in live mode and price every historical boundary
                    at one rate, reading a currency's move over the window as
                    none. A held position with no accepted price on a boundary is
                    withheld (null) there rather than valued at zero, and a zero
                    quantity is zero without a rate. All the above route through
                    the door, and buildRateIndex / buildDailyRateIndex load the window plus
                    one age bound before it so a date's answer does not depend on
                    the window's width (issue #1390, which also closed DR-02 in
                    docs/specs/fx-conversion-completeness.md section 6). A caller
                    that converts past its window states buildRateIndex's
                    conversionHorizon, which is how NetWorthService's month-end
                    points stopped moving with the requested range.
                    resolveStoredRate compares its span as YYYY-MM-DD strings, so
                    the reference date's own row is inside it in every process
                    time zone. A second scanning guard,
                    common/time-series/fx-rate.one-door.spec.ts, fails a new
                    newest-rate read outside the door and carries the shrink-only
                    baseline of the dateless call sites that remain; its
                    exemption for currencies/exchange-rate.service.ts is
                    getLatestRate's own declaration, not the whole file, so a new
                    unbounded read beside it fails.
                    A read that finds no observation may ask the provider for the
                    months it was short of before it reports the gap --
                    accounts/account-balances-report.service.ts for a
                    point-in-time report, net-worth/series-rate-fill.ts for the
                    investment series, the investment breakdown, the monthly
                    net-worth series and PortfolioPeriodResultService -- but only
                    through ExchangeRateService.ensureRatesForDate, which
                    persists and is then RE-READ from the database. A fetch that
                    stored nothing, failed, or fell outside the bound leaves the
                    pair missing and the figure withheld; it never becomes 1:1
                    (docs/time-series-contract.md section 2.2).
                    A latest provider quote is not taken at face value either:
                    Yahoo rounds it to four decimals, so a quote below 1 is
                    checked against its inverse symbol and one below
                    MIN_PRECISE_QUOTED_RATE either way is not stored
                    (currencies/quoted-rate.util.ts chooseFxQuote, inside the
                    Yahoo adapter currencies/providers/yahoo-fx.provider.ts for
                    the refresh's and the live rate's quotes alike;
                    quoted-rate.util.spec.ts and yahoo-fx.provider.spec.ts).
                    The latest-rate readers are on the same rule (A26-H11):
                    ExchangeRateService.getLatestRates answers one row per
                    directionless pair, the newer stored direction inside
                    FX_MAX_RATE_AGE_DAYS of today (a tie to the canonical row),
                    so GET /currencies/exchange-rates no longer carries a frozen
                    pre-1.17 mirror row or a rate of any age; getLatestRate's
                    bound defaults to FX_MAX_RATE_AGE_DAYS instead of none; and
                    InvestmentTransactionsService.resolveCashExchangeRateOrNull
                    asks getRateForDate for the trade date (today when there is
                    none) with no latest-rate fallback, so a back-dated trade
                    with no admissible rate is refused (posting) or unknown
                    (forecast). On the client, useExchangeRates leaves a row
                    older than FX_MAX_RATE_AGE_DAYS out of its conversion map
                    (frontend/src/lib/fx-rate-age.ts, held to the backend
                    constant by fx-rate-age.contract.test.ts) and keeps the
                    newer orientation of a pair; InvestmentTransactionForm and
                    the embedded InvestmentSplitFields prefill the rate from
                    getRateForDate for the trade date and ask again when the
                    date changes, unless the person typed a rate.
                    The mislabelling half is enforced on the built-in report
                    path as well: ReportCurrencyService.convertAmount, the
                    pass-through that returned the unconverted amount, is
                    deleted, and every report converts through the nullable
                    converter ReportCurrencyService.buildConverter returns. A
                    row whose currency has no rate on its date is left
                    out of every figure and recorded in a ConversionGaps
                    (built-in-reports/report-currency.service.ts); each response
                    carries `currency`, `missingCurrencies` and `excludedCount`,
                    and a headline total is null beside a `known*` subtotal
                    while anything is excluded. A transaction row in the
                    Uncategorized list that cannot be converted keeps its own
                    amount under its own currency code, and so does a custom
                    report's transaction list (metric NONE, no grouping): the
                    row stays listed with `value: null` beside its
                    `accountAmount`, so it can be matched against a statement,
                    and is in no sum (issue #2342). The frontend renders the
                    subtotal through PartialTotal. The scan's
                    RETURNS_ITS_INPUT_UNCONVERTED list is empty, a further scan
                    fails any call to convertAmount under built-in-reports/, and
                    the rate-1 scan matches a rate-named identifier anywhere on
                    the line (`exchangeRate ?? 1`, `spotRate.get(k) ?? 1`), not
                    only a word starting with `rate`; its
                    STORED_RATE_DEFAULTS_OWNED_ELSEWHERE list holds, with exact
                    counts, the reads of a stored `exchange_rate` column
                    (NOT NULL DEFAULT 1) in files other remediation streams own.
                    convertWithRateLookup answers null for an empty currency
                    code rather than treating it as the target currency.
                    The built-in reports and the custom report engine convert a
                    past period at the rate of each row's own date, never at
                    today's (issue #2106, which closed the look-ahead gap a flat
                    latest-rate map left in every historical bucket): each
                    report query selects rateBasisColumnsSql's `tx_date` and
                    `own_rate` and groups by them, so a foreign aggregate is
                    split by day while a reporting-currency one stays whole
                    (and a group with a day no rate reaches is left out whole,
                    wholeGroups, counted once in excludedCount -- the tax
                    summary's categories too; Bill Payment History converts
                    each payment alone and nets nothing; the custom report
                    engine converts row by row and its cells leave a
                    (group, category, currency) part with a row no rate
                    reaches out whole, rows that converted included
                    (reports/report-net-cells.ts, issue #2130), its
                    excludedCount counting those rows too);
                    buildConverter takes the row's own rate where it reaches
                    the reporting currency (INV-FX-002), else convertAtDate over
                    one ExchangeRateService.getRateIndex load for the span the
                    foreign rows cover. A grouping that judges its total
                    (Weekend vs Weekday's net-spending test, Recurring
                    Expenses' occurrence threshold) folds the days back
                    together, or counts over a window, before judging. The
                    custom report's budget variance converts the plan at the
                    window's last day. fx-latest-rates.integration.spec.ts:
                    1,000 USD from sixty days ago reads at that day's 1.25, not
                    today's 1.40.
                    The same issue moved every other surface that summed past
                    amounts with the client's latest-rate map onto a server
                    figure converted at each row's own rate or date
                    (convertDatedRows in report-currency.service.ts for the
                    dated fold; the transaction summary, grouped totals,
                    tag-key breakdown and the category and payee detail account
                    panels split their one read by day and own rate
                    (built-in-reports/rate-basis-parts.ts) rather than reading
                    the rows a second time, issue #2130): the transaction summary's `converted`, the
                    grouped totals' and tag-key breakdown's `convertedTotal`,
                    the category and payee detail account panels, the
                    foreign-fee summary's `convertedFeeTotal`, the daily
                    balances' `convertedBalance`, the capital-gain entries'
                    `inReportingCurrency` (the fold run in the reporting
                    currency: each boundary at its date's rate, each flow at
                    its own), the
                    realized gains' `inReportingCurrency` and the AI usage
                    costs; the intraday chart prices only the latest session at
                    the live spot. A holding's cost and total net invested in
                    the reporting currency are historical: the replay's
                    targetCurrency converts each purchase at its own date
                    (position-basis-replay.ts), computeNetInvestmentFlowsInReporting
                    each flow at its own; a holding with no usable history
                    still falls back to today's rate, having no dates.
                    A capital-gain entry's `inReportingCurrency` comes from
                    the capital-gains fold itself, kept in the reporting
                    currency in the same pass over calculateRealizedGains'
                    reporting replay, and its realized gain sums each sale's
                    disposalInReporting figure (securities/disposal-in-reporting.ts),
                    the rule Realized Gains lists, so the two state a sale's
                    gain alike (issue #2130; portfolio-calculation.service.spec.ts
                    and fx-latest-rates.integration.spec.ts "alike in Realized
                    Gains and the capital-gain entries": 1,100 USD at 1.40 less
                    1,000 USD at 1.25 is 290 CAD in both, where converting the
                    period's 100 USD at its rate read 140).
                    The assistant's spending insights and cash-flow forecast
                    (ai/insights/insights-aggregator.service.ts,
                    ai/forecast/forecast-aggregator.service.ts history and
                    income patterns) convert each foreign part on its own day,
                    no longer at its month's last day, a rate struck after every
                    earlier row of the month (issues #2130 and #2146;
                    fx-own-rate-surfaces.integration.spec.ts: USD 132 on day 15
                    at that day's 1.20 is EUR 110, where the month's last 1.175
                    read 112.34). Their detected recurring charges are detected
                    per currency and state the latest and previous occurrence
                    converted at its own rate or date, the billed amount named
                    beside it, or unknown with the pair
                    (TransactionAnalyticsService.getRecurringCharges
                    `reportingCurrency`, ai/context/recurring-charge-prompt.ts;
                    issue #2155).
Known gap           Convert before summing (A26-H12) is closed on three paths:
                    the custom report engine (reports/reports.service.ts,
                    each row converted at its own date, FxAggregate, `summary.total` null
                    beside `knownTotal`), the AI/MCP transaction analytics
                    (TransactionAnalyticsService LLM methods, each row at its own
                    date, `totalsCurrency` / `fxComplete` / `missingRatePairs`)
                    and budget actuals in budgets/budget-spending.util.ts
                    queryCategorySpending (each row at its own date into the
                    budget's currency, per-key completeness,
                    resolveCategorySpentOrNull). A budget's income
                    (resolveBudgetIncome), the savings rate's
                    no-income-category income, the health history's open
                    period (an unrated category is left out of its score) and
                    every live trend figure (budget-trend-reports.service.ts,
                    `valuationComplete` and `missingRatePairs` per point, read
                    on the trend chart, the category trend, Budget vs Actual
                    and Category Performance through PartialTrendFigure) now
                    read that converted query too (issue #2155).
                    It is still open where the
                    callers have not been moved: budgets.service.ts,
                    budget-alert.service.ts, budget-period.service.ts and the
                    budget report services still read
                    resolveCategorySpent, the converted part, so a category with
                    a missing rate shows a subtotal as its spent figure and
                    alerts on it, and an income-linked budget derives its lines
                    from resolveBudgetIncome's converted part with no flag
                    beside it; the budget generator
                    (budget-generator.service.ts) still sums its monthly
                    category, income and transfer statistics across currencies;
                    getLlmInvestmentTransactions totals, the ai/insights
                    aggregator and getTransfersByAccount's roll-ups still add
                    currencies.
Concurrency scope   --
Failure response    null or an explicitly partial figure, per
                    docs/financial-calculation-contract.md section 1. On the
                    paths named in Known gap above: a complete-looking figure
                    that is wrong.
Required tests      Present: common/fx-fallback.guard.spec.ts (the source scans
                    above, each with a self-test of the shapes it bans) plus the
                    FxAggregate accumulator (common/fx-aggregate.ts) that names
                    each unresolvable pair rather than absorbing it; a unit case
                    per built-in report family asserting the headline total is
                    null, the known subtotal set and the currency named for a
                    pair with no rate (A26-H10); portfolio.service.spec.ts
                    asserts the intraday resolver's no-series, no-spot branch is
                    unknown rather than 1 (A26-L05).
                    test/integration/fx-latest-rates.integration.spec.ts: a
                    stale mirror row beside a fresh canonical row lists one row
                    carrying the fresh rate, a 324-day-old pair is absent,
                    Spending by Payee converts 1,000.00 USD to 1,400.00 CAD, and
                    a 1990 trade with only today's rate is refused with no row
                    written; the client cases are in useExchangeRates.test.ts,
                    InvestmentTransactionForm.test.tsx and
                    InvestmentSplitFields.test.tsx.
Status              partial
```

At a real rate of 1.3500, a false 100.00 CAD would understate a 135.00 CAD
position by 35.00 and report it as measured -- which is what the null return and
the scan prevent on the paths that were fixed.

**Why this entry was wrong, and the shape of that mistake.** It read `enforced`
while a reachable path violated it, and the guard it named as its mechanism was
written from the shape of the two defects that had just been fixed (`?? amount`
at the end of a line, `: 1` beside a rate) rather than from the rule -- so
`if (result == null) { log(); return amount; }` was never a candidate. A guard
written from a diff certifies the diff. Read a status of `enforced` here as a
claim to check against the scan, and read the scan for what it actually matches.
`docs/verification-contract.md` section 6 still describes both load-bearing FX
scans as having landed "with the fix, so no exception list"; the
returned-input scan's list is empty again, and the rate-1 scan carries the
stored-rate list described above.

### INV-FX-002 -- a row's own rate converts it on every surface

```text
Statement           A transaction that carries its own exchange rate settled at
                    that rate. Every surface that reports it in the reader's
                    currency multiplies by that rate; the market rate that stood
                    on the trade date is the fallback for a row carrying none,
                    and the surface says which of the two it used. Two surfaces
                    answering one sale with two figures is the defect, whichever
                    figure is nearer the truth.
Source of truth     investment_transactions.exchange_rate (amount currency ->
                    settlement currency), then exchange_rates for anything the
                    row's own rate does not reach.
Enforcement         portfolio-calculation.service.ts has always multiplied
                    total_amount by the row's exchange_rate (realized gains, the
                    capital-gains fold, the cash-flow sums).
                    investment-reports/investment-transaction-summary.service.ts
                    now does the same through investmentRowRateInto
                    (securities/investment-row-fx.util.ts): usableRowRate() takes the stored rate when
                    it is positive and is not the column's default 1 across two
                    different currencies; the row's settlement currency comes
                    from its funding account, its brokerage's linked cash sleeve
                    or the brokerage itself (the order findCashAccount resolves);
                    and a settlement currency that is not the reader's is carried
                    onward at the market rate for that pair. The response counts
                    each basis -- transactionRateCount, marketRateCount,
                    onwardMarketCount -- and InvestmentTransactionHistoryReport
                    prints the line under the KPIs, so the reader is told which
                    rate answered. A row with no usable rate of its own falls
                    back to the rate on its own date, under INV-FX-001.
                    An edit keeps the row's rate: update() re-resolves only when
                    the account, funding account or security changes, and the
                    AI/MCP edit preview (previewUpdateInvestmentTransaction, read
                    by the MCP single and bulk edits and the assistant's signed
                    confirmation, which commit the rate it returns) carries the
                    stored rate unless the edit names one or another security
                    (A26-M20).
                    GET /investment-transactions stamps every listed row with
                    the same function's factors into the reporting and its
                    account's currency (reportingRate, accountRate,
                    securities/investment-row-reporting-rates.ts), and the
                    client's convertRowAmount multiplies by them, so the
                    Dividend Income, Dividend Yield and account YTD figures
                    read a row's own rate as the summary does.
                    GET /transactions (and the rule editor's rows by id) stamps
                    every register row with its factor into the reporting
                    currency (reportingRate, transactions/
                    register-reporting-rates.ts) by transactionRateBasis, the
                    reader's own transfer legs through transferRateSql, and the
                    market rate on the row's own date otherwise; the Folio
                    footer and the Folio and Pebble day nets total a page that
                    mixes currencies by those factors and mark a row with none
                    as left out (issue #2308).
                    The built-in reports and the custom report engine read
                    transactions.exchange_rate the way the Cash Flow Sankey
                    does: a foreign entry whose original currency is the
                    reporting currency converts at its own rate, a recorded
                    1:1 included (ownRateSql and transactionRateBasis in
                    built-in-reports/report-currency.service.ts; a foreign
                    entry cannot be stored without a rate, and an update that
                    adds one to a plain row or a plain schedule must name it,
                    and undo restores the original amount and currency with
                    the rate, issues #2344 and #2358; the rows the old update path left
                    at the inherited 1 beside amounts it contradicts were
                    rewritten to the rate their amounts imply by migration
                    20261123221734_heal_foreign_entry_default_rate.sql), and
                    anything else takes the market rate on its own date
                    (issue #2106).
                    A transfer's own conversion is its two posted amounts: the
                    custom report engine converts a transfer leg, or a split's
                    transfer line, whose other side posted in the reporting
                    currency at what that side moved (100 USD that arrived as
                    90 EUR reads 90 EUR), whether or not the other side is in
                    the report's scope (reports/transfer-counterpart.ts,
                    discussion #2139). The other side is read from the same-owner
                    joins of the report's fetch, as context only; a cross-owner
                    or unreadable counterpart falls back to the market rate, and
                    so does a provisional counterpart (amount_is_provisional,
                    set by the importer until the other account's file is
                    imported), whose amount is not yet what moved (issue
                    #2338, design P4 of specs/provisional-amounts.md);
                    the column is the only signal, so a confirmed row whose
                    description still carries the PENDING IMPORT note is a
                    posted amount. With no market rate the leg is reported
                    missing. The
                    SQL reads apply the same rule (issue #2153): a read whose
                    rows can be transfer legs selects transferRateSql
                    (built-in-reports/transfer-rate-sql.ts), the leg's amount
                    over its counterpart's (never a provisional
                    counterpart's), as the own rate ahead of a stored
                    one, through ownRateSql / rateBasisColumnsSql with
                    `transferLegs` or splitByRateBasis's `transferLegs`
                    (fx_transfer_rate). The counterpart is a same-owner
                    subquery by id, independent of the read's filters, and
                    exactly one other side must answer. Only the reader's own
                    legs read it (transferRateReader, the authenticated
                    identity): a delegate or a joint account's grantee reading
                    somebody else's ledger keeps the market rate, so no figure
                    is derived from an account they may not read. That
                    covers the Cash Flow Sankey's transfer flows, the Monthly
                    Category Breakdown's transfer rows, Income vs Expenses'
                    tagged transfer flows, TransactionAnalyticsService's
                    summary, grouped totals, tag breakdown, monthly totals and
                    flow totals, and the payee and category detail pages'
                    account panels (built-in-reports/account-breakdown-fx.ts),
                    and budget actuals' outgoing-transfer lines
                    (budgets/budget-spending.util.ts). Every
                    TransactionAnalyticsService read over the shared filtered
                    query (summary, grouped totals, tag breakdown, monthly and
                    flow totals) keeps a split's transfer line exactly when it
                    keeps the whole transfer rows, so with transfers in scope
                    both sides of a split's transfer count, the line at its own
                    transfer rate (`transferLegs` with `wholeLegs`); the line
                    is never "Uncategorized", and a split counts once by id
                    however many rate parts its lines fall in (`splitIds` in
                    foldRateParts, issue #2337).
                    Like the Sankey, these reports do not yet say which of the
                    two rates answered. The assistant's and the MCP tools'
                    transaction analytics (TransactionAnalyticsService: the
                    list/query totals, grouped breakdowns, period comparisons
                    and monthly totals) group each part by its own rate
                    (byOwnRate) and convert it through the same
                    transactionRateBasis / convertRateBasis rule, so the
                    assistant's total for a sale agrees with Spending by
                    Category's (issue #2130). Budget actuals
                    (budgets/budget-spending.util.ts queryCategorySpending,
                    category and outgoing-transfer lines) and the assistant's
                    spending insights (ai/insights/insights-aggregator.service.ts,
                    each part on its own date, no longer at its month's last
                    day) read the same columns through the same rule, and so do
                    the assistant's cash-flow forecast history and income
                    patterns (ai/forecast/forecast-aggregator.service.ts, split
                    by day and own rate through splitByRateBasis, issue #2146).
                    The currency detail page's reporting-currency total
                    (currencies/currency-detail.service.ts getUsageSummary,
                    issue #2243) groups its rows by rateBasisColumnsSql with
                    the reader's own transfer legs and converts each part
                    through convertRateBasis, withholding the total while any
                    part has no rate.
Test                investment-transaction-summary.service.spec.ts: a sale of
                    820.91 USD settled at 3.7287 reads 3,060.9271 PLN and asks
                    for no market rate; a row without a rate is converted at the
                    market rate and counted; a stored 1 across two currencies is
                    ignored; a third settlement currency is carried onward.
                    investment-transactions.service.spec.ts "the row's own exchange
                    rate": a description-only edit previews the stored 1.40, not
                    today's 1.37.
                    report-currency.service.spec.ts: a row settled at 1.35
                    converts 1,350 CAD to 1,000 USD and loads no rate history;
                    spending-reports.service.spec.ts and reports.service.spec.ts
                    the same through a report. reports.service.spec.ts
                    "transfer legs convert at the amounts moved": the outgoing
                    leg of 100 USD -> 90 EUR alone reads -90 EUR against a
                    market 0.80, with no rate on file at all, and when the
                    incoming leg's stored rate disagrees; the incoming leg alone
                    reads 100 USD; a split transfer's counterpart reads its own
                    line, not the parent's amount; while the incoming leg is
                    the importer's provisional +100 EUR estimate the outgoing
                    leg reads the market's -80 EUR, or is missing with no rate
                    (also report-custom-transfer-fx.integration.spec.ts, for a
                    split line's counterpart too), and -90 once the import
                    confirmed it, or when the confirmed row's description still
                    carries the PENDING IMPORT note.
                    report-transfer-fx-surfaces.integration.spec.ts holds the
                    same 100 USD -> 90 EUR transfer, plain and as a split line,
                    to 90 EUR (the market's 80) in the Sankey, the Monthly
                    Category Breakdown, Income vs Expenses' tagged flows, the
                    transaction summary, grouped totals, tag breakdown, monthly
                    totals, MCP flow totals, a payee's account panel and a
                    budget's transfer actuals (a delegate's summary keeps the
                    market's 80, and so do the Sankey and the summary while the
                    EUR legs are provisional, but not when a confirmed leg's
                    description carries the note), and each 90 EUR
                    leg to 100 USD
                    (the market's 112.50), on PostgreSQL; the monthly total of
                    both accounts nets each transfer's two sides to the
                    groceries line's -48 EUR, and a payee's summary and monthly
                    totals both read -48 EUR, with the MCP resources' summary
                    buckets matching their converted totals (issue #2337).
                    transaction-analytics.service.spec.ts "a row carrying its own
                    rate": EUR 100 charged as USD 125 reads EUR 100 in the
                    assistant's totals and breakdown, the report rule's figure,
                    not the market's EUR 106.38; fx-latest-rates.integration.spec.ts
                    "alike in the reports and the assistant" holds Spending by
                    Category, list_transactions, the transaction summary and the
                    grouped totals, the category detail panel and the spending
                    insights to one EUR 150 on PostgreSQL;
                    budget-multi-currency-actuals.integration.spec.ts converts a
                    JPY row at its own 125 per CAD beside one at the market rate.
                    fx-own-rate-surfaces.integration.spec.ts holds the
                    discussion #2105 row (EUR 100 charged as USD 125, market
                    1.175) beside a market-rate row, EUR income received at its
                    own rate and a reporting-currency row to one EUR 260 of
                    expenses and EUR 200 of income (a reader ignoring the own
                    rate reads 266.38, one at the month's last rate 262.34) in
                    Spending by Category, by
                    Payee, the monthly trend, Income vs Expenses, Income by
                    Source, a custom report, list_transactions, the MCP flow
                    totals, compare_periods, the transaction summary, the
                    monthly totals, the spending insights and the forecast, on
                    PostgreSQL, and "recorded at 1:1" holds issue #2344's EUR
                    100 charged as USD 100 to EUR 100 (the market reads 85.11)
                    in Spending by Category, a custom report and
                    list_transactions; transactions.service.spec.ts and
                    scheduled-transactions.service.spec.ts refuse an update
                    that adds a foreign entry to a plain row or schedule
                    without a rate; action-history.service.spec.ts undoes and
                    redoes an edit that added a foreign entry with its rate;
                    migration-heal-foreign-entry-default-rate.integration.spec.ts
                    rewrites an inherited 1 to the rate the amounts imply, the
                    fee backed out, keeps every 1 the amounts agree with, and
                    leaves shared-expense ledger rows without raising PSE01,
                    on PostgreSQL; forecast-aggregator.service.spec.ts "a row
                    carrying its own rate" the same in the forecast's history
                    and income. currency-detail.integration.spec.ts totals
                    EUR 100 at the market's 1.60, EUR 100 paid from a CAD
                    account at its own 1.50, a EUR 200 transfer that arrived as
                    CAD 290 and EUR 40 paid as CAD 64 to one CAD 664 (the
                    market rate on every row reads 704), on PostgreSQL.
Scope               Not the portfolio period result's flows, which convert each
                    row at the market rate on its own day by design
                    (docs/specs/portfolio-period-result.md sections 2 and 10.2,
                    case 11): the external flows (securities/external-flow.util.ts,
                    folded by net-worth/period-flow-fold.util.ts,
                    notification-center/portfolio-flow.util.ts and
                    securities/daily-movement.service.ts) and the invested
                    capital and income (net-worth/invested-capital-flow.util.ts).
                    Each is subtracted from a value change that values the same
                    cash or shares at that day's market rate, so it is measured
                    at the same rate: a contribution entered as CAD 1,000 and
                    charged to a USD sleeve as USD 735, on a day the market said
                    0.74, adds CAD 993.24 to the value change and to the flows
                    and leaves the investment result at 0 (INV-PORTRESULT-001);
                    at its own rate the CAD 6.76 conversion spread would read as
                    an investment loss.
Status              enforced
```

### INV-FX-003 -- a pair is stored in one orientation

```text
Statement           For every currency pair and rate_date there is at most one
                    row in exchange_rates, and its from_currency sorts before its
                    to_currency -- except a pair with exactly one CRYPTO side,
                    which is stored coin -> fiat whichever code sorts first,
                    because a coin's fiat -> coin rate keeps too few figures at
                    ten decimals (XBT->IDR 1.52e9 stored as IDR->XBT is
                    0.0000000007, 6% off; spec section 12). A pair held in two rows is a pair that can
                    contradict itself: nothing keeps the two reciprocal, and
                    resolveFxRate answers with the more recently observed
                    direction, so a one-sided write decides which of two
                    different figures a date resolves to. Two totals in one
                    report could disagree with nothing saying so.
Source of truth     exchange_rates. The orientation rule is
                    backend/src/currencies/canonical-rate.util.ts
                    (canonicalRateRow, isCanonicalOrientation, each taking an
                    isCoin lookup of currencies.kind that defaults to "no coin").
                    directionlessPairKey and exchange_rate_coverage stay in
                    plain code order (codeOrderedPair): they name a pair, not a
                    stored direction.
Enforcement         Every writer routes through canonicalRateRow: saveRate and
                    persistRateSeries in currencies/exchange-rate.service.ts, and
                    resolveExchangeRates in
                    import/mny/writers/write-prices.ts, which used to store
                    whichever orientation the Money file recorded. The helper
                    inverts at the rate column's ten decimals and refuses a
                    same-currency pair, a non-positive rate, and a rate that as
                    stored would be at or above 1e10 or round to zero
                    (canonicalRateRefusal "out_of_range", reported per pair as
                    "Rate out of range" rather than failing a batch), so a
                    refusal happens before the write rather than as a row
                    nothing may use. Each writer reads currencies.kind once per
                    operation: the refresh from currenciesInUse (saveRate,
                    canonicalPairsByBase), persistRateSeries and the Money
                    importer through loadCoinLookup
                    (currencies/coin-lookup.ts) on their own manager. currencies/exchange-rate-orientation.guard.spec.ts is
                    the scan: an INSERT INTO exchange_rates in a third file, or
                    in one of those two without the helper, fails it.
                    On the read side getLatestRates lists one row per pair, the
                    newer direction inside the age bound (a database upgraded
                    from before the expand release still holds the mirror row,
                    and a direct-first reader of a list carrying both took it),
                    and the client rate map keeps the newer orientation.
                    getLatestRate now resolves either stored
                    direction through resolveFxRate (INV-FX-001's door) rather
                    than reading one orientation, the backfill coverage probe
                    counts a pair held either way as covered, and
                    GemPositionService.convert makes one lookup instead of its
                    own direct-then-reverse pair -- which is why it left the
                    reciprocal allowlist in common/fx-fallback.guard.spec.ts.
                    ExchangeRateHistoryService.getStoredRates lists a pair the
                    same way: it reads both orientations, groups on rate_date so
                    a pre-collapse date held twice is listed once, and keeps the
                    canonical row of each group -- the row the contract
                    migration below also keeps where the two disagree. A
                    reverse-orientation row is listed as its reciprocal at the
                    rate column's ten decimals, flagged inverted.
                    exchange_rate_coverage, which records what a rate provider
                    holds for a pair, keys on the same comparison and is the one
                    place it is a database constraint rather than a code path:
                    ck_exchange_rate_coverage_canonical refuses a row whose
                    from_currency does not sort before its to_currency, so that
                    table cannot hold a pair twice even through a hand-written
                    INSERT.
Test                canonical-rate.util.spec.ts holds the truth table, including
                    that both directions of one observation produce the same key.
                    exchange-rate.service.spec.ts: the daily refresh issues one
                    upsert and stores the canonical row for a quote fetched the
                    other way; a fetched window stores one row per day and no
                    inverse rows; getLatestRate answers from an inverse-only
                    pair, prefers the more recently observed direction, gives a
                    tie to the direction asked for, and applies the age bound to
                    both. write-prices.spec.ts: a Money row recorded USD->GBP is
                    stored as GBP->USD inverted, and one pair recorded both ways
                    for a date collapses to one row.
Status              partial -- the writers and the guard hold for every new row,
                    and rows written before this release still carry both
                    orientations. The contract release removes them and adds
                    the constraint that makes this enforced; it cannot ship
                    until the expand release is deployed everywhere, because the
                    previous release writes the mirror row it would refuse. It
                    can no longer be CHECK (from_currency < to_currency): a
                    coin-first row violates it and a CHECK cannot read
                    currencies.kind, so the contract step needs a trigger or an
                    equivalent that orients by the coin rule (spec section 12).
                    Spec:
                    docs/specs/exchange-rate-canonical-orientation.md; the
                    migration is written out in
                    docs/future-plans/exchange-rate-canonical-orientation-tasks.md.
```

### INV-FX-004 -- a user's rate never rewrites the global history

```text
Statement           exchange_rates is reference data every user on the
                    deployment converts through. A rate one user supplies -- a
                    Microsoft Money file's CRNC_EXCHG history, which may record
                    what that user's bank charged rather than the market --
                    never replaces a row already there, so another user's
                    valuation, net worth and returns cannot change because
                    someone else imported a file. A user-supplied rate may fill
                    a date the table holds nothing for: a Money file can carry
                    history from before any provider covers the pair, and a
                    missing rate is worse than a user's own. What a user
                    actually exchanged at belongs on their own transactions
                    (INV-FX-002), so a provider refresh that later replaces a
                    date the import filled loses nothing of theirs, and no
                    user-owned rate store is needed.
Source of truth     exchange_rates, UNIQUE (from_currency, to_currency,
                    rate_date).
Enforcement         writeExchangeRates in import/mny/writers/write-prices.ts
                    inserts with ON CONFLICT ... DO NOTHING rather than DO
                    UPDATE, so an existing observation -- a provider's or an
                    earlier import's -- wins, and the count it reports is the
                    rows RETURNING gave back, not the rows the file offered.
                    currencies/exchange-rate-orientation.guard.spec.ts
                    allowlists the two files that write the table, so a third
                    user-supplied writer is noticed.
Test                write-prices.spec.ts: the rate insert carries DO NOTHING
                    and no DO UPDATE, and a conflict-skipped row is not counted
                    as imported.
Status              enforced -- the conflict action is the mechanism, and the
                    unit test fails on the DO UPDATE it replaced. Filling a
                    date nothing else holds is intended, not a gap: Money's
                    CRNC_EXCHG history can predate what Yahoo or any other
                    provider carries, and until a provider supplies the date
                    every user resolves through the Money rate.
```

### INV-FX-005 -- a stored rate names its provider; an outage is not an empty answer

```text
Statement           Every exchange_rates row a provider writes carries that
                    provider's source slug. Every provider question passes
                    through FxProviderChain in its fixed order (Frankfurter,
                    Yahoo, then the crypto pair provider).
                    "The provider answered with nothing" and "no provider
                    answered" are kept apart per provider, so an outage at one
                    provider is never remembered as an empty window: a window
                    the first provider never answered may hold history the
                    second does not carry, and recording it as empty would stop
                    the gap fill from ever asking again. What a fill learned
                    about a pair's history (exchange_rate_coverage) is scoped to
                    the chain that learned it: a row recorded under another
                    ordered set of providers says nothing about this one. A
                    pair no provider that may be asked carries (a coin without
                    a quote_symbol) was asked of nobody, so it is not
                    remembered either: no empty window and no coverage row,
                    because a symbol mapped later changes the answer without
                    changing the chain; a coin's ticker first set or changed
                    deletes the code's coverage rows.
Source of truth     FX_PROVIDER_NAMES (the fiat order the module factory builds
                    the chain from) and FxRateProvider.source (the slug each
                    adapter writes).
Enforcement         backend/src/currencies/providers/fx-provider-chain.ts asks
                    the providers in that order and gates every call on
                    carries. ExchangeRateService asks the chain for every rate
                    question (the refresh per base, the backfill and
                    fillRateWindow per window, getRateForDate's provider step,
                    getLiveRate) and writes the source the chain attached to
                    each observation, dated by the observation, through
                    canonicalRateRow; fx-provider-source.guard.spec.ts fails on
                    a quoted source slug under backend/src/currencies/ outside
                    the providers directory and on an import of
                    yahoo-finance.service there outside the Yahoo adapter.
                    The currency lookup and verification in
                    currencies/currencies.service.ts ask the chain too
                    (carriesAny, verifyCurrency, searchCurrency; task B5), and
                    provider-call.guard.spec.ts scans the whole currencies
                    directory for a fetch outside the breaker. The Frankfurter
                    adapter (currencies/providers/frankfurter-v2-fx.provider.ts,
                    source frankfurter_v2, docs/specs/frankfurter-v2-provider.md)
                    answers null only for a non-answer; the ECB-only v1 adapter
                    it replaced is gone, and its slug frankfurter stays on the
                    source guard's list because its rows are still stored.
                    The fixed euro rates (euro-fixed-fx.provider.ts, source
                    euro_fixed) make no call and always answer.
                    exchange_rate_coverage.providers records the ordered source
                    slugs of the chain that wrote each row;
                    ExchangeRateHistoryService reads a row under any other
                    value (NULL included) as unestablished, and its upsert
                    replaces the three dates rather than merging them when the
                    stored value differs (IS DISTINCT FROM in the ON CONFLICT
                    clause). FxDailySeriesResult.carried is false when no
                    provider that may be asked carries the pair;
                    ensureRatesForDate remembers no window and the gap fill
                    (ExchangeRateHistoryService.fetchWindows) records no
                    coverage and no window for such a pair, refusing it with
                    "<code> has no price symbol; map one on the Currencies
                    page". CurrenciesService.kindUpdates deletes the code's
                    exchange_rate_coverage rows (either code order) in the
                    update's transaction when a CRYPTO row's coin ticker is
                    first set or changed, and update() then calls
                    ExchangeRateHistoryService.forgetEmptyWindowsFor, which
                    clears this process's two empty-window memories for the
                    code; another replica's entries expire within
                    EMPTY_WINDOW_TTL_MS.
Test                The section 5 truth table of
                    docs/specs/exchange-rate-providers.md as named cases
                    in fx-provider-chain.spec.ts (in particular: first provider
                    did not answer, second answered empty -> answered false);
                    exchange-rate.service.spec.ts with the chain faked (the
                    source and the date taken from the observation, the three
                    refresh reports kept apart, an unanswered window never
                    remembered, an uncarried window never remembered);
                    currencies.service.spec.ts with the chain faked (no global
                    fetch reached by the lookup; "what a fill learned under
                    the old price symbol");
                    fx-provider-source.guard.spec.ts;
                    provider-call.guard.spec.ts over currencies;
                    exchange-rate-history.service.spec.ts ("a coverage row is
                    scoped to the provider chain that wrote it"; an unmapped
                    coin records no coverage and no empty window) and
                    fx-rate-coverage.integration.spec.ts over the real upsert.
Status              enforced -- the chain, the service on it, the source
                    guard and the currency lookup on the chain are on main
                    (tasks B1, B2 and B5 of
                    docs/specs/exchange-rate-providers.md), the
                    order is fixed at euro_fixed,frankfurter_v2,yahoo
                    (FX_PROVIDERS was
                    removed with the v1 adapter; euro_fixed was put first
                    on 2026-12-10, docs/specs/euro-legacy-fixed-rates.md),
                    and the section 5 truth
                    table cases are named in fx-provider-chain.spec.ts.
```

### INV-FX-006 -- a provisional amount is the column, never the description

```text
Statement           Whether a transaction's amount is the importer's estimate
                    for the other account's leg of a cross-currency transfer
                    is read from transactions.amount_is_provisional and from
                    nothing else (design P1 of
                    specs/provisional-amounts.md). No edit of a
                    description can make an amount provisional or confirm one,
                    and no description carries the state: the importer's old
                    PENDING IMPORT note is retired.
Source of truth     transactions.amount_is_provisional (migration
                    20261125132236_transactions_amount_is_provisional.sql).
Enforcement         The importer's pending lookups match the column
                    (PROVISIONAL_LEG_SQL in import-provisional-leg.ts for a
                    banking file, RecordedLeg.provisional in
                    investment-transfer-match.ts for an investment file),
                    and so do the report readers (INV-FX-002). The importer
                    writes a provisional leg's description as the file's memo.
                    Migration
                    20261126115405_transactions_strip_pending_import_note.sql
                    cut the exact note out of every transfer leg holding it,
                    flagged or confirmed, without touching the flag (a third
                    backfill by the text would have re-flagged legs a reader
                    had confirmed; issue #2400), and the restore of an older
                    backup does the same through
                    backup/restore-legacy-normalizations.ts, flagging by the
                    text only for an artifact from before the importer wrote
                    the column. import/pending-import-note.guard.spec.ts fails
                    on the old text in any code under backend/src outside that
                    normalization.
Test                migration-transactions-strip-pending-import-note.integration.spec.ts:
                    a note-only description becomes NULL, a memo-plus-note one
                    the memo, an already-stripped one is untouched, twice; a
                    confirmed leg loses the note and stays confirmed; a
                    non-transfer row, an edited note and a shared-expense
                    ledger row are left alone.
                    backup-restore.integration.spec.ts "the retired PENDING
                    IMPORT note in an older artifact": a pre-column artifact
                    restores its marked legs flagged and without the note, and
                    a later one strips the note and keeps its legs confirmed.
                    import-qif-plain-transfer.integration.spec.ts: a confirmed
                    row whose description holds the words is not matched as
                    pending.
Status              enforced -- the reading half, for backend/src, which the
                    guard scans; the frontend has no reader of the text and is
                    not scanned. The text itself can linger where nothing
                    reads it: a pod of the previous release still writes the
                    note (beside the flag) during the rollout of the strip
                    migration, which runs once at container start; migration
                    20261126180000_transactions_strip_pending_import_note_repeat.sql
                    repeats the strip for those legs (the same statement, a
                    no-op on rows already handled, issue #2402). An
                    action-history snapshot taken before the strip still holds
                    the old description, so undoing such an edit can write the
                    note back as text.
```

### INV-FX-007 -- a request never sets or edits the provisional flag

```text
Statement           transactions.amount_is_provisional is written by the
                    importer (true), the confirm action, a transfer edit that
                    states a different amount for the leg, and the paths that
                    end a leg's life as a transfer leg (false) -- and by
                    nothing else (design P2 of
                    specs/provisional-amounts.md). No DTO accepts the
                    field, and an edit of description, memo, payee, category,
                    tags or status, or a resend of the stored amounts, leaves
                    it alone. A change is a value difference, not a field
                    being present.
Source of truth     transactions.amount_is_provisional.
Enforcement         The global validation pipe (whitelist and
                    forbidNonWhitelisted) refuses the field on the create,
                    update, transfer, convert, bulk, bulk-create and split
                    bodies. transfer-leg updates compare the stated amount
                    with the stored one before clearing the flag
                    (transaction-transfer.service.ts).
Test                transactions/dto/amount-is-provisional.dto.spec.ts (every
                    body refuses the field);
                    provisional-amount-confirm.integration.spec.ts rows 6 and
                    10 (a description edit, a resend of the stored amounts and
                    a split parent edit leave it provisional).
Status              enforced.
```

### INV-FX-008 -- a provisional leg is a transfer leg

```text
Statement           A row with amount_is_provisional = true is a transfer leg
                    (design P3). A path that turns it into an ordinary
                    transaction, or moves the pair into one currency, where
                    nothing is estimated, clears the flag in the same write.
Source of truth     transactions.amount_is_provisional with is_transfer.
Enforcement         transaction-conversion.service.ts clears it on
                    convert-to-transaction; transaction-transfer.service.ts
                    clears it when a leg moves to a same-currency pair or
                    states a different amount. Each runs in the write's own
                    withScopedDb transaction.
Test                provisional-amount-confirm.integration.spec.ts "P3: a leg
                    converted to an ordinary transaction is no longer
                    provisional" and "a leg moved into a same-currency pair is
                    confirmed"; transaction-conversion.service.spec.ts.
Status              enforced for the paths that exist (the conversion and the
                    transfer edit, which the bulk, assistant and MCP routes
                    reach through the same services). A new path that ends a
                    leg's life as a transfer leg must clear the flag itself;
                    no guard finds one that does not.
```

### INV-FX-009 -- a figure with an estimate says so

```text
Statement           Every response that sums or lists a provisional amount
                    carries provisionalCount over exactly the rows inside its
                    figure (design P5): account balances and net worth, custom
                    reports, transaction analytics, the assistant and MCP, the
                    Cash Flow, Monthly Category Breakdown and Income vs
                    Expenses reports, the payee and category account panels,
                    budget transfer actuals and the currency usage summary. A
                    row left out for want of a rate, a void row and a
                    future-dated one count nowhere, and a closed account's
                    legs count in no net worth month it holds zero in (issue
                    #2624). Nothing is withheld: the
                    figure is shown and the count marks it. The client reads
                    the count as a number, so an absent field draws nothing.
Source of truth     transactions.amount_is_provisional, counted in SQL by one
                    shared predicate
                    (common/ledger-balance.sql.ts, ledgerProvisionalPredicate
                    and PROVISIONAL_COUNTS_AS_OF_DATES_SQL; the analytics
                    reads count through provisionalCountSql).
Enforcement         Per-surface specs (design section 10); no source guard
                    finds a surface that omits the count.
Test                provisional-count.integration.spec.ts,
                    provisional-count-reports.integration.spec.ts,
                    report-transfer-fx-surfaces.integration.spec.ts (count 1
                    while the legs are provisional, 0 once confirmed, on every
                    surface it covers), report-custom-transfer-fx.integration.spec.ts.
Status              partial -- every surface that reads transfer legs today
                    carries the count, but a new report that sums transfer legs
                    is only caught in review. Scope cuts 5 and 6 of the design
                    (no separate estimated subtotal; a confirmed side
                    converted at the market rate is not flagged) are
                    deliberate.
```

### INV-FX-010 -- confirming replaces the estimate

```text
Statement           When the amount is confirmed the estimate is replaced and
                    the balance moves by the difference in the same
                    transaction (design P6). A later import of the other
                    account writes the file's amount and clears the flag in one
                    update; the confirm action keeps the stored amount, clears
                    the flag and moves no amount, rate or balance.
Source of truth     transactions.amount and amount_is_provisional;
                    accounts.current_balance.
Enforcement         confirmProvisionalLeg (import-provisional-leg.ts: one
                    UPDATE, atomic balance delta), called by the banking
                    importer's matchPendingTransfer and by the investment
                    importer's settleCrossCurrencyTransfer, which row-locks
                    the legs it chooses from and refuses a row that fits
                    several (issue #3302); TransactionsService
                    confirmAmount, a conditional UPDATE ... WHERE
                    amount_is_provisional inside one withScopedDb
                    transaction, so a second or a concurrent confirm refuses
                    and writes nothing; owner only (no @AllowDelegate).
Test                provisional-amount-confirm.integration.spec.ts rows 9 and
                    10; import-qif-plain-transfer.integration.spec.ts,
                    import-qif-split-transfer.integration.spec.ts and
                    import-qif-investment-transfer.integration.spec.ts.
Status              enforced.
```

### INV-FX-011 -- undo restores the flag

```text
Statement           Undoing a delete or an edit of a provisional row restores
                    it provisional, and a confirmed one confirmed (design P7).
                    Undoing a confirmation is refused once the reader has
                    stated another amount for the leg.
Source of truth     the action-history snapshot (beforeData) and
                    transactions.amount_is_provisional.
Enforcement         The column is in the restore field list and in every raw
                    INSERT INTO transactions column list of
                    action-history.service.ts.
Test                action-history-provisional-undo.integration.spec.ts;
                    provisional-amount-confirm.integration.spec.ts (undo and
                    redo of a confirmation); action-history.service.spec.ts.
Status              enforced.
```

### INV-CRYPTO-001 -- an account's type and its currency's kind agree

```text
Statement           accounts.account_type = 'CRYPTO' if and only if the
                    currencies.kind of accounts.currency_code is 'CRYPTO'. A
                    crypto wallet holds a coin; every other type, both halves
                    of an investment pair included, holds a fiat currency. A
                    security's currency_code is never a CRYPTO currency (a
                    security is priced in fiat). A currency's kind does not
                    change once any row other than an activation references
                    the code.
Source of truth     accounts.account_type, accounts.currency_code and
                    currencies.kind (CHECK currencies_kind_check: FIAT or
                    CRYPTO).
Enforcement         Service-level, no trigger. assertAccountCurrencyKind /
                    assertAccountCurrencyKindIn
                    (backend/src/accounts/account-currency-kind.util.ts), read
                    and checked inside the transaction that writes the row,
                    before the write: AccountsService create,
                    createInvestmentAccountPair and update (when the type or
                    the currency moves, and for a linked half's new currency
                    against INVESTMENT); LoanMortgageAccountService create
                    paths; the QIF import (ImportService) and
                    ImportEntityCreatorService; the MNY writer
                    (import/mny/writers/write-reference.ts). Securities:
                    assertSecurityCurrencyIsFiatIn
                    (backend/src/securities/security-currency-kind.util.ts) in
                    SecuritiesService create and update, ImportEntityCreatorService
                    and the MNY investments writer. The kind gate:
                    CurrenciesService.update locks the currency row FOR UPDATE
                    and refuses a kind change while
                    currency_code_referenced_by_data (migration
                    20261105195749) reports a reference; that function covers
                    every foreign key to currencies(code) except
                    user_currency_preferences, held by
                    currency-references.spec.ts. A first price symbol on a
                    CRYPTO code that had none is refused
                    firstQuoteSymbolInUse, under the same FOR UPDATE, while
                    currency_code_used_by_other_users (migration
                    20261111133530) reports that another user activates the
                    code or holds data in it: currencies is shared and only
                    its creator edits it, so the first ticker would set every
                    other holder's price (currencies.service.spec.ts,
                    currency-references.spec.ts).
Concurrency scope   The account or security row and the currency row. The
                    account and security writers read the kind FOR KEY SHARE
                    (assertAccountCurrencyKindIn,
                    assertSecurityCurrencyIsFiatIn), which conflicts with the
                    kind gate's FOR UPDATE: a write arriving during a kind
                    change waits and checks the new kind, and a kind change
                    arriving after the read waits for the write to commit and
                    then refuses kindInUse. The currencies row is the only lock
                    the two share, so they cannot deadlock. A retirement plan
                    write (RetirementPlansService create, and update when the
                    currency changes) takes the same FOR KEY SHARE on the
                    plan's currency (assertKnownCurrency) and checks no kind:
                    currency_code_referenced_by_data counts retirement_plans,
                    so a kind change arriving after it waits and then refuses
                    kindInUse.
Retry semantics     A refusal writes nothing; a retry is refused the same way.
Crash semantics     Nothing commits before the check.
Failure response    400 accountCurrencyKindMismatch (accounts),
                    400 currencyMustBeFiat (securities), 409 kindInUse or
                    firstQuoteSymbolInUse (currencies), before any write.
Required tests      account-currency-kind.util.spec.ts;
                    security-currency-kind.util.spec.ts;
                    action-history.service.spec.ts ("undo and redo hold the
                    currency kind rules"); backup.service.spec.ts (the restore
                    reports currencyKindMismatches); accounts.service.spec.ts,
                    loan-mortgage-account.service.spec.ts,
                    import-entity-creator.service.spec.ts,
                    write-reference.spec.ts, write-investments.spec.ts and
                    securities.service.spec.ts per writer;
                    currencies.service.spec.ts (kindInUse);
                    currency-references.spec.ts;
                    crypto-accounts.integration.spec.ts (the section 5 truth
                    table of docs/specs/crypto-accounts.md on create and
                    update, and "a kind change racing an account write" on two
                    connections, in both orders).
Status              partial -- no database trigger, and the backup restore
                    detects rather than refuses. Undo and redo are covered:
                    ActionHistoryService.undoAccount and the security undo call
                    assertUndoCurrencyKind (action-history/undo-currency-kind.ts),
                    which runs assertAccountCurrencyKindIn /
                    assertSecurityCurrencyIsFiatIn in the undo's transaction
                    before a snapshot carrying a type and a currency is written
                    back (the undo of a create deletes and needs none). The
                    restore (BackupRestoreService, through
                    BackupRestoreDatabaseService.findCurrencyKindMismatches)
                    reads, after the accounts, securities and preferences are
                    written, every account whose type and currency kind
                    disagree, every security in a CRYPTO currency and a CRYPTO
                    reporting currency, logs them and returns them as
                    currencyKindMismatches beside restored. It does not refuse:
                    currencies is global, so a code's kind is this deployment's
                    and a file whose BTC was a coin may land where BTC is fiat,
                    and the restore refuses only cross-user references, reporting
                    every other repairable difference.
```

Spec: `docs/specs/crypto-accounts.md`, decision 8.

### INV-CRYPTO-002 -- a coin is priced only through its pair

```text
Statement           A pair with a CRYPTO currency on either side is asked of
                    the crypto provider and of no other, and the crypto
                    provider is asked about no fiat pair. Every exchange_rates
                    row a provider writes for such a pair carries the source
                    yahoo_crypto: a fiat provider never answers for a coin, and
                    the coin provider never answers, or masks an outage of, a
                    fiat pair.
Source of truth     currencies.kind and currencies.quote_symbol (the Yahoo
                    <COIN>-<FIAT> symbol; CHECK
                    currencies_quote_symbol_crypto_only keeps it NULL on a FIAT
                    row); CryptoFxProvider.source.
Enforcement         FxProviderChain (backend/src/currencies/providers/
                    fx-provider-chain.ts): a provider's optional claims(code)
                    decides who may be asked before carries does -- a claimed
                    pair only of a provider that claims one of its codes, an
                    unclaimed pair only of a provider that claims nothing -- on
                    latest, dailySeries and live alike. CryptoFxProvider
                    (providers/crypto-fx.provider.ts) claims every CRYPTO code
                    and carries a CRYPTO code with a quote_symbol and every FIAT
                    code, answering from a snapshot of currencies that a code
                    it does not hold re-reads first (at most once per
                    CRYPTO_MISS_RELOAD_MS, so a coin created on another replica
                    or by a restore is not routed to Yahoo's =X grammar), and
                    the restore forgets the snapshot after it commits;
                    the factory in currencies.module.ts appends it after the
                    fiat providers (PAIR_PROVIDER_NAMES). Its calls reach Yahoo
                    through YahooFxProvider's pair-symbol methods and so through
                    YahooFinanceService's throttle and breaker. INV-FX-005's
                    source guard holds the slug inside the providers directory.
Concurrency scope   global -- exchange_rates is shared reference data.
Retry semantics     As INV-FX-005: null is "did not answer" and is retried
                    next tick; a symbol Yahoo reports as not found is an
                    answer with nothing in it.
Crash semantics     --
Failure response    A coin without a quote_symbol is claimed but not carried:
                    the refresh reports the pair uncarried with "<code> has no
                    price symbol; map one on the Currencies page", and every
                    converted figure in that coin is unknown (INV-FX-001). A
                    failed read of currencies rejects claims and carries, and
                    so does a code the read does not hold (within the
                    miss-reload throttle or after the re-read: every code in
                    use has a currencies row, so absence means a stale read);
                    the chain reads that as "could not say", asks nobody about
                    a pair whose claim it cannot settle, and the refresh
                    reports it "No provider answered".
Required tests      fx-provider-chain.spec.ts ("FxProviderChain and a provider
                    that claims coins"); crypto-fx.provider.spec.ts ("carries
                    and claims", "in the chain"); exchange-rate.service.spec.ts
                    (refreshCryptoRates, the weekend tick, the unmapped-coin
                    message).
Status              enforced -- for the rows the chain writes. Rows written
                    outside it are not provider answers and are not covered:
                    the demo seed stores its BTC->CAD series under yahoo_crypto
                    through ExchangeRateService.storeRateSeries, and a Money
                    import's rate history is written under mny_import and a KMyMoney
                    import's under kmy_import.
```

Spec: `docs/specs/crypto-accounts.md`, decision 5.

### INV-MONEY-001 -- precision is the currency's

```text
Statement           An amount in an account's currency is stored at
                    moneyDecimalsFor(currency.decimal_places) places: four for
                    every fiat currency, the coin's own places (up to eight)
                    for a cryptocurrency. A write carrying more places than
                    that is refused, never rounded, and a derived figure (a
                    conversion, a sum, a delta) is rounded at that precision,
                    so a 2,500-satoshi fee is 0.00002500 BTC and never zero.
                    Fiat behaves byte for byte as it did at NUMERIC(20,4).
Source of truth     The money columns, NUMERIC(24,8) (migration
                    20261106012628_money_scale_8.sql), and
                    currencies.decimal_places (CHECK BETWEEN 0 AND 8). The
                    three fiat-only shared-expense tables (shared_entries,
                    shared_allocations, shared_ledger_links) stay NUMERIC(20,4)
                    by design; a shared group's currency must be FIAT
                    (sharedExpenses.groupCurrencyMustBeFiat).
Enforcement         Service-level, in the write's own transaction before the
                    first write. assertAmountPrecision
                    (backend/src/common/amount-precision.util.ts) on every
                    writer of an account-currency amount, reading the places
                    through loadCurrencyPlaces / moneyDecimalsForCode
                    (common/currency-places.util.ts); a retirement plan's yearly
                    limit figures read the plan currency FOR KEY SHARE
                    (assertKnownCurrency, retirement-plans putYear) for the
                    same reason. An account statement's balance
                    (account_statements.statement_balance) goes through
                    assertAmountPrecision like every other writer, with no
                    exception: assertStatementBalancePrecision
                    (accounts/account-statement-write.ts), under
                    lockStatementAccount, which reads the currency FOR KEY
                    SHARE, in upsertAccountStatement (get-or-create and
                    bulkReconcile, which also asks it before its first status
                    write) and the statement PATCH, before the first write.
                    The decimal-places lowering gate
                    (CurrenciesService.assertDecimalPlacesFit) refuses a
                    lowering below the places any stored amount carries,
                    through currency_min_decimal_places_in_use, which scans
                    every money column in the currency: transactions and
                    their splits, the account balances and thresholds,
                    account statement balances
                    (20261218172630_statement_balance_decimal_places_gate.sql),
                    scheduled transactions, their splits and overrides, and
                    retirement plan limit figures; currency-references.spec.ts
                    holds it to those columns. roundMoney(x, decimals)
                    and sumMoney(values, decimals) at every derivation site, with
                    sumMoney exact in BigInt (common/round.util.ts), and
                    applyFxConversion(amount, rate, fxFeePercent, { toDecimals })
                    for a conversion into a currency
                    (common/fx-entry.util.ts). DTO amount fields use
                    @IsMoneyAmount, @IsShareQuantity and @IsFxRate
                    (common/validators/), which count places through
                    decimalPlacesOf and so survive a value below 1e-6 where
                    class-validator's maxDecimalPlaces throws. The client
                    mirrors it: frontend/src/lib/format.ts roundMoney / sumMoney
                    with decimals, moneyDecimalsForCurrency and
                    entryDecimalPlaces over the registry in
                    lib/currency-decimals.ts. Two source guards with empty
                    baselines: backend/src/common/money-precision.guard.spec.ts
                    (no one-argument roundMoney / sumMoney / toMoneyNumber, no
                    literal 10000 scale and no ROUND(..., 4) on the listed
                    account-currency paths) and
                    backend/src/common/money-amount-dto.guard.spec.ts (no
                    maxDecimalPlaces on a money-named DTO field); the frontend's
                    frontend/src/test/money-precision.guard.test.ts holds the
                    same on the account-currency files. Integer units are
                    shifted from the decimal digits (moneyUnits, toScaledUnits;
                    toMoneyUnits on the client), never Math.round(x * 10000),
                    which misreads a large amount (Discussion #2343):
                    backend/src/common/money-units.guard.spec.ts and
                    frontend/src/test/money-units.guard.test.ts scan every
                    production file.
Concurrency scope   per write; the places are read inside the write's
                    transaction, and a currency's decimal_places is edited on
                    the Currencies page.
Retry semantics     A refused amount writes nothing and a retry with a
                    corrected amount is an ordinary write.
Crash semantics     --
Failure response    400 errors.transactions.amountPrecisionExceeded, naming the
                    currency and its places.
Required tests      Unit: assertAmountPrecision, roundMoney / sumMoney /
                    applyFxConversion at eight places, the validators, and each
                    writer's refusal. Source scan: the backend and frontend
                    guards above. PG integration (the column holds
                    eight places and a fiat value is unchanged; the lowering
                    gate refused under a retirement limit figure and a
                    statement balance):
                    backend/test/integration/money-precision.integration.spec.ts.
Status              enforced
```

Spec: `docs/specs/money-precision.md`.

### INV-TRADE-001 -- the executed total is the fact, the price is derived

```text
Statement           What a trade came to is what it came to. A caller that
                    supplies the executed total has it stored as given at money
                    precision, and the per-share price is derived from it at the
                    price column's ten decimals; a caller that supplies only a
                    price has the total derived from the price. A stored total is
                    never re-derived from a stored price unless the price, the
                    quantity, the commission or the action is what changed --
                    compared by value, because the form resends every field.
Source of truth     investment_transactions.total_amount NUMERIC(24,8) (still a
                    fiat amount: INV-CRYPTO-001 keeps a security in a fiat
                    currency, the column is widened with the rest), with
                    price NUMERIC(24,10) beside it.
Enforcement         securities/investment-amount.util.ts is the one door:
                    deriveInvestmentTotal, derivePriceFromTotal and
                    resolveInvestmentAmounts. InvestmentTransactionsService
                    create / update / previewCreateInvestmentTransaction, the QIF
                    importer's investment path and cash-impact.util.ts's optional
                    totalAmount argument all go through it, and acquisitionCost()
                    prefers a row's stored total over quantity * price +
                    commission. The MNY importer already kept its source amount
                    (map-investments.ts, totalAmountOf).
                    InvestmentTransactionForm makes the total an editable field:
                    the last edited of total and price wins, the same pattern it
                    already uses between the converted amount and the rate.
                    A trade email that states only a price proposes the total of
                    the price as written (ParsedTrade.priceUnits8, 1e-8 units),
                    not of the 4-decimal card price: tradeExecutedTotalUnits in
                    email-receipts/parsing/parse-trade.ts (A26-L17).
Test                investment-amount.util.spec.ts (both directions and the
                    refusals); investment-transactions.service.spec.ts -- a SELL
                    of 141 shares supplied as 820.91 stores 820.9100 and
                    5.8220567376, a resent description-only edit keeps the stored
                    total, a quantity change re-derives it. parse-trade.spec.ts:
                    10,000 x 1.23456789 proposes 12,345.6789, not 12,346.0000.
Status              enforced
```

### INV-PRICE-001 -- a stored price is in the currency the security is recorded in

```text
Statement           A row in security_prices is a bare number, and the currency it
                    is read in is securities.currency_code. So a provider answer
                    may be stored against a security only when the currency the
                    provider reports for that answer is the security's own, after
                    one normalization of both sides (a minor quote unit is its
                    major currency: GBX/GBp is GBP, ZAc is ZAR, ILA is ILS), or
                    when it was first converted into it under INV-PRICE-002.
Source of truth     The provider's own metadata: Yahoo's chart `meta.currency`,
                    MSN's chart `currency`. It, not the exchange, is what says
                    which listing answered -- a USD-denominated ETF on the LSE is
                    the case an exchange guess gets wrong.
Enforcement         securities/price-currency.util.ts decides it once:
                    decidePriceCurrency answers store, convert or refuse, from
                    normalizeQuoteCurrency on both sides and verifyProviderCurrency
                    returning accepted/verified, accepted/unverified or refused.
                    SecurityPriceService.refuseForeignCurrency is the single call
                    site wrapper: it runs inside fetchQuoteWithFallback and
                    fetchHistoricalWithFallback (where a refused provider is
                    passed over and the next one faces the same check), inside
                    fillPriceWindow, which goes through neither, and again per
                    security in storeQuote and storeSeries, the only callers of
                    savePriceData and bulkUpsertPrices
                    (price-write.guard.spec.ts). The group paths need the second
                    check (refreshAllPricesGlobally, backfillHistoricalPrices,
                    settleDailyBarsGlobally), because those fetch once for a
                    representative and write for every security sharing its
                    symbol and exchange -- and the group key holds no currency.
                    Those three pass the whole group into the fetch helpers,
                    which accept an answer one member could store
                    (acceptedBySomeMember) rather than judging the group on its
                    representative; the per-security check at the write is the
                    refusal point.
                    The provider contract carries the currency because
                    fetchHistoricalSeries returns a HistoricalSeries bundle; a
                    bare HistoricalPrice[] cannot state what its numbers are in.
                    fillPriceWindow remembers a month as empty only when every
                    routed provider answered it with no bars: a provider that
                    failed, was refused, or answered about another currency
                    (refuseForeignCurrency) leaves the month to be asked again
                    (A26-L20).
                    The transaction-derived writers (upsertTransactionPrice,
                    backfillTransactionPrices) and the valuation fallback that
                    reproduces them (NetWorthService.loadTxPriceSeries) average
                    only rows passing tradePriceInSecurityCurrencySql
                    (securities/trade-price-currency.util.ts): a row whose own
                    exchange_rate converts it (positive, not 1), or whose
                    settlement currency is the security's: the linked cash
                    row's, the split parent's for an embedded line, and for a
                    row with neither the account the API resolves its rate
                    against (resolveSettlementCurrencyPair: the funding
                    account, else a brokerage's linked cash account, else the
                    row's own). Such a price is used as stored: every writer
                    already holds it in the security's currency and the rate
                    is for its cash leg, so applying the rate again would
                    convert it twice. A cross-currency row at rate 1 (an
                    import's crossCurrencyTradeUnconverted trade, its price
                    still in the account's currency) contributes nothing; a
                    date left with no such row gets no transaction-derived
                    price. upsertTransactionPrice deletes the one the day had,
                    and backfillTransactionPrices deletes a transaction-sourced
                    row on any day that has trades but none qualifying (a day
                    with no trade at all is left alone).
Known gap           **Unverifiable is accepted, not refused.** A provider that
                    reports no currency (MSN's chart series routinely does not,
                    and its Quotes endpoint only sometimes does), or a security
                    with no recorded currency, is stored with a logged warning
                    rather than refused: refusing would leave MSN-priced
                    securities with no prices at all. And a stored row still does
                    not record the currency it was written in, so a row written
                    before this check, or written unverified, cannot be audited
                    from the database. Closing that is a column on
                    security_prices plus a migration, which this entry does not
                    claim.
                    **A trade price's currency is inferred, not recorded.** No
                    column says which currency investment_transactions.price
                    is in, so the filter reads it off the rate and the
                    settlement currency and is conservative where they cannot
                    say. A cross-currency row at rate 1 whose price is in
                    fact the security's is left out with the unconverted ones:
                    a QIF/OFX trade the importer found no rate for (it posts
                    no cash and keeps the default 1), a QIF/OFX reinvestment
                    (cash-free, never rated), a KMyMoney trade with no cash
                    split, an API trade given an explicit rate of 1 or settled
                    across a 1:1 peg. Such a day gets no transaction-derived
                    price. And a row written before the filter stays until a
                    backfill or an edit of its day's trades runs (both now
                    delete it). It cannot catch the reverse: a Money
                    trade left unconverted and then paired with a funding row
                    in a third currency (applyInvestmentCashSources) stores
                    that row's ratio as its rate, so its account-currency
                    price passes. Telling those apart needs the row to record
                    the currency its price is in, which no column does.
Concurrency scope   security
Retry semantics     A refusal is deterministic for a given provider answer, so a
                    retry refuses again until the security's currency, symbol or
                    exchange is corrected.
Crash semantics     The check precedes the write on every path, so a crash between
                    them leaves the row untouched rather than half-converted.
Failure response    refuse: no price row is written, the security is reported as
                    failed the way a failed fetch already is, with a tr() message
                    naming both currencies. That message travels as
                    PriceUpdateResult.error / HistoricalBackfillResult.error and
                    is shown verbatim on both client paths: the force-update
                    button (SecurityPriceHistory.tsx) and the refresh hook
                    (usePriceRefresh.ts, which appends the distinct reasons to
                    the partial-failure toast). A failure count alone would not
                    do: this refusal is repaired by correcting the security's
                    currency, symbol or exchange, never by refreshing again.
Required tests      Present: providers/quote-currency.util.spec.ts (the table:
                    match, GBX normalized once, mismatch, either side silent) and
                    security-price.service.spec.ts, which asserts no write mock is
                    called on a mismatched quote, on a mismatched historical
                    series, and when the fallback provider is the mismatching one,
                    that an unreported currency is stored with a warning, and
                    that a group whose representative refuses still prices the
                    members the answer fits (refresh and backfill); and
                    frontend usePriceRefresh.test.tsx, that the refusal reason
                    reaches the toast. For the transaction-derived path,
                    trade-price-currency.util.spec.ts, the
                    security-price.service.spec.ts cases that both reads (the
                    average and the source action) carry the predicate and
                    that the backfill's cleanup deletes only transaction
                    sources, net-worth.service.spec.ts that all three fallback
                    reads carry it, and backend/test/integration/
                    transaction-price-currency.integration.spec.ts against
                    PostgreSQL: a USD security in a CAD brokerage, where the
                    converted row, the row settled in USD at rate 1, a
                    cash-free REINVEST in a brokerage whose linked cash is
                    USD, a row funded from a USD account with no cash row, and
                    a CAD security at rate 1 are stored, the unconverted
                    rate-1 row (with and without a cash row) is not, a mixed
                    day averages only its converted row, both writers delete
                    an old row on an unconverted day (the backfill sparing a
                    day with no trade), and loadValuationSeries' fallback
                    (window and pre-window boundary) agrees.
                    Owed: an integration test that a refused refresh leaves the
                    previous row intact.
Status              partial
```

A GBP listing stored against a USD-configured security understates every close
by the GBP/USD rate -- 23 to 35 per cent over the range in issue #1393 -- and
nothing in the stored series says so, because the series is numbers and the
currency is on another table's row.

The transaction-derived writer (`upsertTransactionPrice` /
`backfillTransactionPrices`) copies an investment row's average trade price into
`security_prices`, so a trade price stored in another currency is the same defect
by another path. The Money import stored a foreign-quoted trade's price and total
in the account's currency at rate 1 until the 2026-10 audit (A26-M24): `mapInvestments`
now converts them into the security's currency with the rate Money recorded on the
trade itself (`TRN.dRateToBase`, `recordedRate`; issue #3352), else the file's own
rate for that date (`resolveFxRate` over the rates recorded on the same
account's other trades and the file's `CRNC_EXCHG` rows), and
carries the rate as `exchange_rate`. Where the file has no rate near the date, the market rate for
that date is used (`MnyMarketRateService`: stored history, then the rate provider)
with a `crossCurrencyTradeMarketRate` warning; with neither, the row is still
stored in the account's currency at rate 1, with a `crossCurrencyTradeUnconverted`
warning. Such a row is now kept out of `security_prices`: the transaction-derived
writers average only rows whose own rate converts them or whose settlement
currency is the security's (`tradePriceInSecurityCurrencySql`), and use the price
as stored rather than converting it again; the backfill also removes a row it
stored for such a day before the filter. The entry stays partial for the
unverifiable-provider gap, for a trade price's currency being inferred rather than
recorded (the conservative exclusions and the third-currency funding case named
under Known gap), and for the owed refused-refresh integration test above.

### INV-PRICE-002 -- a converted price uses the rate for its own date and says it was converted

```text
Statement           A CRYPTO security whose <COIN>-<FIAT> symbol names a fiat
                    other than its own currency is stored in its own currency:
                    each price converted at the rate for that price's date, never
                    a later one, under a source ending in _fx. With no admissible
                    rate, or a provider that does not name the pair's currency,
                    nothing is stored.
Source of truth     securities.security_type, symbol, currency_code and
                    quote_provider, read by priceConversionOf; the provider's
                    reported currency; exchange_rates.
Enforcement         securities/price-currency.util.ts: priceConversionOf says
                    whether and between what, decidePriceCurrency refuses silence
                    and any currency but the pair's. PriceConversionService
                    converts a bar through resolveIndexedRate (INV-FX-001: on or
                    before the date, inside FX_MAX_RATE_AGE_DAYS) and a quote
                    dated today through getLiveRate, and answers null or drops
                    the day when there is no rate. It fills the pair's rate
                    history before converting a series that is thin in it.
                    storeQuote and storeSeries are the only callers of the price
                    upserts (price-write.guard.spec.ts). Volume is stored NULL.
                    currenciesInUse keeps the pair's currency refreshed while the
                    coin is active, held or not. The intraday chart values live bars in the
                    pair's currency (IntradayHolding.barCurrencyCode).
                    An edit that changes the conversion, and its undo or redo,
                    deletes the provider's prices in the old currency or of
                    another coin in its own transaction (clearPricesAfterEdit), then derives the trade
                    prices and loads the holding period again after the commit
                    (repriceAfterEdit). Typed and imported prices stay.
Concurrency scope   security. Both upserts read the security FOR KEY SHARE and
                    write only while its symbol, currency and type are the ones
                    converted from, so a job that loaded it before an edit
                    writes nothing after it.
Retry semantics     Idempotent: a repeated refresh or backfill overwrites the
                    day's row with the same conversion. Settlement re-reads a
                    month, so a rate that arrived late corrects those days; an
                    older day is corrected by updating the prices again.
Crash semantics     Rates commit before the prices they convert, so a crash
                    between them leaves rates and no price. A crash after an
                    edit committed leaves the old prices deleted and the new ones
                    to the next settlement (a month) or Force Update Prices
                    (the holding period); so does a reload the provider failed,
                    which is logged, as a new security's first load is.
Failure response    The security is reported failed (a series: loaded, with a
                    warning) with a tr() message naming the pair and the dates,
                    and saying to update again later or enter a price.
Required tests      Present: price-currency.util.spec.ts (the truth table),
                    price-conversion.service.spec.ts (the specified figures, no
                    look-ahead, rates filled first), security-price.service.spec.ts
                    (one case per write path, a mixed-currency group, a silent
                    fallback provider), portfolio.service.spec.ts (the intraday
                    bar) price-edit-repair.util.spec.ts and
                    backend/test/integration/
                    crypto-price-conversion.integration.spec.ts (edit, undo,
                    redo, and a job that waits on a concurrent edit).
Status              enforced
```

### INV-PORTRESULT-001 -- a period change is not a return

```text
Statement           A surface reporting what a portfolio did over a period
                    reports three figures and not one: valueChange (the two
                    boundary closes subtracted, which includes the money the
                    reader moved in), netExternalFlows (that money), and
                    investmentResult (the difference). A percentage is reported
                    over investmentResult alone. Each figure is null, with its
                    cause named, whenever a component is unknown: a boundary
                    close that is a subtotal withholds the value change, and a
                    flow subtotal with no rate for its day withholds the flow
                    and the result rather than shrinking them. The flow and the
                    value are measured over ONE set of accounts -- the accounts
                    whose cash the series values -- and a movement the flow
                    classifier cannot count (a trade settled outside that set, a
                    split parent mixing an investment line with ordinary cash)
                    withholds the result rather than letting it read as the
                    market's.
Source of truth     The value series from
                    NetWorthService.getDailyInvestments with its completeness
                    bits, and the external-flow classifier
                    loadExternalFlowSubtotals -- the same two the daily
                    movement notification reads, so the two measures cannot
                    disagree about the same accounts.
Enforcement         decidePeriodResult
                    (backend/src/net-worth/portfolio-period-result.util.ts) is
                    the only place the policy is written, pure and
                    table-tested; PortfolioPeriodResultService serves it at
                    GET /net-worth/investments-period-result over the very
                    series the chart draws, converting each day's flow at that
                    day's rate through resolveFxRate and FxAggregate, over the
                    cash accounts isValuationCashAccount names on both sides of
                    a transfer, and counting the two unmeasurable cases into the
                    reasons externallySettledTrade and mixedSplit.
                    PortfolioPeriodResultsBatchService answers the same
                    measure for every trailing window at
                    GET /net-worth/investments-period-results by slicing ONE
                    valuation instead of recomputing it, and the spec's
                    section 8 holds the two routes to identical answers.
                    PortfolioValueReport, PortfolioValueWidget and
                    InvestmentValueChart derive nothing; the client-side
                    arithmetic they used to share is deleted rather than left
                    exported. They plot, lead with and explain the INVESTED
                    part (INV-PORTRESULT-002), which the same payload carries,
                    so the account-level figures are read by the notification
                    and the calendar rather than printed beside a chart.
                    docs/specs/portfolio-period-result.md has the
                    truth table, the numerical examples and the test matrix.
Status              enforced
```

Every surface that reports what a portfolio did over a period now reads
`GET /net-worth/investments-period-result`, or its batch sibling
`GET /net-worth/investments-period-results`: the Portfolio Value Over Time
report, the dashboard's Portfolio Value widget, the Investments page's chart
and the Investments page's Portfolio performance card. The Monthly Comparison
report's per-account investment performance reads the same measure through
`PortfolioPeriodResultService.getPeriodResult` (the `1y` window to the report
month's end, one account per call). None of them derives a figure of its own. Which of the payload's two measures each one leads with is
INV-PORTRESULT-002 below and `docs/specs/portfolio-period-result.md` section
10.7: the four investment surfaces lead with the invested part and explain it
with the invested value change, net invested capital and income beside it --
the three that add up to it -- while the daily
movement notification and the calendar's day layer report the account-level
measure, which is the question they ask. The dashboard's Net Worth chart is not
one of these surfaces -- it reports what a person is worth rather than what a
portfolio earned, and its own measure has not been specified.

### INV-PORTRESULT-002 -- cash is not an investment

```text
Statement           A figure captioned as what a portfolio's INVESTMENTS earned,
                    or as their return, excludes uninvested cash entirely:
                    cash is in neither the amount, nor the numerator, nor the
                    base of the percentage, and paying it into or out of an
                    investment account moves neither figure. The amount is
                    IV(e) - IV(b) - capital flows + income over the securities
                    alone, reconstructed from the ledger as of each day rather
                    than from today's holdings, so a position sold before today
                    still counts on the days it was held. The percentage is a
                    time-weighted return chained daily over the same window,
                    which neutralises buys funded by deposits, sells, share
                    transfers and quantity changes and keeps price change,
                    distributions and reinvestments. A SECOND figure of the same
                    measure answers the reader's own question over the same
                    flows and the same days: the annualised money-weighted
                    return (XIRR) of -IV(b), the per-day capital and income, and
                    +IV(e), which weights each purchase, disposal and
                    distribution by when it happened. Same inputs, same
                    completeness: it is withheld whenever the two figures above
                    are, and additionally when the window is too short to
                    annualise (windowTooShort, under 30 days) or the schedule
                    defines no single rate (mwrUndefined, which is a refusal
                    rather than whichever root a search reaches first). Both are null, with the
                    cause named, whenever a day the chain spans is a subtotal, a
                    capital or income row did not convert, or the window holds a
                    movement the flow classifier cannot count. A window in which
                    nothing was ever invested and nothing was earned is a known
                    zero, not unknown. The value change printed beside such a
                    figure is the same measure's, investedValueChange =
                    IV(e) - IV(b), and reconciles with it exactly:
                    investedValueChange - capital flows + income = the P&L.
                    It is two-ended, known whenever both boundary days are,
                    and computed on the server rather than subtracted by a
                    client.
Source of truth     The securitiesValue component of
                    NetWorthService.getDailyInvestments -- the same replay and
                    the same accepted closes the whole value uses, with the cash
                    left out rather than a second valuation -- and the capital
                    and income rows of loadInvestedCapitalFlowRows
                    (backend/src/net-worth/invested-capital-flow.util.ts),
                    classified by INVESTED_FLOW_KIND_BY_BASE_ACTION in
                    backend/src/securities/investment-replay.util.ts and folded
                    through the same RateIndex the external flows use.
Enforcement         investedPeriodResult
                    (backend/src/net-worth/invested-period-result.util.ts) is
                    the only place the policy is written, pure and
                    table-tested over the spec's twelve worked cases in
                    backend/src/net-worth/invested-period-result.util.spec.ts.
                    Its factor arithmetic is
                    backend/src/common/time-series/twr-chain.util.ts, whose
                    only caller it is, and its rate solver is
                    backend/src/common/time-series/xirr.util.ts, bracketed and
                    pure, with its own spec.
                    Both period-result routes fill the fields from the same
                    arrays, and the batch route's equivalence spec compares
                    them preset by preset. A spec holds every InvestmentAction
                    member to a classification, so a new action is a failing
                    test rather than a silent zero in a capital flow.
                    PortfolioPerformanceCard, InvestmentValueChart,
                    PortfolioValueWidget and PortfolioValueReport read
                    investmentPnl and investmentReturnPercent and plot
                    securitiesValue; the portfolio summary card's
                    "TWR (time-weighted)" is the same measure asked since
                    inception, through
                    PortfolioPeriodResultService.getInvestedResultSinceInception,
                    and carries timeWeightedReturnReasons and
                    timeWeightedReturnSince on the REST shape, the LLM summary
                    and the MCP payload, with moneyWeightedReturn and
                    moneyWeightedReturnReasons beside them from the same slice.
                    A withheld return also carries returnDiagnostics: the
                    window's per-point gaps folded into dated runs by
                    foldIncompleteData
                    (backend/src/net-worth/incomplete-data-ranges.util.ts, the
                    server-side twin of the client fold, bounded per cause with
                    a truncated flag) and resolved to symbols and account names
                    in PortfolioService, which the summary card renders through
                    IncompleteDataDetails so the reader is sent to the security's
                    price history rather than told "no price"; investedValue
                    (frontend/src/lib/invested-value.ts) is the one door to the
                    invested component of a series point.
                    docs/specs/portfolio-period-result.md section 10 has the
                    definitions, the truth table, the twelve numerical cases
                    and the test matrix; section 11 does the same for the
                    money-weighted figure.
                    The Investment Performance report's cards read the same
                    route for its window, and its holdings rows read
                    GET /net-worth/investments-period-result/securities: the
                    same investedPeriodResult run over each security's own
                    component of IV and its own capital and income rows
                    (securityPeriodResults,
                    backend/src/net-worth/security-period-result.util.ts),
                    over the window PortfolioPeriodResultService.measuredFrom
                    draws, so the rows plus unattributedPnl add up to the
                    card; docs/specs/investment-performance-report-period.md.
                    foldDailyInvestments and foldMonthlyInvestments carry value
                    and securitiesValue at the money pipeline's 4dp precision
                    (roundMoney), never Math.round to whole units, and
                    groupSecurityBreakdown does the same for each band and the
                    stacked total: the fold rounding grosze away read a sub-unit
                    holding against a zero baseline as a -100% return, and no
                    downstream ten-thousandths recover the lost precision.
                    Whole-unit rounding is a presentation step at the surface.
Status              enforced. The second definition of the same caption --
                    PortfolioCalculationService.calculateTWR, which valued its
                    boundaries from stored closes alone and dropped an unpriced
                    position out of the value instead of withholding the
                    figure -- is REMOVED rather than deprecated, which is what
                    closes the "two TWRs" gap: there is now one chained return
                    in the codebase and one place it is computed.
```

Cash held in an investment account earns nothing and is not what the reader
means by "how did my investments do". The account-level measure counts it: a
reader with 8,000 invested and 2,000 idle who gains 10% is told +8%, and the
figure moves when they pay cash in without buying anything. The invested
measure is the answer to the question the caption asks, and the account-level
measure -- which is the right answer to a different question -- keeps its own
fields, its own caption and its own consumers.

### INV-PORTCHART-001 -- a portfolio chart opens and closes on its figures' closes

```text
Statement           A portfolio value chart that prints figures measured
                    between two closes draws a line whose first point is the
                    first of those closes and whose last point is the second,
                    on every range, so the value change printed beside it is
                    the line's last point less its first. A range drawn at one
                    point a month is the daily valuation sampled at the
                    window's first day, each month-end inside it and its last
                    day -- never stored month-end snapshots, whose first bucket
                    is the end of the starting month, and never a daily point
                    spliced onto them. An open-ended window opens where the
                    period result's all window does: the day before the
                    scope's first investment transaction.
Source of truth     NetWorthService.getDailyInvestments (the daily fold) and
                    monthEndSampleDates
                    (backend/src/net-worth/series-dates.util.ts);
                    loadFirstInvestmentDate
                    (backend/src/net-worth/investment-inception.util.ts) for
                    where all time opens, shared with the period result.
Enforcement         NetWorthService.getSampledInvestments behind
                    GET /net-worth/investments-daily?sampling=monthEnd and the
                    monthEnd granularity of getInvestmentBreakdown; the
                    service spec holds the sampled points equal to the daily
                    series' on the same days, its first and last included, and
                    the all-time start to the day before the first investment
                    transaction. PortfolioValueReport, InvestmentValueChart and
                    PortfolioValueWidget request those for every non-daily
                    range, and their tests hold the call and the opening label.
                    docs/time-series-contract.md section 2.7 and
                    docs/specs/portfolio-period-result.md section 10.9.
Status              enforced for the three portfolio value surfaces. The
                    investments-monthly route and the monthly breakdown
                    granularity remain on the API with no portfolio chart
                    calling them.
```

The figures and the line were each right on their own and wrong together: the
figures were measured from the period's own start, and a long range's line
opened on the end of the starting month. A reader subtracting the first point
from the last got a number that matched nothing on the page.

### INV-PORTTWR-001 -- the time-weighted return line ends where the card ends

```text
Statement           For one scope, currency and window, the series of the
                    invested part's time-weighted return opens at 0 on the
                    window's first close and its last point equals the period
                    result's investmentReturnPercent. It is drawn only where
                    that figure is reported: a day whose invested value is a
                    subtotal, or a capital or income row that did not convert,
                    withholds the whole series with the period result's own
                    reasons, never a chain restarted past the gap. Deposits,
                    withdrawals and idle cash move no point. Each account of a
                    per-account request is its own scope over the same window,
                    not a slice of the combined series.
Source of truth     investedDayFactors and investedPeriodResult
                    (backend/src/net-worth/invested-period-result.util.ts):
                    the one place a day's base and ending are written, read
                    by the card's chain and by the series alike.
Enforcement         investedTwrSeries reads the same decision, through
                    investedTimeWeightedDecision (investedPeriodResult without
                    the money-weighted solve, plus the factors it chained),
                    and draws only where it reports a figure
                    (backend/src/net-worth/invested-twr-series.util.ts), served
                    by PortfolioTwrSeriesService behind
                    GET /net-worth/investments-twr-series. The util spec holds
                    the last point equal to the decision's return over
                    generated value and flow paths and the withheld cases equal
                    to the decision's reasons; the service spec holds the
                    per-account scoping and the shared opening day.
                    docs/specs/portfolio-twr-series.md.
Status              enforced.
```

The card and a line drawn beside it each chain daily factors; two spellings of
the factor are two returns wearing one caption (#1392), so the series reads the
factors from the function the card reads.

### INV-INTRADAY-001 -- an intraday bar holds what its own day held

```text
Statement           A bar of the 1D / 1W / MTD / 1M Portfolio Value series on
                    calendar day D is valued at the share counts and cash held
                    at the close of D, never at today's holdings row or today's
                    balance. Every finished session in the window ends on one
                    closing point, one grid step after its last bar, whose value
                    and securitiesValue are getDailyInvestments' figures for D.
                    A 1W / 1M series opens on the closing point of the day the
                    period-result service measures the range from, dated on
                    the session that close came from. Today's session is live
                    and has no closing point.
Source of truth     the daily investment fold (NetWorthService.foldDailyInvestments):
                    applyActionToQuantity over the ledger, loadDailyCashBalances,
                    positionCloseAsOf
Enforcement         One fold, two readers. getDailyInvestmentPositions returns
                    the fold's series together with the per-day quantities,
                    closes, close values and cash it recorded while folding;
                    PortfolioService.loadIntradayData values each bar from the
                    entry for the bar's UTC day and inserts the closing points
                    (planSessionCloses, planOpeningClose; the window and the
                    measured-from day are presetWindowStart and
                    presetEarliestDate, the period result's own arithmetic).
                    The security set is every security held on any day of the
                    window, so a position sold mid-window keeps its bars up to
                    the sale.
Concurrency scope   --
Failure response    A day the daily series could not value completely
                    (pricesComplete, fxComplete or cashComplete false) gets no
                    closing point; its bars stand, and a measured-from day in
                    that state gives the series no opening point. A holding
                    with no intraday bars is valued per day at that day's
                    quantity and close.
Required tests      portfolio.service.spec.ts "intraday series on the ledger's
                    per-day positions" (a buy and a deposit mid-window, a sale
                    mid-window, the XGRO Sep 2 closing point, a no-bars holding,
                    today's live session, an incomplete day, the breakdown's
                    closing point) and "the close the series opens on";
                    net-worth.service.spec.ts getDailyInvestmentPositions.
Status              enforced
```

Before this, `loadIntradayData` multiplied every bar in the window by today's
`holdings.quantity` and added today's cash balance, so any trade or deposit in
the last month moved every earlier bar by its size: a CA RRSP with two $2,000
XCNS purchases read about $4,000 high on every day before them, while the 3M
chart (the daily fold) matched the statement. The closing point also absorbs the
difference between the last 15-minute bar's final trade and the official close
(XGRO on 2026-09-02: 38.575 against 38.58, $14.46 on 2,891.173 shares).
`docs/specs/intraday-historical-positions.md` has the truth table and the test
matrix.

### INV-REPORT-001 -- a report's account scope is investment linkage, not account type

```text
Statement           A report over the transaction ledger includes an ordinary
                    categorized cash row whatever account it sits in, and
                    excludes a row that is an investment movement. Membership is
                    decided by what the row IS -- the cash leg of an investment
                    transaction, or a row in a securities sleeve -- never by the
                    account's type. An INVESTMENT account is a pair, and its
                    INVESTMENT_CASH sleeve is ordinary money: salary, interest,
                    fees, transfers in and out; a standalone INVESTMENT account
                    (account_type INVESTMENT with a NULL sub-type, which the
                    ordinary account-create path produces and which net_worth and
                    the monthly comparison already branch on) IS its own cash
                    side.
                    The claim is symmetric, and the account type fails in both
                    directions: an investment action with an explicit
                    fundingAccountId posts its generated cash into an ORDINARY
                    account, where an account-type predicate cannot see it at
                    all.
Source of truth     investment_transactions.transaction_id /
                    .transaction_split_id for the linkage; accounts.
                    account_sub_type for the sleeve. Not accounts.account_type,
                    which is the same value for both halves of the pair.
Enforcement         One predicate, in backend/src/common/investment-filter.util.ts:
                    investmentExclusionSql for raw-SQL report queries,
                    applyInvestmentTransactionFilters for QueryBuilder callers,
                    both built from the same fragments so the two dialects
                    cannot drift. An embedded investment split is excluded by
                    both of its representations -- the split's declared kind and
                    an investment_transactions row pointing at that split -- and
                    at SPLIT-ROW granularity, so an ordinary sibling line on the
                    same split parent survives (excluding the parent would lose
                    it; keying only on transaction_id would miss the embedded
                    line entirely, since its transaction_id is null).
                    A report that reads only the parent row cannot classify a
                    line at all -- t.amount there is the sum of every child --
                    so it derives its figure through
                    reportableTransactionAmountSql: the sum of the children that
                    are neither transfer nor investment, NULL when the row
                    represents no ordinary cash. Spending by Payee now reads qualifying split
                    lines directly, like Spending by Category. Recurring
                    Expenses, Bill Payment History and the Uncategorized list
                    and summary read that instead of t.amount. Duplicate
                    Transactions is the one declared exception, marked in its SQL
                    as a PARENT-IDENTITY REPORT: its subject is the stored row,
                    so a split parent entered twice is a duplicate at its stored
                    amount and the remedy is deleting one whole transaction.
                    Applied by all fifteen ledger queries under
                    backend/src/built-in-reports/ and by the "Uncategorized"
                    filters on the register (transactions.service.ts), the
                    register summary (transaction-analytics.service.ts) and the
                    bulk-update filter (transaction-bulk-update.service.ts) --
                    the last one a write path, where the old predicate let a
                    "select all uncategorized" sweep reach the cash legs a trade
                    owns.
                    A scan of the server says nothing about a client that
                    aggregates the ledger itself: the Expenses by Category
                    widget built its own breakdown from paged transactions and
                    decided what was an investment from the account type, which
                    is this invariant's exact failure and invisible to every
                    guard above. It reads the Spending by Category report now,
                    and frontend/src/test/ui-conventions.test.ts holds that no
                    dashboard widget re-derives a ledger breakdown from
                    transactions. Two scans in
                    backend/src/common/investment-filter.guard.spec.ts: no
                    account-type exclusion anywhere in src/, and every
                    built-in-report query that is not transfer-only carries the
                    exclusion IN THE REPRESENTATION ITS SHAPE NEEDS -- a query
                    joining transaction_splits must use the split-aware
                    conjunction, and a parent-only query must derive its amount,
                    since accepting the bare substring passed exactly the defect
                    the branch audit found (F-RPT-001). Both exemptions are
                    derived from the query rather than kept as a list of file
                    names: transfer-only (an investment cash leg is never a
                    transfer) and the declared PARENT-IDENTITY marker. The
                    classifier carries its own negative controls, so the scan is
                    known to fire rather than merely known to pass.
Concurrency scope   -- (read path)
Retry semantics     -- (read path)
Crash semantics     -- (read path)
Failure response    -- a report answers; it does not refuse.
Required tests      Present: the two source scans above, and
                    backend/test/integration/report-investment-cash.integration
                    .spec.ts, which reproduces issue #1257 against a real
                    database using the real writer
                    (InvestmentTransactionsService.create posts the cash leg)
                    and asserts both directions -- $1,000 of sleeve income
                    reaching Cash Flow and Income by Source, the generated leg
                    staying out of spending, payees, Uncategorized and
                    duplicates, the parent-only consumers reporting a mixed
                    split at its ordinary 60 rather than the parent's 560 or
                    nothing at all (by payee, as recurring spending, and in the
                    Uncategorized list and summary), a pure embedded-investment
                    passthrough being absent from Uncategorized and never
                    learned as a recurring expense, the custom report engine
                    answering the same 60 through five groupings and agreeing
                    with the built-in report over one fixture, a brokerage-sleeve
                    row
                    staying out, generated
                    cash staying out of an ORDINARY funding account's report
                    (BUY debit and DIVIDEND credit), a SELL credit staying out
                    of income, ordinary cash on a standalone INVESTMENT account
                    counting, the VOID and transfer-split exclusions still
                    holding, an embedded investment split not becoming an
                    Uncategorized bucket while its ordinary sibling still
                    counts, the three Cash Flow queries reconciling with each
                    other, and the catalogue-wide claim that adding a trade
                    changes no report's answer. Unit specs mock manager.query and can only
                    assert the text of the SQL, which is why the behavioural
                    proof is the integration suite.
Also covered        backend/src/reports/ -- the USER-DEFINED custom report
                    engine. It reads the same ledger through hydrated TypeORM
                    entities and aggregates in TypeScript, so no SQL fragment
                    reaches it; it gets the same rule in the other dialect
                    (isEmbeddedInvestmentSplit / ordinarySplitLines /
                    reportableTransactionAmount, beside the SQL in
                    investment-filter.util.ts). Its selector always excludes the
                    generated cash leg (investmentLinkedTransactionExclusion) and
                    excludes the securities sleeve
                    (brokerageExclusionForEntity) only from a report that did not
                    NAME an account -- built-in reports have no account picker,
                    this one does, and answering an explicitly scoped report with
                    nothing is worse than showing the rows that were asked for.
                    It hydrates splits.investmentTransaction; its six aggregators
                    iterate
                    ordinary lines and ask for the reportable amount rather than
                    reading a parent's own. Until this was done a generated BUY
                    leg was reported as `Uncategorized` spending and the
                    canonical -560 parent reported 560 rather than 60 (re-audit
                    F-CUSTOM-001) -- existing debt rather than a regression: that
                    engine is byte-identical at the merge base. The two dialects
                    differ by exactly one clause, deliberately: the SQL form
                    drops transfer children because no built-in report using it
                    includes transfers, while this one says nothing about
                    transfers at all. Direction (Income/Expenses only) is
                    applied to the split LINES in that engine, never to the
                    parent's own amount: a -60 expense beside a +500 embedded
                    SELL is a +440 parent, and rejecting that row on its sum
                    discarded the expense before provenance could run (audit
                    F-CUSTOM-DIR-001). The securities-sleeve exception is per
                    ROW, keyed on the accounts the report explicitly names,
                    because conditions inside a filter group are OR'd and a
                    whole-report boolean cannot tell `account = Brokerage OR
                    category = Salary` from `account = Chequing OR payee = Acme`
                    (F-CUSTOM-OR-001).
                    Transfer SPLIT LINES are the report's own decision, not this
                    invariant's: `includeTransfers` is applied per LINE in that
                    engine (`narrowSplitLines`), because a split parent carrying
                    a transfer line is not itself a transfer -- so a -260 parent
                    of -60 groceries and a -200 transfer reported 260 until it
                    was. Investment provenance is a property of the data; which
                    transfers to count is a property of the report.
                    The AI forecast baseline
                    (ai/forecast/forecast-aggregator.service.ts) reads one row
                    per payment with no split join, so it derives the reportable
                    amount too: it had been training on a -560 parent as 560 of
                    household spending.
                    The category-keyed aggregates (ai/insights, budgets'
                    actuals and generator, the category page, grouped totals
                    by category) once relied on an INNER JOIN to a category to
                    keep a generated cash leg out. The Money and KMyMoney
                    importers give that leg a category, so such a row counted
                    in a budget and not in Spending by Category. Since issue
                    #2657 each of them applies the linkage exclusion as well
                    (docs/specs/investment-charges.md section 9.3), and
                    backend/src/common/investment-category-postings.guard
                    .spec.ts fails a per-category ledger read that carries no
                    exclusion (INV-CHARGE-005).
Status              enforced
```

The defect this records was not a subtle one: with `AND a.account_type !=
'INVESTMENT'` in place, sixteen of the twenty-three integration cases above
fail, and the rest pass only because every report was uniformly empty for that
account. The focused audit of issue #1257 recorded the same root as
`F-1257-001` (MEDIUM, derived reporting only -- no stored balance is wrong) and
the naive-repair trap as `DR-1257-001`.

The parent-only half was found by a second audit, of the fix itself
(`F-RPT-001`), and is worth recording as its own lesson: removing a filter that
was hiding too much exposes every row it was also hiding *correctly*. The
account-type predicate had been doing two jobs, and only one of them was wrong.
Five of the cases above fail on the first fix and pass on the second.

### INV-REPORT-002 -- a chart reduction never reaches a figure

```text
Statement           Reducing a series so it fits a chart axis is a RENDERING
                    decision and reaches nothing else. No count, total, average,
                    percentage, summary card or export may be derived from a
                    down-sampled or lossily bucketed series; each is derived from
                    the full data the reduction was made from. Two reductions,
                    because a series is one of two kinds: a STOCK (a balance, a
                    running total) has a value at a point in time, so showing
                    every Nth point drops resolution while every point still
                    drawn means what it meant; a FLOW (what a period paid) only
                    means anything over an interval, so dropping a point deletes
                    the interval it stood for and the chart shows a subset
                    presented as the whole. A flow is reduced by SUMMING
                    contiguous groups.
                    What the ban names is a reduction that CHANGES a figure's
                    meaning or provenance, not the word "aggregate": a rollup
                    that preserves both is not one. The Debt Payoff Timeline's
                    summary reads the full monthly series precisely because a
                    month's end-of-month balance and cumulative totals are the
                    same facts the events carry, exactly. A count is the case
                    that is never preserved -- a month is not a payment. Weekly
                    and biweekly schedules, extra principal payments and two
                    payments in one month all collapse into one bucket, so a
                    count taken after aggregation is wrong before any sampling
                    happens.
                    Provenance is the other thing an aggregation must preserve,
                    and it survives only by being part of the group's IDENTITY.
                    Which side of the history/projection line a row is on is
                    grouped ON, never computed from the group's members
                    afterwards: a weekly, biweekly or semi-monthly loan routinely
                    has a real payment and a projected one in the same calendar
                    month, so a month keyed on its label alone is a bucket that
                    is neither measured nor predicted. One bar cannot honestly be
                    half measured and half predicted, and neither can the row a
                    bar is built from.
                    A label is therefore not an identity. Two chart rows share
                    one -- the month either side of the line, and a bucketed flow
                    row labelled as the span it covers -- while recharts keys its
                    category axis, its tooltip lookup and every ReferenceLine on
                    the datum's own value, so two rows under one label collapse
                    onto one category and a marker drawn there lands on whichever
                    came first.
Source of truth     The unreduced series -- for a loan, the payment events
                    frontend/src/lib/loan-history.ts derives from the ledger.
Enforcement         One module: frontend/src/lib/chart-sampling.ts
                    (sampleStockSeries for a stock, bucketFlowSeries for a flow,
                    CHART_MAX_POINTS the shared budget, axisKeyFor/axisTickLabel
                    the row identity a category axis is keyed on). The reduced
                    series is bound to its OWN name and handed to a chart; the
                    full series keeps the name every figure reads. The payment
                    count is historicalPaymentCount (loan-history.ts), read by
                    both the Debt Payoff Timeline and the Loan Amortization
                    report so one loan cannot have two answers.
                    Monthly aggregation in DebtPayoffTimelineReport groups
                    contiguous runs over a DATE-ORDERED series keyed on the month
                    AND the row's side of the line, so the group's provenance is
                    its key rather than a property derived from its members, and
                    a future-dated posted payment landing among the projected rows
                    opens its own run instead of being folded back into a month
                    it no longer sits beside. Each resulting row carries an
                    axisKey (its position, then its label) and the charts pass
                    axisTickLabel as their tickFormatter, so the two rows of a
                    shared month are two categories and the tick still reads the
                    month. Whether a projection EXISTS is read from the
                    projection's own rows, never from whether aggregation left an
                    all-projected row: a loan paying off inside the month of its
                    last real payment has a projection whose every row shares that
                    month, and asking the aggregate erased the "Today" divider and
                    the Est. Payoff card together with the forecast principal.
                    frontend/src/lib/chart-reduction.guard.test.ts holds four
                    scans: no count taken by filtering a schedule on isProjected
                    anywhere in src/, no group's provenance derived from its
                    members (`.every(... isProjected ...)`, the exact shape that
                    called a mixed month historical -- `.some` and `.filter` are
                    left alone, being ordinary questions about rows nothing has
                    merged), both loan reports reading the shared count, and no
                    reduced series measured (.length, .reduce, .filter, .some,
                    .every, .forEach, .flatMap) -- a lookup such as .find, which a
                    tooltip needs, is allowed because it cannot aggregate. A fifth
                    pins the Debt Payoff Timeline's three category axes to
                    dataKey="axisKey" and axisTickLabel, since keying one back on
                    the month is how two rows collapse into one. The
                    measurement scan reads one file at a time, so it can only
                    see what a reduced series is CALLED: any name a
                    reduced binding is ALIASED to in the same file
                    (`return { points: chartPoints }`) is banned under the same
                    rule, and a reduced series crossing a module boundary keeps
                    its name so the consuming file is scanned for the name it
                    uses. The binding scan is pinned to an exact list, so a
                    rename cannot silently make the measurement scan scan
                    nothing, and both the alias rule and the measurement scan
                    carry planted-violation controls.
                    A marker drawn ON a reduced series is keyed to that series,
                    not to the full one: a recharts ReferenceLine whose value
                    matches no axis category is silently not drawn, so the
                    Payment Distribution chart's "Today" divider comes from the
                    first projected BUCKET's own axis key -- the balance chart's
                    key addresses a row of a different series, and a bare month
                    matches no bucketed range.
Concurrency scope   -- (render path)
Retry semantics     -- (render path)
Crash semantics     -- (render path)
Failure response    -- a chart draws; it does not refuse.
Required tests      Present: the source scans above; the unit matrix in
                    frontend/src/lib/chart-sampling.test.ts (a stock sample keeps
                    the endpoints and every kept row and emits each index once; a
                    flow bucket conserves the total, stays within the budget,
                    hands each bucket its own position and never merges across a
                    boundary -- split 101/99 rather than 100/100, so the
                    transition falls INSIDE a group and the flush is what saves
                    it, since an even split passes with the boundary mechanism
                    deleted; and an axis key is unique per row, prints its label
                    back including a label holding the separator, and passes a
                    non-key value through); and the behavioural cases in
                    frontend/src/components/reports/DebtPayoffTimelineReport
                    .test.tsx, which assert Payments Made against a 300-payment
                    history while the chart is sampled, two payments in one month
                    counted as two, 26 biweekly payments counted as 26 rather
                    than 12, the distribution chart conserving every month's
                    principal, the distribution chart's "Today" marker naming a
                    key its own axis has, and the history/projection transition
                    surviving the stride. Each fails on the pre-fix component
                    with the figures issue #1244 reports (61, 1, 12, half the
                    money, a marker on a month no bucket is called).
                    Four more hold the provenance rule, on a 0% weekly loan whose
                    one real payment (100 on 3 Aug) and two projected payments
                    (100 each, 17 and 24 Aug) all fall in August, with the clock
                    pinned to 2026-08-10: August's historical principal is 100 and
                    its projected principal 200 rather than 300 of history; the
                    historical balance is the measured 200 rather than the
                    projection's end-of-month 0; the report still knows it has a
                    projection when the loan pays off inside that month, so the
                    Est. Payoff card and the "Today" divider are both drawn and
                    the two August rows are two axis keys under one label; and a
                    future-dated posted payment interleaved with the projected
                    rows stays in its own run, leaving the chart date-ordered with
                    October carrying both a historical and a projected row. All
                    four fail on the merged #1280 component.
                    Each case waits on the COUNT rather than on the chart
                    mounting: a loan carrying terms projects from its current
                    balance alone, so the chart appears on a projection-only
                    schedule one render before the transactions are adopted, and
                    a test barrier that resolves there measures the wrong render.
                    The recharts test mock serializes each chart's `data` and
                    each ReferenceLine's `x`, since a mock that discards either
                    cannot tell a sampled series from a full one, nor see a
                    marker vanish.
Status              enforced
```

The reduction was written for the balance curve, where it is correct, and then
inherited by the count, the totals and the Payment Distribution chart because
all four read one array. That is the shape to look for: a variable that is
assigned its own reduced form (`points = points.filter(...)`) leaves nothing
downstream able to tell which of the two it holds.

The first fix stopped the reduction reaching a figure and left the step BEFORE
it -- monthly aggregation -- grouping on the label alone, so the boundary-aware
reducer that #1244 added was handed rows whose provenance had already been
merged away (PR #1280 audit, F-1280-01). That is the second shape to look for:
a property recomputed from a group's members (`group.every(...)`) is a property
that was not part of what made the group, and the answer is only as good as the
grouping. Make it part of the key, and a mixed bucket becomes unrepresentable
rather than mislabelled.

### INV-REPORT-003 -- a transfer leg is a named flow, never income, expenses or net

```text
Statement           A transfer leg appears in a report only as a NAMED FLOW, and
                    never inside that report's income, expenses or net. A named
                    flow is one of two things:
                    - a tag-key bucket's tagged inflows / tagged outflows
                      (taggedInflows / taggedOutflows), present only when the
                      report was asked for a tag-key breakdown
                      (docs/specs/report-tag-key-breakdown.md section 3);
                    - a Cash Flow Sankey destination class: an outflow to
                      "Savings & investments", "Debt payments" or "Other
                      accounts", or an inflow "From savings & investments",
                      "Borrowed" or "From other accounts", decided by the
                      counterpart account's type
                      (docs/specs/sankey-cash-flow.md sections 3-5);
                    - a row of the Monthly Category Breakdown's Transfers
                      group: a Transfer category's outgoing or incoming row
                      for the legs holding it, an account's for every other
                      leg (docs/specs/transfer-categories.md section 7);
                    - a custom report's transfer measure (Outgoing,
                      Incoming or Net), which reads transfer legs only
                      (docs/specs/transfer-categories.md section 8);
                    - the Transfers section of a pivot table's Income and
                      expenses field, after its Net income line (its
                      Overall result with realized gains)
                      (docs/specs/custom-report-pivot.md section 8).
                    Each leg counts once, by its own account and its own sign.
                    Without one of those two, a report excludes transfers
                    exactly as before. Transfers never enter income, expenses or
                    net under either model.
Source of truth     transactions.is_transfer and
                    transaction_splits.transfer_account_id for what a leg is;
                    the leg's own signed amount for its direction.
Enforcement         Every income/expense query keeps t.is_transfer = false and
                    the split transfer-leg exclusion on every branch
                    (income-reports.service.ts, spending-reports.service.ts and
                    the categorized query of cash-flow-sankey.service.ts). The
                    tag-key transfer-flow subqueries run only when tagKey is set
                    and write only taggedInflows / taggedOutflows. The Sankey's
                    transfer queries write only the class:* / inflow:* nodes,
                    which its totals report as outflows / inflows beside
                    expenses / income rather than inside them. The
                    breakdown's transfer query writes only its Transfers
                    group, outside income, expenses and balance
                    (monthly-category-breakdown.service.ts); a transfer
                    measure replaces the report's direction and reads legs
                    only (reports.service.ts, report-config.ts). A pivot
                    table's Income and expenses field files every leg under
                    Transfers whatever category it holds, before it reads
                    the category's type (createSectionOf in
                    backend/src/reports/report-pivot-income-expense.ts).
Concurrency scope   -- (read path)
Retry semantics     -- (read path)
Crash semantics     -- (read path)
Failure response    -- a report answers; it does not refuse.
Required tests      income-reports.service.spec.ts: a parity spec proves the
                    no-tagKey response unchanged and a numeric spec lands a
                    tagged transfer in taggedInflows and not in income.
                    cash-flow-sankey.service.spec.ts: a transfer leg lands on its
                    class node and never in totals.income or totals.expenses.
                    transfer-category-reads.integration.spec.ts: the
                    breakdown's Transfer category rows leave income,
                    expenses and balance at zero.
                    report-pivot-income-expense.spec.ts and
                    report-custom-pivot.integration.spec.ts: a whole
                    transfer and a split's transfer line move the Overall
                    total and not Net income.
Status              enforced
```

The amendment widened "named flow" from the tag-key buckets to the Sankey's
destination classes. The half that matters -- a transfer is never income -- is
unchanged: the Sankey reports a savings transfer as an outflow beside the
expenses, never as one of them.

A custom report with direction BOTH measures account movement in its ungrouped
transaction list (metric NONE) and its TOTAL_AMOUNT groups and headline.
With **Include transfers**, the client labels that measure "Net cash movement"
(`customReportMeasure`). Each qualifying leg counts with its own sign. A
same-currency pair in scope cancels. When one side is in the reporting currency
and a settled counterleg is available, the report values the pair at the
amounts transferred (INV-FX-002). Independent market valuations can leave a
residual. A transfer with just one side selected contributes that side alone.
Grouped NONE also sums signed postings. AVERAGE divides their signed sum by the existing group count (INV-REPORT-004).

### INV-SANKEY-001 -- the Cash Flow Sankey closes

The design (`docs/specs/sankey-cash-flow.md`) names these five SANKEY-001
to SANKEY-005; the catalog prefixes them like every other entry.

```text
Statement           income + inflows + deficit = expenses + outflows + unspent,
                    in integer units of the reporting currency's minor unit
                    (10^-places: cents for USD, whole yen for JPY, issue
                    #2410), with at most one of deficit /
                    unspent non-zero. The residual is arithmetic, never a
                    transaction, and a diagram that does not close is never
                    drawn.
Source of truth     The per-link FxAggregate buckets the response's links are
                    built from.
Enforcement         assembleCashFlowSankey
                    (backend/src/built-in-reports/cash-flow-sankey-assembly.ts)
                    computes the residual from the same buckets the links come
                    from, then assertClosingIdentity re-reads the links it is
                    about to return: what enters the hub equals what leaves it
                    and equals both sides of the totals, and every pass-through
                    node (a depth-2 parent, a class with its accounts) balances.
                    A failure throws SankeyIdentityError, which
                    CashFlowSankeyService logs with the discrepancy and answers
                    as a 500. Checked only while every total is known: an
                    incomplete answer has a null residual (INV-SANKEY-004).
Concurrency scope   -- (read path)
Retry semantics     -- (read path)
Crash semantics     -- (read path)
Failure response    500 with the discrepancy logged; never a drawn diagram.
Required tests      cash-flow-sankey.service.spec.ts (truth table A, the design's
                    numerical example, the refusal and its 500);
                    cash-flow-sankey.property.spec.ts (200 generated ledgers at
                    both depths); cash-flow-sankey.integration.spec.ts (the
                    numerical example on real PostgreSQL).
Status              enforced
```

### INV-SANKEY-002 -- a transfer leg counts once, by scope and class

```text
Statement           A transfer leg is a Sankey flow only when its own account is
                    in the report's scope and its counterpart is not; it counts
                    once, at its own signed amount, in the class its
                    counterpart's account type decides. Both legs of a transfer
                    between two in-scope accounts are invisible. A credit card is
                    never a debt class.
Source of truth     transactions.account_id and the linked row's account (whole
                    transfers); transaction_splits.transfer_account_id (split
                    lines); accounts.account_type of the counterpart.
Enforcement         wholeTransferLegsQuery and splitTransferLegsQuery
                    (backend/src/built-in-reports/cash-flow-sankey.service.ts)
                    select t.account_id = ANY(scope) AND the counterpart NOT IN
                    scope in SQL; classifyCounterpart maps the type to a class.
                    A leg whose counterpart the reader cannot see (deleted,
                    never linked, or a cross-owner transfer's other leg) is
                    "Other accounts" under "(unlinked account)". The register a
                    transfer node opens lists the same legs:
                    sankeyFlowPostingSql
                    (backend/src/built-in-reports/sankey-flow-register.ts)
                    states the same scope and direction rules and reads
                    classifyCounterpart's own constants (issue #3251).
Concurrency scope   -- (read path)
Retry semantics     -- (read path)
Crash semantics     -- (read path)
Failure response    -- a report answers; it does not refuse.
Required tests      cash-flow-sankey.integration.spec.ts (widening the scope to
                    the savings account makes the chequing-to-savings leg
                    internal; the mortgage side is read only without chequing);
                    cash-flow-sankey.property.spec.ts (a transfer contributes once
                    or not at all, from the ledger); truth table B in
                    cash-flow-sankey.service.spec.ts;
                    cash-flow-sankey-register.integration.spec.ts (each node's
                    register rows add up to its figure).
Status              enforced
```

### INV-REPORT-004 -- a category's cost is its signed sum within the category

```text
Statement           A category's figure in a report is the signed sum of its
                    rows of both signs, netted within that one category and
                    never across two. In Spending by Category a refund lowers
                    the cost of an expense category already assigned to the
                    posting. Activity with zero net stays visible; when refunds
                    exceed debits the category has negative net spending.
                    Transfers are not a category and are not netted, except
                    under a custom report's transfer measure: there a
                    category's transfer legs (whole legs and split transfer
                    lines) net within that category, and the measure reads
                    the negative legs as a magnitude (Outgoing), the
                    positive legs (Incoming) or their signed sum (Net)
                    (docs/specs/transfer-categories.md section 8).
Source of truth     The signed amounts on transactions and transaction_splits.
Enforcement         Spending by Category sums NET_SPEND_AMOUNT within each
                    group. An assigned expense category with qualifying activity
                    keeps its row at any sign. Income reversals are excluded from
                    spending. Tax Summary retains each classified leaf in its
                    income or expense section at any sign. Unclassified
                    spending groups use isNetSpending
                    (backend/src/built-in-reports/spending-reports.service.ts);
                    client summaries: netEntityTotal. Custom report engine
                    (backend/src/reports/reports.service.ts): each line lands in
                    a (group, category) cell, signed; a cell is kept only when
                    its net is in the report's direction (EXPENSES_ONLY:
                    isNetSpending of the negated net; INCOME_ONLY: a positive
                    net). After direction filtering, TOTAL_AMOUNT and grouped NONE sum signed cells.
                    Its complete headline nets the eligible components before
                    display rounding. Its known subtotal excludes incomplete
                    category/currency parts consistently across groupings.
                    Tag rows can overlap: their headline
                    uses each component once, and counts a parent transaction
                    once even if distinct splits contribute. AVERAGE divides the signed numerator by the existing count for each group.
                    Without a transfer measure, its headline includes each qualifying component once
                    and divides by the number of distinct contributing transactions across groups.
                    The ungrouped BOTH / NONE list preserves each row's sign.
                    The signed measures use "Net amount" or "Net cash movement"
                    with transfers. See customReportMeasure in
                    frontend/src/lib/custom-report-measure.ts.
                    Under a transfer measure (config.transferMeasure,
                    aggregationConfig in backend/src/reports/report-config.ts)
                    netLinesOf keys a transfer leg's cell by its category
                    rather than by the leg, and a group a rate is missing
                    from is marked incomplete, a net's value withheld.
                    The loan history's Interest Paid
                    (frontend/src/lib/loan-history.ts) sums each interest row
                    signed, so a lender's refund nets (A26-S15-05).
                    backend/src/common/category-net.guard.spec.ts (the report,
                    budget, analytics and assistant aggregators) and
                    frontend/src/lib/category-net.guard.test.ts (lib/, the
                    reports, dashboard and budget components, app/) fail a
                    per-row Math.abs summed into a figure (an accumulator, a
                    reduce, a reassignment, a map bucket's .set or a .push,
                    sumMoney / sumConverted / pageSum / an aggregate's add)
                    and SUM(ABS( in server SQL. An absolute
                    value taken after the net (a ranking key, a slice size,
                    a category's net) or over rows of one sign carries its
                    reason on the line as `abs-after-net:`; the tag-key
                    breakdown's documented per-row magnitude is one, since a
                    tag value is not a category.
Concurrency scope   --
Failure response    --
Required tests      Integration:
                    backend/test/integration/report-signed-expense-categories.integration.spec.ts
                    (purchase of 100, refunds of 30, 100 and 150: category and
                    headline read 70, 0 and -50 respectively);
                    backend/test/integration/report-custom-net-and-search.integration.spec.ts
                    (Groceries -100 and +30: expense magnitude 70, signed BOTH
                    total -70. A saved BOTH / TOTAL_AMOUNT report re-executes
                    with signed groups.) reports.service.spec.ts also covers
                    signed tag totals over overlapping groups;
                    frontend/src/lib/loan-history.test.ts "nets an interest
                    refund";
                    backend/test/integration/report-custom-transfer-measure.integration.spec.ts
                    (the numerical example of docs/specs/transfer-categories.md
                    section 8.3 in CAD and EUR, and its missing-rate case);
                    report-signed-expense-categories.integration.spec.ts
                    "nets an expense with its refund and an income with its
                    reversal" (Groceries -100 and +30 read 70 of spending,
                    Salary +500 and -50 read 450 of income, neither netting
                    across the other); the two guards above, each with planted
                    violations of every form and the marker checked in both
                    directions.
Status              enforced
```

### INV-REPORT-005 -- a report figure is rounded once, from its own components

```text
Statement           A reporting-only money figure is rounded once, from the
                    exact sum of its converted components, at the precision
                    it is presented at: on the wire, its currency's own
                    places, so the screen, the CSV, the PDF and the assistant
                    read one figure. No part (a cell, a category, a month,
                    a node) enters the figure above it as its rounded reading,
                    so an additive total is the same for every grouping that
                    holds each component once; a direction decision reads the
                    sign before rounding; a presentation whose parts must add
                    up apportions them from the parent's single rounding. A
                    posted amount is the fact and is not re-derived.
Source of truth     The converted components, accumulated in FxAggregate
                    (backend/src/common/fx-aggregate.ts), each held at its
                    fifteen significant digits and never at fewer than twelve
                    places (issue #2414); the places a figure is read at,
                    reportPlacesFor (backend/src/common/report-figure.ts).
Enforcement         FxAggregate.merge / mergeNegated fold a part exactly;
                    FxAggregate.sign reads a direction; apportionUnits splits a
                    parent between its parts; knownSubtotalAt(places) /
                    totalAt(places) and reportFigure read a report figure at
                    its currency's places (issue #2410: the built-in and
                    custom reports, the Sankey, the budget reports, the
                    monthly net worth, the portfolio summary and the
                    Portfolio Value series, the assistant's and MCP's report
                    tools). Applied in the Cash Flow Sankey
                    (cash-flow-sankey-assembly.ts), the custom report
                    (report-net-cells.ts, report-rows.ts), the built-in
                    reports converted in stage 1
                    (docs/specs/report-rounding-and-aggregation.md section 5),
                    convertDatedRows, convertingTotal
                    (backend/src/common/converting-total.ts, issue #2538),
                    the monthly net worth, the Monthly
                    Comparison's changes (each the difference of the two
                    months' aggregates), the portfolio
                    gains (each account's and the summary's), the AI
                    insights, forecast and flow totals and the client's
                    sumConverted
                    (frontend/src/lib/currency-total.ts). The window's net
                    worth change is the server's netWorthChangeFromStart
                    (the first and last months' aggregates, one difference
                    read once), which the Net Worth report and widget read
                    through netWorthWindowChange
                    (frontend/src/lib/net-worth-change.ts); the client's
                    charts of report figures carry the server's figures
                    rather than whole units into their tables, tooltips,
                    cards and CSVs (issue #2412). A total the response
                    carries is read rather than rebuilt (the custom report's
                    shares and headline, the Cash Flow PDF's category
                    totals, Weekend vs Weekday's weekendShare /
                    weekdayShare), and a page total folds its parts' exact
                    sums: combineTotals rounds the signed sum of
                    ConvertedTotal.exact once (issue #2413). The Monthly &
                    Yearly Breakdown's totals
                    (monthly-category-breakdown-totals.ts), a tag-bucket
                    period's Balance and the Foreign Currency Fees totals
                    (fx-fee-totals.ts, GET /transactions/fx-fee-totals) are
                    the server's, each folded from aggregates and read once.
                    Income by Source sends each source's percentage, divided
                    from the unrounded aggregates, which the report, its
                    dashboard widget and the dashboard trivia read. A total
                    only an investment report's page can build (Realized Gains,
                    Dividend Income, Dividend Yield Growth, the allocation
                    reports, their dashboard widgets and the geographic
                    allocation) is the exact sum
                    of its rows' figures through pageSum / foldPageSums, each
                    share and yield through pageRatio
                    (frontend/src/lib/page-total.ts); a security held in
                    several accounts rolls up at money precision
                    (aggregateHoldingsBySecurity); Portfolio Value's
                    by-security tooltip reads the point's own total, and an
                    unknown band is unknown in its table and CSV (issue
                    #2414). The budget paths fold each line's aggregate
                    (CategorySpending's spendingAggregates /
                    transferSpendingAggregates / transferIncomeAggregates,
                    through resolveCategorySpentAggregate, sumLineActuals and
                    resolveBudgetIncomeAggregate in budget-spending.util.ts):
                    Budget Health's income and expense sides, the budget
                    trend's open and live months and category series, the
                    daily activity, the seasonal patterns, the budget
                    summary's total spent and Total Budget Funding
                    (budgetFunding), the period close's frozen totals, the
                    alerts' milestone, flex-group and income-shortfall totals
                    and linked income; a line's own figure keeps its
                    reading. A bucket's spent and the unassigned spent fold
                    their lines' aggregates (computeBudgetBucketFigures'
                    spentOf), which the live card
                    (getSummaryWithLineAggregates) and the period close
                    (PeriodActuals.lineAggregates) pass alike, so the frozen
                    figure is the one the card showed (INV-BUDGET-001; rows
                    frozen before issue #2925 keep their figures). The
                    Monthly Comparison's investment figures are read once at
                    the report's places from the daily fold's readings and
                    the flow aggregates (getPeriodResult's reportPlaces,
                    investedFiguresAtPlaces, issue #2925). The sector, country and asset-class weightings
                    (sector-weighting.service.ts) fold each bucket as an
                    aggregate read once at the reporting currency's places,
                    divide every share from the unrounded sums and send the
                    unclassified share (unclassifiedPercentage), which the
                    Geographic Allocation and Sector Weightings reports and
                    the look-through slices read. The net worth series sends
                    each month's netWorthChangePercent from the two months'
                    aggregates, which the dashboard's month change reads.
                    The portfolio summary reads an account's totals once at
                    its currency's places -- its market value at its money
                    precision, because the Accounts page and the dashboard
                    add it across accounts -- and sends what the client added:
                    each account's valueWithCash and costBasisWithCash,
                    and accountCurrencyTotals, the accounts folded in their
                    shared currency as known* figures beside its
                    valuationComplete (accountCurrencyTotals in
                    portfolio.service.ts), which the Investments page, the
                    Portfolio Value report, the asset allocation chart, the
                    Investment Performance report, the Portfolio Summary
                    card's foreign view and its headline read
                    (accountValueWithCash, frontend/src/lib/portfolio-headline.ts); a holding's own value, cost and gain leave
                    unrounded, the exact components a page total folds. The
                    Portfolio Value report's intraday bars are aggregates of
                    their unrounded contributions read once at the display
                    currency's places, a finished session closing on the
                    daily fold's aggregate at the same places, and the
                    intraday breakdown apportions its bands as the daily one.
                    A converted component folds as its FxConversion
                    (backend/src/common/fx-conversion.ts; the client's
                    frontend/src/lib/fx-conversion.ts): the amount, a
                    multiplier and a divisor, multiplied exactly in a BigInt
                    and divided once at 10^-20, and a sum with no computed
                    double among its parts is read in integers (issue #2925).
                    The doors return it: conversionAtDate,
                    conversionOfRateBasis (a row's own rate divides),
                    convertAtTransferAmounts, the report converter,
                    PortfolioCalculationService.conversionToDefault (an
                    inverse observation divides), and on the client
                    useExchangeRates' conversion / conversionToDefault,
                    conversionWithRateMap and conversionOfRowAmount; every
                    report, net worth, budget, analytics, AI, portfolio and
                    page total folds it, and
                    backend/src/common/fx-conversion.guard.spec.ts fails an
                    aggregate fed a double product or quotient of an amount
                    and a rate, and any call of the double-returning
                    convertAtDate / convertRateBasis / convertToDefault other
                    than a unit-rate probe or a sanctioned single figure (a
                    price point of a ratio), so a double cannot reach an
                    aggregate through a variable. The client folds at the
                    same 10^-20. A figure a page sums leaves the server
                    unrounded at its fifteen significant digits
                    (unroundedFigure: Realized Gains' and the monthly capital
                    gains' rows, the latter folded as aggregates, which the
                    investment account page's year to date folds as the
                    Realized Gains report does; each
                    account's unroundedMarketValue, which the Accounts page
                    and the dashboard add), and a security held in several
                    accounts rolls up exactly and unrounded (unroundedSum in
                    frontend/src/lib/page-total.ts). Left by decision: a
                    holding's value is quantity x price converted, held as
                    that double, and the cash-flow forecast rounds each
                    projected occurrence as the posting it models.
                    backend/src/common/report-rounding.guard.spec.ts fails an
                    addConverted, add, sumMoney, +=, -=, + or - over an
                    aggregate's knownSubtotal / unroundedSubtotal /
                    knownSubtotalAt(...) / totalAt(...) (a sort comparator
                    excepted), and an isNetSpending over a reading or a
                    roundMoney; a reading first stored in a variable and then
                    folded passes it. The same spec fails a four-place
                    knownSubtotal read in the report engines
                    (backend/src/built-in-reports, backend/src/reports) outside
                    a sort comparator; elsewhere (the budget reports, the
                    monthly net worth, the assistant's tools) the places are
                    held by each surface's specs.
Concurrency scope   -- (read path)
Retry semantics     -- (read path)
Crash semantics     -- (read path)
Failure response    -- a report answers; it does not refuse.
Required tests      backend/src/common/fx-aggregate.spec.ts (mergeNegated, sign,
                    apportionUnits over generated parts);
                    cash-flow-sankey.property.spec.ts over two-currency ledgers
                    (closes at both depths, depth moves no total, each side's
                    total is one FxAggregate over its rows);
                    cash-flow-sankey.service.spec.ts "rounds each figure once";
                    reports.service.spec.ts "rounded once, whatever the
                    grouping" (generated three-currency ledgers under seven
                    groupings against one FxAggregate over the rows); an
                    "issue #2384" case in each built-in report's spec, the AI
                    aggregators' and frontend/src/lib/currency-total.test.ts;
                    the "issue #2410" cases (a 2.50498 figure reads 2.50 in
                    the built-in reports, the custom report's headline and
                    transaction list, the Sankey and generate_report over the
                    real Spending by Category; a JPY report and Sankey in
                    whole yen), fx-aggregate.spec.ts at 0, 2, 4 and 8 places
                    and the Sankey property specs over CAD and JPY ledgers;
                    the "issue #2412" cases (net-worth.service.spec.ts's
                    change from the first month; the client's totals of
                    months that each round up, a slice and a tagged outflow
                    of 0.40, a Year over Year month the response does not
                    carry); the "issue #2413" cases (currency-total.test.ts's
                    two sides that each round up; the accounts page's,
                    bills page's, register's and Account Balances' nets; the
                    custom report chart's share under an average metric and
                    over a listed row's headline; the Cash Flow PDF's
                    category totals; comparison-reports.service.spec.ts's
                    weekend share and means from the unrounded sums; the
                    Sankey's merged figures; fx-fee-totals.spec.ts and
                    getFxFeeTotals over three 2.50496 fees;
                    monthly-category-breakdown-totals.spec.ts and the
                    breakdown service's year fold; the tag bucket's period
                    Balance in income-reports.service.spec.ts); the "issue
                    #2414" cases (two 7.681 EUR receipts at 1.2475589116 read
                    19.16 on one date and on two in fx-aggregate.spec.ts,
                    Income by Source, the custom report and
                    currency-total.test.ts; Income by Source's two equal
                    sources at 50%; the custom report's generated ledgers
                    against an exact decimal reference and each category's
                    share against its exact ratio; page-total.test.ts; each
                    investment report's total of rows whose float sum drifts
                    below a half-cent, and Portfolio Value's unknown band);
                    the INV-REPORT-005 boundary cases (two lines netting
                    1.00004 total 2.0001, two netting -0.00249 total 0.00 at
                    two places) in budget-line-aggregates.spec.ts,
                    budget-health-reports.service.spec.ts,
                    budget-trend-reports.service.spec.ts,
                    budget-period.service.spec.ts, budget-alert.service.spec.ts
                    and budgets.service.spec.ts; sector-weighting.service.spec.ts
                    "figures read once from their exact sums" (a sector of two
                    1.00249 holdings reads 2.00, an Other of 0.00498 is 0.5%);
                    look-through-allocation.test.ts and
                    GeographicAllocationReport.test.tsx (the server's Other
                    share); net-worth.service.spec.ts and
                    dashboard-hero-figures.test.ts (0.004 over 0.006 is
                    66.67%, not 0%); portfolio-calculation.service.spec.ts
                    (an account worth two 1.00249 holdings reads 2.00, its
                    value with 0.0025 of cash 1.00 not 1.01) and
                    portfolio.service.spec.ts (accountCurrencyTotals over two
                    accounts; a live intraday bar of two 1.00249 holdings
                    reads 2.00 and its bands add up to it);
                    portfolio-headline.test.ts, GroupedHoldingsList.test.tsx
                    and PortfolioSummaryCard.test.tsx read the server's sums;
                    the issue #2925 cases: budget-bucket-figures.util.spec.ts
                    (two lines netting 1.00004 spend 2.0001 in a bucket and
                    unassigned, two netting -0.00249 spend 0.00 at two
                    places), budget-bucket-reports.service.spec.ts and
                    budget-period.service.spec.ts (the live card and the
                    frozen bucket row both 2.0001);
                    portfolio-period-result.service.spec.ts "figures read at
                    a report's places" (two holdings of 505.00248 end at
                    1010.00 and earn 10.00, where the four-place series reads
                    1010.01 and 10.01) and monthly-comparison.service.spec.ts
                    (reportPlaces passed); fx-conversion.spec.ts (a sum of
                    products on the 3,830,418.545 midpoint reads .55, a
                    quotient just under 7,593,556.115 reads .11 where its
                    double read .12, a sum of quotients on 8,750,831.625
                    reads .63, a computed double keeps its nudge;
                    unroundedFigure drops 2025.0000000000002's noise and
                    two 1.00004 figures total 2.0001), fx-conversion.guard.spec.ts
                    with planted cases, report-currency.service.spec.ts (an
                    own-rate and an inverse divide read .11, through
                    convertDatedRows too), portfolio-calculation.service.spec.ts
                    (an inverse observation divides; unroundedMarketValue
                    2.00498 beside 2.005; a holding's value and an unpriced
                    cost read their exact conversion), portfolio-flow.util.spec.ts
                    and daily-movement.service.spec.ts (an inverse-rate flow
                    divides; the remainder closes on the listed rows),
                    ai-usage.service.spec.ts, disposal-in-reporting.spec.ts,
                    security-detail.service.spec.ts, transfer-counterpart.spec.ts (a
                    part of a transfer leg held as 50 x 90 / 100),
                    frontend/src/lib/fx-conversion.test.ts (the same
                    midpoints through sumConverted, pageSum and
                    conversionWithRateMap, at twenty places),
                    aggregate-holdings.test.ts (two accounts of 1.00249 roll
                    up to 2.00498, not 2.005), InvestmentDetailView.test.tsx
                    (two gains of 1.00249 read $2.00) and
                    PortfolioSummaryCard.test.tsx (the approximate total
                    folds exactly).
Status              enforced
```

### INV-REPORT-006 -- a split line reads as the whole row it stands for

```text
Statement           A split line counts as the whole row it stands for: a
                    transfer line is a transfer leg on its parent's account at
                    the line's signed amount, and a transfers-only read counts
                    it beside the whole transfer rows, once. A tag filter
                    selects a line when its parent or the line carries a
                    selected tag and counts it once, however many tags match.
                    The parent is never counted beside its lines.
Source of truth     transaction_splits.transfer_account_id for what a line is;
                    the line's own signed amount.
Enforcement         The Cash Flow Sankey (wholeTransferLegsQuery /
                    splitTransferLegsQuery), Income vs Expenses' tagged flows,
                    the budget transfer builders (budget-spending.util.ts),
                    the custom report (netLinesOf), the Monthly Category
                    Breakdown's transfer rows (getTransferRows) and
                    getTransfersByAccount read both shapes, each with a
                    split-line branch; the breakdown's two branches share the
                    Sankey's investment scope (INVESTMENT_EXCLUSION_NO_SPLITS
                    beside INVESTMENT_EXCLUSION, issue #2925). The analytics
                    and register Transfers filter (createFilteredAnalyticsQuery,
                    findAll, computeSplitAwareSum, buildFilteredIdsSubquery)
                    matches transfer_account_id at line grain, and so do the
                    is:transfer search term (transaction-search.util.ts) and
                    the select-all bulk selection's Transfers arm
                    (applyCategoryFilters in transaction-bulk-update.service.ts).
                    A bulk recategorization through the Transfers filter or an
                    is:transfer search rewrites none of a split's category
                    lines (resolveCategoryRestriction, searchSelectsTransfersOnly;
                    the client sends the active search as searchFilter in both
                    selection modes); through the uncategorized pseudo-id it
                    rewrites only the uncategorized lines the register listed,
                    beside any real category's (resolveLineRestriction,
                    issue #2925). Under a category, transfer, tag or
                    income/expense filter, or any search, the register draws
                    a split by its matching lines, and the amount range
                    compares each line's own amount in the listing, its
                    balance subquery and sum (which applies the search to the
                    lines it adds), the filtered totals
                    (createFilteredAnalyticsQuery), the export rows and the
                    select-all (registerRangeReadsLines,
                    registerSearchNarrows; a search other than is:transfer
                    since issue #2925). The comparison is written once, in
                    applyAmountRange and its raw form amountRangeSql
                    (amount-range.util.ts): signed with no amountDirection,
                    and with one the bounds are sizes and in / out also hold
                    the sign, with or without a bound. The filtered totals
                    also take the register's status, entry-currency,
                    attachment and tag-key filters, through its own
                    applyRegisterRowNarrowing, and add no investment posting
                    under one (registerRowNarrows). A recategorization under a
                    category or tag filter or a search rewrites only the
                    in-range lines the register showed, and with no range a
                    tag filter or a search still only the lines it drew
                    (resolveLineRestriction, linesMatchingSearch; the client
                    sends the range and the
                    tag filter as amountFilterFrom / amountFilterTo /
                    amountFilterDirection /
                    tagFilterIds in both modes; an income/expense view
                    rewrites the postings it listed). A bulk tag change
                    through any such view writes the same category lines,
                    not their parent, unless the parent carries the filtered
                    tag itself (readShownSplitLineTags, issue #3031). The tag-key breakdown
                    (getTransactionBreakdownByTagKey) reads a posting's tags
                    -- its row's, and a split line's own beside its
                    parent's -- and joins one tag per distinct value, so a
                    posting counts once under each value either level gives
                    (issue #2925). externalFlowSubtotalsSql reads a split at
                    line grain and drops a transfer line into the boundary as
                    it drops a whole transfer row. The tag filters of the
                    analytics and the register sum (tagFilterExistsSql) and the
                    tag-key filter (buildTagKeyFilterClause) are EXISTS tests.
                    Budget Health's income fallback reads at line grain
                    without transfer and embedded investment lines.
Concurrency scope   -- (read path)
Retry semantics     -- (read path)
Crash semantics     -- (read path)
Failure response    -- a report answers; it does not refuse.
Required tests      report-transfer-fx-surfaces.integration.spec.ts: the
                    breakdown, getTransfersByAccount, the Transfers filter in
                    the analytics and the register (pages 1 and 2) read the
                    split line; both accounts in scope net to zero.
                    tag-filter-sum-once.integration.spec.ts: a line matching
                    several tags counts once; the tag-key breakdown counts a
                    row once under a value two of its tags give and under
                    each of two distinct values, reads a line-only tag, gives
                    every line its parent's tag, counts a line once under a
                    value its parent and itself both give (two spellings on
                    the line) and under its own value beside its parent's.
                    register-split-transfer-line.integration.spec.ts: a split
                    of Groceries -60 and a -40 transfer line, selection and
                    mutation apart (the Transfers filter and is:transfer list
                    and select it by the line; a recategorization through
                    either leaves the Groceries line), the amount range on the
                    shown line under a category and the Transfers filter, the
                    tagged line alone under a tag filter in both modes, the
                    export's lines.
                    register-uncategorized-split-line.integration.spec.ts: a
                    mixed split (Groceries -60, uncategorized -25 and -5,
                    Household -10) recategorized through the uncategorized
                    pseudo-id rewrites only its uncategorized lines, with and
                    without a range, hand-picked and select-all.
                    register-search-split-line-range.integration.spec.ts: a
                    split whose parent (-100) and matched line (-60) fall on
                    opposite sides of the range under a search: the listing,
                    its balance, the totals, the export, the select-all and a
                    recategorization in both modes read the line; the same
                    surfaces agree under each amount direction, and the
                    summary and monthly totals under a status filter equal
                    the listed rows.
                    monthly-breakdown-transfer-investment-scope.integration.spec.ts:
                    a brokerage sleeve's whole leg and an investment
                    transaction's cash leg leave the breakdown's transfer rows
                    beside an ordinary transfer, as a sleeve's line does.
                    external-flow-split-transfer.integration.spec.ts:
                    a whole and a split transfer read alike out and in, a line
                    into the boundary is internal, a mixed split counts its
                    category line once and no parent.
                    budget-health-split-transfer.integration.spec.ts: transfer
                    and investment lines are not income. e2e/tests/split-line-equivalence.spec.ts: the four
                    figures on screen.
Status              enforced
```

### INV-REPORT-007 -- a liability-type account in credit is held, not owed

```text
Statement           A Credit Card, Loan, Mortgage or Line of Credit account is
                    owed while its balance is negative. At a positive balance
                    (an overpaid access bond, a card refunded past zero) it
                    holds the credit, and every split of net worth into assets
                    and liabilities counts it with the assets. Counting it as
                    owed raised liabilities by the credit and read net worth
                    twice the credit low for every month it stood in credit
                    (issue #2955). A zero, or an unknown balance, stays on its
                    type's side. A per-type breakdown carries each type's
                    signed balance, so it sums to net worth whichever side the
                    balance lands on.
Source of truth     The account's balance at the date the split is for:
                    monthly_account_balances.balance for the series, the
                    account's current balance on the Accounts page, the as-of
                    balance on the Account Balances report.
Enforcement         Server: NetWorthService.getMonthlyNetWorth
                    (backend/src/net-worth/net-worth.service.ts) decides the
                    side from the stored balance's sign; getLatestNetWorth, the
                    account summary, the dashboard widgets, the monthly
                    comparison and the assistant's and MCP's figures all read
                    that series. Client: isOwedBalance
                    (frontend/src/types/account.ts) for the Accounts page
                    summary and the Account Balances report's totals, rows,
                    headings, Assets / Liabilities grouping and scope filter.
Concurrency scope   -- (read path)
Retry semantics     -- (read path)
Crash semantics     -- (read path)
Failure response    -- a report answers; it does not refuse.
Required tests      Unit: net-worth.service.spec.ts "counts a liability-type
                    account in credit as held, not owed" (a loan at -100,000,
                    +50,000 and -10,000 beside a chequing account across three
                    months holds net worth at 400,000) and "marks the assets
                    side incomplete for an unconverted credit on a liability";
                    frontend/src/types/account.test.ts; the "in credit" cases
                    in app/accounts/page.test.tsx, AccountBalancesReport.test.tsx
                    and account-balances/grouping.test.ts.
Status              enforced
```

### INV-REPORT-008 -- a pivot table counts a posting once in every total

```text
Statement           A custom report's pivot table adds each posting line once
                    to each row total, each column total and the grand total
                    it belongs to, never once per header it sits under. On a
                    tag or tag-key axis a line carrying two matching tags sits
                    under both headers, so the headers can sum past the total;
                    the table says so. A split line contributes its own amount
                    under its own tags (a 100 expense split 60/40 across two
                    projects is 60 and 40). Every figure is settled by the net
                    cells a one-axis report uses (INV-REPORT-004), and a
                    figure a missing rate or the row limit left partial is
                    withheld with its known part (docs/specs/custom-report-pivot.md).
                    An Income and expenses axis reads an expense as a cost and
                    closes on Net income, the same grand total by another name;
                    a total narrowed to one side has no net, and its sections
                    add up to the Total in the ledger's sign. A realized
                    sale the report was asked to add counts once the same
                    way, as a gain or a loss and in the Overall result.
                    The Tagged total a tag key is reconciled by counts a line
                    once too, however many values of the key it carries.
Source of truth     The report's posting lines (netLinesOf); for the Tagged
                    total, the ledger's movements (INV-BALANCE-001).
Enforcement         buildPivot (backend/src/reports/report-pivot.ts) keeps one
                    net-cell set per figure kind (cells, row totals, column
                    totals, grand total) and adds a line to each total once.
                    RECONCILE_SQL (backend/src/reports/report-pivot-reconcile.ts)
                    reads one row per line and tests it for any value.
Concurrency scope   -- (read path)
Retry semantics     -- (read path)
Crash semantics     -- (read path)
Failure response    -- a report answers; past 2000 rows or 200 columns it
                    refuses with the count, never cuts.
Required tests      Unit: report-pivot.spec.ts "shows a posting under every
                    matching tag but counts it once in every total", "puts
                    each split line under its own project", "lays out the
                    issue's example"; report-pivot-income-expense.spec.ts;
                    report-pivot-realized.spec.ts.
                    Integration: report-pivot-reconcile.integration.spec.ts
                    "counts a split's tagged lines, each once, and leaves the
                    untagged one".
Status              enforced
```

### INV-SANKEY-003 -- investment linkage and VOID are out of every branch

```text
Statement           No Sankey query reads a VOID row or an investment-generated
                    cash leg (a BUY's, SELL's or DIVIDEND's), on the categorized
                    branch or either transfer branch (INV-REPORT-001).
Source of truth     transactions.status; investment_transactions linkage.
Enforcement         investmentExclusionSql and the VOID predicate in each of the
                    three query builders; backend/src/built-in-reports/
                    sankey-branches.guard.spec.ts scans each builder for both,
                    the split-aware form where a builder joins split rows, with
                    planted negative controls. Stricter than
                    investment-filter.guard.spec.ts, which exempts a
                    transfer-only query.
Concurrency scope   -- (read path)
Retry semantics     -- (read path)
Crash semantics     -- (read path)
Failure response    -- a report answers; it does not refuse.
Required tests      The guard above; the VOID row in
                    cash-flow-sankey.integration.spec.ts. The behavioural proof
                    of the shared predicate is INV-REPORT-001's integration suite.
Status              enforced
```

### INV-SANKEY-004 -- a Sankey total is complete or null

```text
Statement           A node, a link or a total carries a value only when every
                    component converted; otherwise it is null and the converted
                    part is its known* sibling. The residual is null while any
                    total is. A rate is the row's own where it reaches the
                    reporting currency (INV-FX-002), otherwise the market rate on
                    the row's own date within FX_MAX_RATE_AGE_DAYS (INV-FX-001);
                    never 1, never the unconverted amount.
Source of truth     exchange_rates; transactions.exchange_rate with
                    original_currency_code for the row's own rate.
Enforcement         One FxAggregate per node and per link in
                    assembleCashFlowSankey; the service converts through
                    convertAtDate over a buildRateIndex loaded for the window.
                    missingCurrencies and excludedCount name the gap, and the
                    report's banner names each pair and the count.
Concurrency scope   -- (read path)
Retry semantics     -- (read path)
Crash semantics     -- (read path)
Failure response    null figures beside known parts; a banner naming the pair.
Required tests      cash-flow-sankey.service.spec.ts (the example without the USD
                    rate, a stale rate, a rate struck after the row's date, the
                    row's own rate); cash-flow-sankey.integration.spec.ts (the
                    example without the rate); CashFlowSankeyReport.test.tsx (the
                    partial cards and the banner).
Status              enforced for completeness; the disclosure INV-FX-002 asks
                    for is owed: the response and the report do not say
                    whether a row was converted at its own rate or at the
                    market's, because the design's response shape has no
                    field for it. A follow-up adds per-basis counts (the
                    transactionRateCount / marketRateCount shape the
                    investment transaction summary already returns).
```

### INV-SANKEY-005 -- the "Other" merge is drawing only

```text
Statement           Merging a column's smallest categories into "Other" is a
                    rendering decision and reaches no figure: the summary cards,
                    the table twin and both exports read the server's unmerged
                    response (INV-REPORT-002).
Source of truth     The CashFlowSankeyResponse.
Enforcement         toRechartsSankey (frontend/src/components/reports/
                    sankey-layout.ts) merges over a copy and returns new arrays;
                    frontend/src/test/ui-conventions.test.ts holds that the
                    report component imports no aggregation helper and calls no
                    .reduce, and that the layout never assigns into the response.
Concurrency scope   -- (render path)
Retry semantics     -- (render path)
Crash semantics     -- (render path)
Failure response    -- a chart draws; it does not refuse.
Required tests      sankey-layout.test.ts (fourteen categories draw as ten plus
                    Other over a frozen response); CashFlowSankeyReport.test.tsx
                    (the table lists every category while the drawing merges).
Status              enforced
```

### INV-LOAN-001 -- a recurring overpayment's cadence is a calendar

```text
Statement           A recurring overpayment declared MONTHLY contributes exactly
                    12 occurrences per calendar year (QUARTERLY 4, ANNUALLY 1)
                    whatever the loan's own payment frequency is, and WEEKLY /
                    BIWEEKLY contribute one every 7 / 14 days. The borrower's
                    nominal annual cash may not change because the loan happens
                    to be paid biweekly.
Source of truth     The overpayment's frequency plus its window, on the plan.
Enforcement         recurringOccurrencesDue (frontend/src/lib/loan-schedule.ts)
                    is the single place a cadence becomes schedule rows: dated
                    occurrences, each applied at the first loan payment on or
                    after its due date. The interval it replaced,
                    round(periodsPerYear / overpaymentsPerYear), rounded 26/12 to
                    2 and paid a monthly extra 13 times a year on a biweekly
                    loan -- 8.3% more cash than the plan describes, with the
                    interest saving overstated to match.
Concurrency scope   --
Retry semantics     --
Crash semantics     -- (projection only; nothing is persisted)
Failure response    --
                    The cadence steps the recurrence engine, the same calendar
                    the loan's payment rows step. Deriving each occurrence from
                    the anchor by index instead kept a 31st anchor on month-end
                    (31 Jan, 28 Feb, 31 Mar, 30 Apr) while the rows accumulated
                    the engine's clamp (31 Jan, 28 Feb, 28 Mar, 28 Apr), so on a
                    monthly loan first paid on the 31st the occurrence due 31
                    March arrived after the 28 March row, waited for 28 April,
                    and the year paid ELEVEN -- this invariant broken by two
                    calendars disagreeing rather than by arithmetic. (Earlier
                    still, `advanceDate` OVERFLOWED -- 31 January to 3 March --
                    which lost February outright.) The price is that an
                    accumulating clamp is lossy: an anchor on the 31st settles
                    onto the 28th after its first February instead of returning
                    to month-end. On a loan whose own payments have settled there
                    that is not a cost, and for any anchor on the 28th or earlier
                    the two are identical. Twelve to a calendar year from every
                    anchor day is the invariant and holds either way; the
                    alignment does not.
                    A plan names its mode in three places
                    (targetMonthlyPaymentMode, recurringExtra.mode, and each
                    lump sum's), so consumers read effectiveOverpaymentMode(plan)
                    rather than one carrier: reading recurringExtraMode alone
                    left a saved BUDGET scenario with no mode and fell back to
                    the installmentReduction heuristic, which is null exactly
                    when a schedule truncated -- the case the explicit mode
                    exists for. Precedence follows the engine: a budget ignores
                    the other two, and otherwise any LOWER_INSTALLMENT carrier
                    makes the plan one, because the engine re-levels when any
                    does and adding the overpayment on top of a re-levelled
                    installment counts the same money twice.
                    ONE_OFF is excluded from RecurringExtra.frequency by TYPE
                    (RecurringOverpaymentFrequency), not by convention: it is a
                    single dated payment and belongs in lumpSums, and accepted as
                    a cadence it collapsed into the legacy per-payment branch.
Required tests      Present: the recurringOccurrencesDue block and the
                    "recurring overpayment cadence in a schedule" block in
                    frontend/src/lib/loan-schedule.test.ts assert the per-year
                    counts across weekly, biweekly and monthly loans and across
                    every anchor day a month can start on, the cumulative "every
                    occurrence paid exactly once" invariant, the month-end clamp,
                    the backwards-rowDate refusal, and the window rules. The
                    goal-seek replay cases in loan-overpayment-solver.test.ts
                    assert a solved amount still reaches its target when replayed
                    through the same cadence.
Status              enforced
```

`perPaymentExtraAmount` survives as a display average for the "resulting monthly
payment" card. It is not what the engine applies, and a balance must never be
computed from it.

### INV-LOAN-002 -- a truncated schedule yields no lifetime total

```text
Statement           A projection that stopped at its horizon rather than paying
                    off has accumulated the horizon's interest, not the loan's.
                    No lifetime figure, and no saving derived from one, may be
                    presented from it.
Source of truth     LoanScheduleResult.paidOff.
Enforcement         The horizon itself is derived from the frequency
                    (maxPaymentsForHorizon: DEFAULT_MAX_PROJECTION_YEARS of this
                    frequency's payments), so an ordinary 25- or 30-year weekly
                    or biweekly mortgage completes -- a flat 600-payment default
                    cut those short, omitting 44% of a 30-year weekly
                    mortgage's lifetime interest and reporting no payoff date. Where truncation is still possible,
                    consumers gate on paidOff. compareSchedules returns null for
                    ALL FOUR of interestSaved, paymentsSaved, monthsSaved and
                    installmentReduction (a horizon's row count, a missing payoff
                    date read as 0 months, and an installment taken from a
                    mid-schedule row are the same defect as the interest);
                    PastImpactResult.interestAlreadySaved and monthsAlreadySaved
                    are null; deriveLoanFigures withholds the payoff date and
                    remaining interest; ScenarioComparisonChart draws only
                    outcomes passing hasKnownInterestSaved and the panel names
                    what it left out; the goal-seek solver returns
                    baseline-incomplete rather than a saving against a subtotal
                    (meetsInterestTarget requires paidOff); and both loan reports
                    (DebtPayoffTimelineReport, LoanAmortizationReport) withhold
                    the projected payoff date and relabel the interest figure
                    "Interest Over Projection" instead of "Est. Total Interest".
Concurrency scope   --
Retry semantics     --
Crash semantics     -- (projection only)
Failure response    null, plus an explicit unknown in the UI -- never 0.00.
Required tests      Present: "projection horizon" and "a truncated schedule is
                    not a lifetime total" in loan-schedule.test.ts (the four
                    ordinary long terms, and every saving null when either side
                    truncates); "a target cannot be met by a truncated schedule"
                    in loan-overpayment-solver.test.ts; the two unknown-saving
                    cases in loan-past-impact.test.ts; the Unknown-card and
                    em-dash cases in ComparisonSummaryCards.test.tsx,
                    PastImpactSection.test.tsx and loan-scenario-labels.test.ts;
                    the two chart-exclusion messages in
                    SavedScenariosPanel.test.tsx.
Missing             A source scan asserting no NEW consumer presents a lifetime
                    figure without the gate. The list above is prose, which the
                    repository's own ranking puts last -- the reports were found
                    ungated by review, not by a test.
Status              enforced
```

### INV-LOAN-003 -- one compounding convention, named

```text
Statement           The mortgage creation preview, the persisted paymentAmount,
                    the scheduled principal/interest split, the frontend
                    projection and the displayed effective annual rate all use
                    one explicitly chosen compounding convention.
Source of truth     docs/financial-semantics.md section 9;
                    accounts.mortgage_type for which convention a mortgage uses.
Enforcement         The convention is the nominal annual rate divided by the
                    payments per year (calculateStandardPeriodicRate), with the
                    CANADIAN_FIXED mortgage type's semi-annual compounding as the
                    one legal exception (calculateCanadianPeriodicRate). Which
                    of the two a mortgage uses is a trait of its type, decided
                    once per layer by the type helper: MORTGAGE_TYPE_TRAITS and
                    compoundingFor in backend/src/accounts/mortgage-type.util.ts
                    and frontend/src/lib/mortgage-type.ts, Records over the type
                    so a type without a row is a compile error, read through
                    mortgageTypeOf from accounts.mortgage_type, NOT NULL
                    DEFAULT 'ANNUITY'. getPeriodicRate and
                    calculateEffectiveAnnualRate on the backend, and
                    getPeriodicRate and effectiveAnnualRate in
                    frontend/src/lib/loan-frequency.ts, take only the type.
                    The EAR takes periodsPerYear and compounds at the payment
                    frequency, so the displayed EAR describes the rate the
                    schedule charges rather than a monthly one nothing used.
                    The two contract specs hold the type list and the traits:
                    backend/src/accounts/mortgage-type.contract.spec.ts
                    reconciles MORTGAGE_TYPES with the accounts_mortgage_type_check
                    CHECK in database/schema.sql both ways and asserts the parity
                    fixture backend/src/accounts/mortgage-type-cases.json, which
                    frontend/src/lib/mortgage-type.contract.test.ts asserts
                    against the frontend traits, so the layers cannot drift.
                    A cadence read back out of accounts.payment_frequency is a
                    STRING -- the column is a bare VARCHAR(20) written in both
                    spellings -- so it goes through
                    periodsPerYearForStoredFrequency, which answers null rather
                    than guessing, or through toMortgagePaymentFrequency where a
                    mortgage-domain value is genuinely needed. Six call sites
                    cast it to MortgagePaymentFrequency and asked
                    getMortgagePeriodsPerYear instead, whose default of 12 turned
                    SEMIMONTHLY into a monthly rate: the per-posting P/I split,
                    the rate-change recalculation and its scheduled-transaction
                    sync, the inference warning and the account service's own
                    split all booked twice the correct interest on a semi-monthly
                    mortgage, three times on a quarterly one.
                    mortgage-frequency-cast.guard.spec.ts scans src/ for a
                    revived cast, because fixing five of six is what happened
                    the first time.
                    The frequency a periodic rate is divided by must itself be
                    real: SetupLoanPaymentsDto accepts SEMIMONTHLY and the
                    service casts it into calculatePaymentSplit, where
                    getPeriodsPerYear had no such case and fell through to its
                    default of 12 -- a semi-monthly loan's interest split was
                    computed at twice the correct rate. The case exists now, and
                    loan-payment-frequency.guard.spec.ts reads the DTO's @IsIn
                    list out of the source and fails on any accepted value
                    without its own period count or that does not move
                    calculateEndDate, because a cast cannot be type-checked. The
                    frontend has the same hazard and the same scan: the setup
                    dialog stores SEMIMONTHLY, ScheduleFrequency spelled only
                    SEMI_MONTHLY, and every projection surface read 12 periods a
                    year instead of 24. Both spellings are accepted on both
                    layers now. The frequency tables are Records over their
                    unions, so a future widening is a compile error rather than a
                    silent monthly fallback, and toMortgagePaymentFrequency
                    refuses a cadence the mortgage helpers cannot express
                    (QUARTERLY, YEARLY) instead of casting it into their monthly
                    default. PAYMENT_FREQUENCIES is one list per layer with the
                    type derived from it, because AccountForm's optionalEnum maps
                    an unlisted value to undefined -- a form list missing a stored
                    frequency erases it on the first edit. The tables live in
                    payment-frequency.util.ts rather than in the two amortization
                    utils, which had to import each other to share them: under a
                    mortgage-first load order the merged table initialised with
                    only the loan keys, so an accelerated-biweekly mortgage's
                    scheduled transaction was created monthly. The guard requires
                    the modules in the hostile order in a fresh registry, because
                    a completeness assertion cannot see a load-order defect.
Concurrency scope   --
Failure response    --
Required tests      Present: the "periodic-rate convention" block in
                    backend/src/accounts/mortgage-amortization.util.spec.ts and
                    "is the nominal convention, not monthly compounding
                    converted" in frontend/src/lib/loan-schedule.test.ts. Both
                    spell out the REJECTED contract and assert the implementation
                    differs from it -- backend/frontend parity mirrors one
                    formula, so it can only detect drift, never validate the
                    choice. Plus the two frequency scans --
                    loan-payment-frequency.guard.spec.ts reads the DTO's @IsIn
                    list and checks both getPeriodsPerYear and calculateEndDate,
                    loan-frequency.guard.test.ts reads the setup dialog's options
                    and checks the frontend engine -- and the effectiveAnnualRate
                    block in loan-schedule.test.ts. Plus the two mortgage-type
                    contract specs (mortgage-type.contract.spec.ts,
                    mortgage-type.contract.test.ts).
Status              enforced
```

### INV-LOAN-004 -- the final payment is the residual payoff

```text
Statement           Lifetime interest reflects cash actually paid. The payment
                    that clears the balance is the remaining balance plus that
                    period's interest, not another full installment. This holds
                    for every amortization method (INV-LOAN-007): the annuity's
                    residual payoff; the LINEAR final installment, which takes
                    the whole debt as principal when what is left over the
                    constant principal is within roundMoney(N x 0.005), so no
                    payment of a few cents follows it; and the INTEREST_ONLY
                    bullet, debt + roundMoney(debt x rate) at payment N.
Source of truth     The period-by-period amortization of the same schedule.
Enforcement         calculateResidualPayoff
                    (backend/src/accounts/mortgage-amortization.util.ts) computes
                    the balance after n-1 installments and closes it out, and
                    calculateMortgageAmortization derives totalInterest and
                    residualPayoffAmount from it (deliberately NOT named
                    finalPaymentAmount, which LoanScheduleResult already uses for
                    the ending regular installment). paymentAmount * totalPayments -
                    principal overstated a 25-year accelerated-biweekly
                    mortgage's lifetime interest by 569, because Math.ceil had
                    rounded a fractional payoff count up. The frontend schedule
                    already capped its final principal at the balance, so the two
                    surfaces disagreed.
                    `totalPayments` is a ceiling, not a promise: an installment
                    that clears the balance sooner makes the caller's count too
                    high, so calculateResidualPayoff derives the effective count
                    (paymentsToClear) and returns it, and the result's
                    totalPayments and endDate come from that one number. An
                    installment that never covers the interest yields -1 for all
                    three rather than a precise, enormous total.
                    paymentsToClear itself lives once, in
                    amortization-count.util.ts: the same formula had three copies
                    and two of them ran on identical inputs in a single call.
                    For LINEAR and INTEREST_ONLY, calculateMortgageAmortization
                    branches on amortizationMethodFor before
                    calculateResidualPayoff and answers residualPayoffAmount
                    and totalInterest from the method's closed forms
                    (docs/specs/mortgage-types.md section 5.1); the final
                    installment of a dated schedule is methodPrincipal's
                    (linearResidueBound for LINEAR, the whole debt when one
                    payment remains for INTEREST_ONLY), one function per layer
                    in backend/src/accounts/mortgage-installment.util.ts and
                    frontend/src/lib/mortgage-installment.ts.
Concurrency scope   --
Failure response    -1 for all three figures when the schedule is unknowable: a
                    non-finite count, or an installment that never amortizes.
Required tests      Present: "final payment and lifetime interest" in
                    mortgage-amortization.util.spec.ts, whose expectations come
                    from an independent period-by-period simulation in the spec
                    rather than from the implementation, including both
                    directions of the count (an installment clearing early, and
                    a rounding remainder absorbed by the last payment) and the
                    non-amortizing case at a finite count. For the other
                    methods, the spec's section 7 fixtures, computed
                    independently of the implementation:
                    mortgage-amortization.util.spec.ts (table 7.5's residual
                    and lifetime interest), mortgage-installment.util.spec.ts
                    (the leftover within and above the bound, the bullet),
                    scheduled-transaction-loan.mortgage-methods.spec.ts (the
                    final 7.1 installment absorbs the leftover and nothing is
                    posted on 2050-07-01; the bullet written into the principal
                    line before payment N) and, on the frontend,
                    loan-schedule-methods.test.ts (318 payments ending
                    2050-06-01; the bullet on payment N).
                    One minor unit is owed, less is a residue (isDebtRetired,
                    price-installment.ts, shared by the posting, the planner
                    and the projection; isDebtOutstanding on the frontend): a
                    debt of exactly 0.01 posts 0.01 and retires the loan
                    (audit A26-L23; scheduled-loan-one-cent.integration.spec.ts,
                    price-installment.spec.ts, plan-loan-settlement.spec.ts,
                    loan-schedule.test.ts 1,000 / 999.99 -> two rows). Generated LINEAR
                    SHORTEN_TERM schedules and bullets in
                    loan-math.property.spec.ts.
Status              enforced
```

### INV-LOAN-005 -- the first payment date is payment number 1

```text
Statement           accounts.payment_start_date is the date of the first payment,
                    so a schedule of N payments advances N-1 intervals to reach
                    its last one.
Source of truth     accounts.payment_start_date.
Enforcement         calculateEndDate (loan-amortization.util.ts) and
                    calculateMortgageEndDate (mortgage-amortization.util.ts)
                    advance totalPayments - 1, with the zero-, negative- and
                    infinite-payment sentinels kept explicit. Advancing N dated
                    every displayed payoff -- and the linked scheduled
                    transaction's endDate, derived from the same value -- one
                    full payment period late.
                    The stepping itself is calculateNextDueDate, the recurrence
                    engine that posts those payments, through advancePaymentDates:
                    this date bounds the scheduled transaction, so it must be a
                    date the scheduler reaches. A hand-rolled semi-monthly step
                    (1st, 15th) against the engine's (15th, last day of month)
                    dated payment 24 of 24 before the final installment, and the
                    schedule posted 23.
                    A Date carrying a calendar date is UTC-midnight throughout
                    these helpers -- the convention ensureYMD and formatDateYMD
                    already share. Reading local components in between put every
                    payoff date a day early outside UTC, and CI's TZ=UTC cannot
                    see it (nor can a Jest worker: setting process.env.TZ does
                    not move Date there).
Concurrency scope   --
Failure response    The start date itself for a zero- or one-payment schedule.
Data already written
                    Migration 166 steps the affected scheduled_transactions.endDate
                    back one interval, scoped to the schedule a LOAN or MORTGAGE
                    account NAMES as its payment schedule
                    (accounts.scheduled_transaction_id, written by exactly the
                    two paths that write this end_date), still active, its bound
                    still in the future, and a whole number of the schedule's own
                    intervals from its start date. Matching "a transfer split
                    points at a debt account" instead would have caught a user's
                    own extra-principal transfer: "monthly, for ten years" is a
                    whole number of intervals too, and this body is not
                    re-runnable. It is a one-shot (registered in
                    NON_RERUNNABLE_DATA_MIGRATIONS), run once per database by
                    schema_migrations.
                    Two populations are deliberately NOT healed, because the old
                    value is not invertible in SQL rather than because it is
                    right: a month cadence anchored on the 29th to 31st (the old
                    stepper overflowed -- 31 January to 3 March -- and carried
                    the new day forward), and SEMIMONTHLY (the old mortgage
                    stepper used the 1st and the 15th where the engine uses the
                    15th and the last day of the month, so the stored bound sits
                    on a different calendar). Re-running payment setup on those
                    accounts rewrites the bound correctly.
Required tests      Present: the calculateEndDate and calculateMortgageEndDate
                    blocks in both specs assert exact calendar dates (12 monthly
                    payments from 2026-01-01 end on 2026-12-01), including the
                    one-payment and zero-payment cases;
                    payment-frequency.timezone.spec.ts walks the offsets in child
                    processes and scans the three helpers for a local accessor.
Status              enforced
```
### INV-LOAN-006 -- a scheduled loan installment prices the ledger debt, the rate, and the remaining count through its own due date

```text
Statement           The interest of a scheduled loan installment is
                    roundMoney(debt x periodic rate), where BOTH inputs are
                    measured at that installment's due date: debt is the opening
                    balance plus every non-void, top-level transaction dated on
                    or before it, and the rate is the latest loan_rate_changes
                    row effective on or before it (else the account's scalar).
                    Never a value advanced from the previously stored
                    (4dp-rounded) split; never accounts.current_balance, a
                    through-today read model that excludes future-dated rows;
                    and never accounts.interest_rate alone, which a recorded
                    rate change deliberately does not write. The next
                    scheduled bill, the amounts an occurrence actually posts,
                    the amortization report's first projected row, and a
                    settle_loan_installment rule's priced installment for the
                    matched occurrence (INV-LOAN-008) all price that one
                    balance (issue #1253).
                    The principal of a mortgage whose method is not ANNUITY
                    (INV-LOAN-007) is dated the same way: a LOWER_INSTALLMENT
                    LINEAR principal is roundMoney(debt / remaining), and an
                    INTEREST_ONLY installment is the bullet when remaining is 1,
                    where remaining is N - k + 1 and k is the count of calendar
                    due dates on or before the installment's date, stepped from
                    payment_start_date by calculateNextDueDate. Never a count of
                    postings: a skipped occurrence or an extra manual payment
                    does not move the term end, and a due date moved off the
                    calendar counts the calendar dates before it
                    (docs/specs/mortgage-types.md sections 2 and 6.2). The
                    ANNUITY and CANADIAN_FIXED payment beside this rate is
                    dated the same way: INV-LOAN-009.
                    An installment below that interest does not drop the rest:
                    a scheduled bill (every purpose but a rule's settlement)
                    books the whole accrued interest and a NEGATIVE principal
                    line of the shortfall, so the unpaid interest is added to
                    the debt the next installment is priced on (negative
                    amortization; allocateLoanPayment with
                    capitalizeUnpaidInterest, reported as unpaidInterest on the
                    allocation and on the loan occurrence projection). 400,000
                    at 6 % with a 1,500 installment books 2,000 interest and
                    -500 principal, debt 400,500, then 2,002.50 / -502.50, debt
                    401,002.50 (audit A26-M29). A settlement keeps the spec's
                    shortfall policy (refuse, or interest_first with the
                    interest capped at the amount paid).
Source of truth     The transactions ledger plus accounts.opening_balance
                    (INV-BALANCE-001's source) for the debt, and
                    loan_rate_changes for the rate, both bounded by the
                    installment's own date.
Enforcement         resolveInstallmentCore and the pure priceInstallment
                    (backend/src/loan-installments/price-installment.ts) are
                    the one pricing path, and
                    ScheduledTransactionLoanService.resolveInstallment delegates
                    to them: datedLoanDebt runs the canonical as-of
                    ledger sum, the periodic-rate rules (the mortgage type's
                    compounding, CANADIAN_FIXED's semi-annual included) are
                    unchanged, and allocateLoanPayment stays the shared
                    waterfall. recalculateLoanPaymentSplits
                    (template advancement after a posting) and
                    resolvePostingAllocation (called by the posting path inside
                    its transaction, under the parent lock, immediately before
                    the financial write) both resolve through it -- the stored
                    split is a template/read model, so a principal movement
                    committed between occurrences reaches the amounts actually
                    posted without any mutation path having to invalidate it.
                    planLoanSettlement (backend/src/loan-installments/plan-loan-settlement.ts)
                    is the fourth consumer, called by settle_loan_installment
                    with the matched slot's own date and the debt the fold of
                    INV-RULE-005 derives (docs/specs/scheduled-loan-installment-pricing.md
                    section 2); it shares priceInstallment with the three
                    above and answers the same way with a different caller's
                    missing-data rule.
                    The amortization report anchors its projection on
                    GET /scheduled-transactions/loan-anchor/:accountId (the same
                    due-date-bounded debt) through buildLoanProjectionInput's
                    anchor parameter, and
                    frontend/src/lib/loan-projection-anchor.guard.test.ts
                    enumerates every projection call site so a surface either
                    passes the anchor or is listed as deliberately
                    today-anchored -- an omitted optional argument is otherwise
                    indistinguishable from a decision.
                    An OVERDUE anchor is refused (its debt predates ledger
                    activity already on screen), and "overdue" is a question
                    about the USER's calendar day: the projection is passed
                    todayYmd from financialTodayYmd
                    (frontend/src/lib/financial-today.ts, reached through the
                    useFinancialToday hook), which resolves the stored timezone
                    preference and falls back to the browser zone -- term for
                    term the order RequestContextInterceptor uses to answer
                    todayYMD() for the request that priced the bill. A UTC
                    instant sliced into a day is a third calendar agreeing with
                    neither layer, and inside its window (two hours after local
                    midnight at UTC+2, fourteen at UTC+14, the mirror before
                    midnight west of Greenwich) the report accepted a stale
                    anchor or refused a live one.
                    frontend/src/lib/loan-projection-today.guard.test.ts fails a
                    projection call that does not state its day, one that
                    derives it other than from the user's timezone, and any
                    toISOString() day-slice in the module or its call sites.
                    The rate rule is one truth table
                    (backend/src/accounts/loan-rate-timeline-cases.json)
                    asserted by BOTH layers, since they cannot import each
                    other: effectiveAnnualRateOn here,
                    resolveEffectiveLoanTerms there.
                    The ledger's own inclusion predicate is
                    LEDGER_MOVEMENT_PREDICATE (common/ledger-balance.sql.ts),
                    shared by every balance reader so the bill's debt and the
                    report's balance cannot disagree about which rows count.
                    The remaining count is remainingScheduledPayments over
                    calendarPaymentNumber
                    (backend/src/accounts/mortgage-installment.util.ts),
                    which nonAnnuityInstallment calls with the installment's
                    own date; the frontend projection counts with the twins in
                    frontend/src/lib/mortgage-installment.ts. Neither takes a
                    count of postings as an input.
Failure response    A template shape the resolver cannot account for (an
                    escrow line, no identifiable interest line) declines: the
                    posting proceeds on the persisted amounts and the
                    recalculation writes nothing, as before. A loan with no
                    active scheduled payment has no anchor, and the report's
                    projection falls back to today's balance one period ahead.
Required tests      Present: scheduled-transaction-loan.service.spec.ts (prior
                    rounded splits deliberately a cent off the balance; the
                    dated query bounded by next_due_date; posting-boundary
                    resolution including idempotence and the decline cases);
                    scheduled-transactions.service.spec.ts (post() writes the
                    ledger-derived allocation, honours an override amount);
                    frontend loan-history.test.ts and
                    LoanAmortizationReport.test.tsx (anchored first projected
                    row equals the bill's interest; anchorless fallback; an
                    anchor overdue in the user's zone refused while UTC still
                    reads yesterday, and one due today kept while UTC already
                    reads tomorrow) and financial-today.test.ts (the day at
                    pinned instants in named zones, so a boundary case does not
                    depend on the runner's TZ).
                    The remaining count: mortgage-installment.util.spec.ts
                    ("the calendar"), scheduled-transaction-loan.mortgage-methods.spec.ts
                    (a due date moved off the calendar) and
                    scheduled-loan-dated-balance.integration.spec.ts (a
                    LOWER_INSTALLMENT mortgage on a real ledger, including the
                    moved due date); frontend loan-schedule-methods.test.ts
                    ("the calendar: k(d), remaining(d) and the next due date").
                    The below-interest installment:
                    scheduled-loan-below-interest.integration.spec.ts (R3
                    through the real post(), two postings and the projection)
                    and loan-payment-waterfall.util.spec.ts.
                    A source account in another currency than the loan is
                    refused by loan payment setup and both loan/mortgage
                    create paths before any write (loan-source-currency.util.ts,
                    errors.accounts.loanSourceCurrencyMismatch), and
                    ScheduledTransactionsService.create refuses a currencyCode
                    other than its account's (assertTransactionCurrencyMatchesAccount),
                    so no bill is written that could never post (audit A26-M30).
                    A LINE OF CREDIT is exempt from the paid-off deactivation:
                    it is revolving, so owing nothing this period does not
                    finish it.
                    A retired debt posts NO money -- LoanPostingDecision keeps
                    "nothing to price here" and "the price is zero" apart,
                    because collapsing both into null is how a paid-off loan
                    went on charging its whole stale installment. The debt
                    check runs after the template shape is resolved so a bill
                    carrying a line the payoff does not settle (escrow, tax,
                    insurance) still posts.
Concurrency scope   The scheduled transaction's pessimistic parent lock for the
                    template and the occurrence claim; and, for the debt
                    itself, lockAccountsForBalanceWrite on the source and loan
                    accounts, taken before the ledger read and held to commit
                    (CONC-001 -- the schedule row lock serializes no ledger
                    writer, so it cannot protect an aggregate over
                    transactions). Proven by
                    scheduled-loan-pricing-concurrency.integration.spec.ts
                    (two real connections) plus pricing-lock.guard.spec.ts,
                    which is what ties the protocol to the posting path the
                    integration harness cannot construct.
Scope               MANAGED templates: a principal transfer, one identifiable
                    interest line, optionally an extra-principal transfer. Any
                    other line and the resolver declines rather than rewriting
                    what it cannot account for, so such a bill keeps last
                    period's split. That is a deliberate fail-safe, not
                    coverage -- an escrow/tax/insurance template is outside
                    this invariant until the parent total's non-P/I lines have
                    a defined share.
Known gaps          The PAYMENT is not part of this invariant: a rate change
                    reaches the schedule's payment through
                    LoanRateChangesService.applyScheduledPaymentSync, which the
                    user is asked to approve, so a declined sync leaves the
                    bill at the old installment by the user's own decision.
                    Interest is unaffected -- it is debt x rate.
Status              enforced
```

### INV-LOAN-007 -- one amortization method per mortgage type

```text
Statement           A mortgage's amortization method (annuity, linear, interest
                    only) and its compounding convention are functions of its
                    mortgage type alone, and every surface that prices, projects
                    or infers -- the creation preview, the persisted payment, the
                    scheduled installment (template and posting), the rate-change
                    recalculation, the frontend projection and rate inference --
                    reads them through the type's traits, not from the two
                    booleans or a surface-local rule.
Source of truth     accounts.mortgage_type (with prepayment_mode for LINEAR);
                    the traits, truth tables and fixtures are
                    docs/specs/mortgage-types.md.
Enforcement         amortizationMethodFor over MORTGAGE_TYPE_TRAITS
                    (backend/src/accounts/mortgage-type.util.ts and
                    frontend/src/lib/mortgage-type.ts, a Record over the type so
                    a missing type is a compile error), through which every
                    surface reads the method, the compounding (INV-LOAN-003) and
                    the annualization rate inference uses. The method branch:
                    calculateMortgageAmortization (the preview),
                    ScheduledTransactionLoanService.resolveInstallment (the
                    template and the posting) and the rate-change paths
                    (LoanRateChangesService, the mortgage rate update) on the
                    backend, generateLoanSchedule on the frontend. The per-date
                    principal of the spec's table 4.3 is one function per
                    layer, methodPrincipal
                    (backend/src/accounts/mortgage-installment.util.ts and its
                    twin frontend/src/lib/mortgage-installment.ts), and a
                    non-annuity installment is priced through
                    nonAnnuityInstallment by resolveInstallment, the payment
                    setup and its preview, the mortgage rate update and the
                    rate-change sync; account creation takes its first
                    installment from the preview.
                    The shared truth table mortgage-type-cases.json holds each
                    type's traits and first installment equal on both layers
                    (mortgage-type.contract.spec.ts,
                    mortgage-type.contract.test.ts). In the database: the CHECK
                    on accounts.mortgage_type, reconciled with MORTGAGE_TYPES by
                    the same contract spec; the CHECKs keeping
                    accounts.payment_amount null for LINEAR and INTEREST_ONLY
                    (no stored constant payment can disagree with the method)
                    and accounts.prepayment_mode null off LINEAR; the column
                    is NOT NULL DEFAULT 'ANNUITY', so every mortgage names its
                    method. Type detection (detectMortgageType,
                    backend/src/accounts/mortgage-type-detection.util.ts) only
                    suggests: neither detection route writes a row, and the
                    user confirms the type in the account form.
Concurrency scope   --
Retry semantics     --
Crash semantics     -- (a pricing rule; the writes it feeds are INV-LOAN-006's)
Failure response    A LINEAR or INTEREST_ONLY mortgage without
                    amortization_months is refused on create, update and
                    preview, and its installment declines (the persisted
                    amounts post), per the spec's missing-data policy.
Required tests      Present: mortgage-type.util.spec.ts, the CHECK and parity
                    contract specs (mortgage-type.contract.spec.ts,
                    mortgage-type.contract.test.ts), and on the backend the
                    spec's section 7 fixtures row by row
                    (mortgage-installment.util.spec.ts,
                    mortgage-amortization.util.spec.ts,
                    scheduled-transaction-loan.mortgage-methods.spec.ts) with
                    the CHECKs and the dated debt on a real ledger
                    (mortgage-method-checks.integration.spec.ts,
                    scheduled-loan-dated-balance.integration.spec.ts), and on
                    the frontend the same fixtures from generateLoanSchedule
                    (loan-schedule-methods.test.ts) and the readers of table
                    5.6 with payment_amount null on the fixture account
                    (loan-history.mortgage-methods.test.ts and the component
                    tests), and the detector's truth table
                    (mortgage-type-detection-cases.json,
                    mortgage-type-detection.util.spec.ts) with its reason codes
                    held to the client's wording
                    (mortgage-type-detection.contract.test.ts). Each truth-table
                    row of docs/specs/mortgage-types.md names the spec that
                    asserts it. methodPrincipal's bounds over generated
                    terms: loan-math.property.spec.ts.
Status              enforced
```

### INV-LOAN-008 -- one settlement per occurrence, the claim commits with the split

```text
Statement           A scheduled occurrence (schedule, original due date) has at
                    most one claim, whether post() or a settle_loan_installment
                    rule wrote it; a transaction settles at most one
                    occurrence; a rule's claim is written and rolled back
                    with the split it books, and released when the settling
                    transaction is deleted; and post() and a settlement claim
                    one installment under one key, because the slot calendar
                    always holds next_due_date. The undo of a run that settled
                    is last in, first out per schedule.
                    docs/specs/loan-installment-settlement.md is the
                    authority.
Source of truth     scheduled_transaction_postings (one row per claimed
                    occurrence; transaction_id, source, rule_id and pricing
                    once B1 lands), the settled transaction and its split
                    lines.
Enforcement         The write path (B5), the chronological fold and the
                    import ordering (B6), and the rule creation on the
                    mortgage and loan-setup paths (B7) are all built
                    (docs/specs/loan-installment-settlement.md).
                    The mechanism: idx_stp_occurrence,
                    claimed with INSERT ... ON CONFLICT DO NOTHING RETURNING id
                    by post() and by claimLoanOccurrence
                    (backend/src/loan-installments/claim-loan-occurrence.ts)
                    alike (one claim per occurrence), under one key because
                    the slot calendar is built around next_due_date
                    (occurrence-slots.ts) and a claim off the calendar
                    occupies the period it paid; a partial unique index on
                    transaction_id (one occurrence per transaction); the
                    split (createSplits, its counterpart legs), then the claim
                    INSERT, then the cursor advance (advanceScheduleCursor,
                    the function post() calls) on one EntityManager in the
                    caller's withScopedDb transaction
                    (TransactionRulesApplierService.writeEffects), so a
                    rollback drops all three; the planner refuses a taken slot
                    (occurrence_already_posted) before any write from the
                    claims the facts loader reads under the schedule row lock,
                    and a write-time conflict is the throwing backstop
                    (ConflictException, spec decision 17), never a split
                    without its claim; transaction_id REFERENCES transactions
                    ON DELETE CASCADE, so deleting the settling transaction
                    releases the claim in the same statement (B1), and post()
                    records its own transaction on its claim too; and the run
                    undo's RULE_RUN_UNDO_LATER_SETTLEMENT refusal, decided
                    under the schedule row lock before any write, when the
                    schedule holds a later claim the run did not write, then
                    the claim released and the cursor advance rewound
                    (rewindScheduleCursor) in reverse run order
                    (backend/src/action-history/rule-run-undo.ts).
Concurrency scope   per (schedule, occurrence); the schedule row lock, then
                    lockAccountsForBalanceWrite(source, loan), as post() takes
                    them, with the unique index as the backstop
Retry semantics     Safe: a re-run or a re-import finds the slot claimed (or
                    the row already a split) and skips; nothing is written
                    twice.
Crash semantics     The claim and the split share a transaction: before commit
                    neither exists, after commit both do.
Failure response    occurrence_already_posted (a skipped action) on a claimed
                    slot; RULE_RUN_UNDO_LATER_SETTLEMENT (409) on an undo out
                    of order.
Required tests      Present: claim-loan-occurrence.spec.ts (the INSERT, the
                    backstop, the cursor), transaction-rules-applier.settlement-write.spec.ts
                    (split then claim, the conflict thrown and unreachable when
                    the planner saw the claim, the loan re-read after a
                    settlement), rule-run-undo.spec.ts (the LIFO refusal, the
                    release, the rewind in reverse order), and
                    loan-settlement-claim.integration.spec.ts (real
                    PostgreSQL: the split, the counterpart, the claim and the
                    cursor in one transaction and rolled back together; a
                    second row for the slot refused with nothing written;
                    delete releasing the claim, void keeping it; a bill post
                    and a settlement of one slot on two connections leaving
                    one claim; the template repriced after the commit). Owed:
                    the fold cases of B6.
Known gaps          On the import paths the source account is held before the
                    settlement takes the schedule row, the reverse of post(),
                    so a bill posted by hand during an import that settles the
                    same schedule can deadlock; PostgreSQL aborts one
                    transaction and the index still allows one claim. Editing
                    a settled row down to one line un-splits it and the claim
                    stays; deleting one settling transaction while later
                    settlements exist is allowed and leaves their interest
                    priced on the older debt; a cursor moved back into a paid
                    period lets post() pay it again (spec section 15).
Status              enforced
```

### INV-LOAN-009 -- an annuity installment's payment is the one stated for its own due date

```text
Statement           The configured payment of an annuity installment (LOAN,
                    and the ANNUITY and CANADIAN_FIXED mortgage types) due on
                    D is the new_payment_amount of the latest loan_rate_changes
                    row effective on or before D that states one, else
                    accounts.payment_amount; a manual or inferred row states
                    the base installment and the standing extra rides on top.
                    The template advancement takes it exactly when the row is
                    not an initial row and is dated after the slot before D
                    (it newly applies to this installment), else
                    max(template, dated payment); posting
                    re-divides the bill shown; the settlement prices it at the
                    matched slot; the rate-change sync prices the template at
                    its own next_due_date and writes it only on confirmation;
                    the occurrence projection prices every listed occurrence
                    by the same rule. No rate-change path writes
                    accounts.payment_amount. LINEAR and INTEREST_ONLY
                    installments are derived per date (INV-LOAN-007) and read
                    no payment. The rate beside it is INV-LOAN-006's.
                    docs/specs/scheduled-loan-installment-pricing.md sections
                    7 and 8 are the authority.
Source of truth     loan_rate_changes (new_payment_amount, effective_date,
                    source) bounded by the installment's own date, then
                    accounts.payment_amount; the schedule's slot calendar for
                    the slot before D.
Enforcement         The core and the advancement (B1, issue #1639):
                    datedAnnuityPayment beside datedAnnualRate in
                    backend/src/loan-installments/price-installment.ts, read
                    by datedPaymentAmount and by resolveInstallmentCore from
                    the one read of the timeline that also dates the rate,
                    with priceInstallment taking the dated payment as an
                    input so no purpose but reconfigure (which targets the
                    column a type change re-levels, by decision) reads
                    accounts.payment_amount around the rule; newly(D) from
                    precedingSlotDate on the schedule's slot calendar
                    (occurrence-slots.ts) in the template purpose; the
                    settlement prices through the same function (settlement
                    spec decision 12). The rate-change sync (B2, issue
                    #1640): one plan function for the preview and the apply
                    (LoanRateChangesService.buildScheduledUpdate over
                    planLoanTemplateRewrite, purpose sync), priced at the
                    template's next_due_date and written in the same
                    transaction through applyLoanTemplateRewrite, which
                    writes nothing on the account; create, update and delete
                    return the preview and apply nothing; a source scan in
                    loan-rate-changes.service.spec.ts refuses any reference
                    to ScheduledTransactionsService from the rate-change
                    module. The occurrence projection (B3, issue #1641):
                    projectLoanOccurrences in
                    backend/src/loan-installments/project-loan-occurrences.ts,
                    a pure fold over priceInstallment at each listed
                    occurrence's own due date, exposed by
                    GET /scheduled-transactions/:id/loan-occurrences; the
                    picker, the override editor and the Post dialog read it
                    for a loan bill (F2, issue #1643; the dialog's preview,
                    audit A26-L26) instead of repeating
                    scheduledTransaction.amount, and the rate-change dialogs
                    confirm on edit and delete and name the due date the bill
                    changes at (F1, issue #1642).
Concurrency scope   per schedule: rewriteLoanTemplate takes the schedule row
                    lock (pessimistic_write) before it reads the template, as
                    the advancement does today; the projection is a read
Retry semantics     Safe: the advancement and the sync are recomputed from the
                    ledger and the timeline, so a repeat writes the same
                    template; the projection writes nothing.
Crash semantics     The template rewrite is one withScopedDb transaction:
                    before commit the old template stands, after commit the new
                    one does.
Failure response    The projection answers 503
                    (errors.scheduled.loanLedgerUnreadable) on an unreadable
                    ledger and
                    complete: false with a null amount from the first
                    occurrence without a rate; the settlement refuses
                    loan_not_configured with missing payment (unchanged).
Required tests      Met (B1): every row of the spec's table 7.4, its
                    settlement rows and table 5.3 as named unit cases
                    (price-installment.spec.ts, plan-loan-settlement.spec.ts,
                    scheduled-transaction-loan.service.spec.ts); the PG
                    integration case for the advancement across a stated
                    change (dated-loan-payment.integration.spec.ts). Met
                    (B2): every row of table 7.5 and the account row
                    untouched on every path
                    (loan-rate-changes.service.spec.ts), the PG case for the
                    sync at the template's own due date leaving
                    accounts.payment_amount unchanged
                    (dated-loan-payment.integration.spec.ts), the source scan.
                    Met (B3): every example of spec 8.6 and every row of 8.4
                    as named unit cases (project-loan-occurrences.spec.ts),
                    the first occurrence matched against
                    ScheduledOccurrenceService and resolvePostingAllocation
                    on the same ledger, the count bound refused by the DTO
                    (loan-occurrences-query.dto.spec.ts). Met (F1, F2): the
                    confirmation on edit and delete naming the due date
                    (useLoanRateEditing.test.ts), the picker and editor
                    pricing a loan bill per occurrence
                    (OccurrenceDatePicker.loan.test.tsx,
                    OverrideEditorDialog.loan.test.tsx). Met (F3): the
                    occurrence contract pricing a loan bill's later
                    occurrences through the projection
                    (scheduled-occurrence.service.spec.ts).
Known gaps          A cursor moved without an advancement (skip, an edit of
                    next_due_date) can miss the step into a lower payment; an
                    initial row outranks a later edit of the account's payment;
                    a method change re-levels the column, not the timeline; an
                    override with an amount and no lines posts over the
                    template's lines (spec 7.6); a loan occurrence due more
                    than a year ahead keeps the template's amount on the
                    occurrence contract (spec 8.7); the client cash-flow
                    forecast (lib/forecast.ts) still projects a loan bill's
                    later occurrences from the schedule-level amount.
Status              enforced
```

### INV-LOAN-010 -- a loan's interest category and its template's interest line change together

```text
Statement           A loan's payment template is priced per installment only
                    while identifyLoanTemplate manages it: one principal
                    transfer, one interest line carrying
                    accounts.interest_category_id, optionally an
                    extra-principal transfer. So every path that writes the
                    template's interest line names an interest category the
                    caller owns, and a change of the account's category moves
                    that line with it: a template managed before a successful
                    update is managed after it. No line is guessed: an
                    escrow, insurance or tax line is never marked as interest.
Source of truth     accounts.interest_category_id and the template's
                    scheduled_transaction_splits, read under the schedule
                    row lock.
Enforcement         Creation: createLoanAccount, createMortgageAccount
                    (loan-mortgage-account.service.ts) and setupLoanPayments
                    (loan-payment-setup.service.ts) refuse a missing category
                    (errors.accounts.loanRequiresInterestCategory /
                    mortgageRequiresInterestCategory) and one the caller does
                    not own (assertLoanInterestCategory,
                    backend/src/accounts/loan-interest-category.ts) before
                    anything is written; there is no default lookup. The
                    account form and the payment setup dialog require the
                    field. Change: AccountsService.update, on a value
                    difference only, runs assertLoanInterestCategory and
                    planLoanInterestRelink before the account save and
                    applyLoanInterestRelink after it, in the update's
                    withScopedDb transaction. The plan relinks exactly one
                    candidate (a category line with no transfer whose
                    category is NULL or the previous one, or the line a
                    managed template prices as interest) when
                    identifyLoanTemplate reports the relinked template
                    managed; it is a no-op (logged) for a cleared category, no
                    schedule, or an ambiguous or already-unmanaged template.
                    Undo and redo: ActionHistoryService refuses (409
                    errors.actionHistory.loanEditNotUndoable), before any
                    write, the undo or redo of an account edit that changed a
                    template-coupled column (method, prepayment mode,
                    amortization, original principal, payment, frequency,
                    interest category, source account, schedule or matching
                    rule) of a loan with a schedule; the column restore alone
                    left the template unmanaged or priced for the other method
                    (A26-H06). backend/test/integration/account-undo.integration.spec.ts.
Concurrency scope   per loan: the update holds the account row lock, then the
                    plan takes the schedule row lock (pessimistic_write), the
                    order reassignLoanSourceAccount and the template
                    repricing take.
Retry semantics     Safe: a repeat is a resend of the stored value, which is
                    no value difference and touches nothing.
Crash semantics     One withScopedDb transaction: the account and the line
                    commit together or not at all.
Failure response    400 errors.accounts.invalidInterestCategory for a category
                    that is unknown or another user's; 400
                    errors.accounts.interestCategoryBreaksTemplate when a
                    managed template would stop being managed (defensive: the
                    candidate rule makes it unreachable); nothing written in
                    either case.
Required tests      Met: loan-interest-category.spec.ts (relink from NULL and
                    from A to B, cleared, no schedule, the three escrow
                    cases, the forced refusal writing nothing),
                    accounts.service.spec.ts (runs on a value change only,
                    account saved before the line, refusal before any save),
                    the create and setup refusals in
                    loan-mortgage-account.service.spec.ts and
                    loan-payment-setup.service.spec.ts, and the PG cases in
                    loan-interest-relink.integration.spec.ts.
Known gaps          Templates that drifted before this invariant are repaired
                    only by a later category change or by hand; interest lines
                    in per-occurrence overrides
                    (scheduled_transaction_overrides.splits) are not relinked;
                    a 0% loan set up through setupLoanPayments has no interest
                    line, so its template is unmanaged regardless.
Status              enforced
```

### INV-LOAN-011 -- a mortgage fee line is priced from its own terms, and the bill is the loan portion plus its fee lines

```text
Statement           A mortgage's configured fees (loan_fees) are lines of its
                    payment template identified by category. Each is priced by
                    priceLoanFee from its calculation (fixed, a percentage of
                    the ledger debt through the installment's date, or a
                    percentage of the original principal) and its basis (per
                    payment, or annual over the periods per year), in whole
                    minor units. The loan pricing divides only the loan
                    portion (the bill minus its fee lines), and every template
                    rewrite, posting, projection and settlement answers the
                    bill as the loan portion plus its fee lines.
Source of truth     loan_fees; the template's scheduled_transaction_splits,
                    read under the schedule row lock.
Enforcement         priceLoanFee (backend/src/loan-installments/loan-fees.ts);
                    identifyLoanTemplate's fee lines and priceInstallment's
                    loan portion (price-installment.ts); applyLoanTemplateRewrite
                    writes fee lines and parent together; the posting keeps the
                    stored fee lines (the bill shown is never resized);
                    projectLoanOccurrences reprices them per slot;
                    planLoanSettlement reprices them at the matched slot on
                    the folded debt, writes them as their own lines and runs
                    the amount policy over the loan portion, from fees
                    loadLoanSettlementFacts reads after the settlement locks.
                    UNIQUE (account_id, category_id) on loan_fees; the fee
                    service refuses the interest category, and
                    planLoanInterestRelink refuses a fee's category.
                    LoanFeesService.replace locks the account then the schedule
                    and moves the parent by exactly the change in fee lines.
Concurrency scope   per loan: account row lock, then schedule row lock.
Retry semantics     Safe: a replace is idempotent on its set; a repeated
                    rewrite of an unchanged template writes nothing.
Crash semantics     One withScopedDb transaction per write: the fees, the
                    lines and the parent commit together or not at all.
Failure response    400 for a category that is not the caller's, is the
                    interest category or appears twice, for bounds, and for a
                    non-mortgage; 404 for an account that is not the caller's;
                    an unknown original principal declines the installment.
Required tests      Met: loan-installments/loan-fees.spec.ts (pricing,
                    identification, purposes, projection, rewrite),
                    scheduled-transaction-loan.service.spec.ts (posting),
                    loan-fees/loan-fees.service.spec.ts (replace),
                    loan-mortgage-account.service.spec.ts (create),
                    loan-interest-category.spec.ts,
                    plan-loan-settlement.spec.ts and
                    loan-settlement-facts.spec.ts (settlement), and against
                    PostgreSQL
                    test/integration/mortgage-fees.integration.spec.ts (the
                    replace, a fee-carrying posting and its advancement, the
                    one-fee-per-category index) and
                    test/integration/mortgage-fee-settlement.integration.spec.ts
                    (a fee-carrying settlement, its claim and the next slot).
Known gaps          None known. Fees and a payment matching rule combine on
                    every path (docs/specs/mortgage-fees.md section 8).
Status              enforced
```

### INV-LOAN-HISTORY-001 -- historical loan interest counted as paid is ledger-backed

```text
Statement           Interest attributed to a historical loan payment is a
                    recorded interest split of that payment, or the separate
                    interest expense paired to its date. Absent both, after a
                    SUCCESSFUL read, the interest is a measured zero -- never a
                    figure derived from the balance and the account's rate. A
                    FAILED read is unknown, not zero, and must not be rendered
                    as a schedule.
                    "Ledger-backed" is not enough on its own: the row has to be
                    an INTEREST row. Escrow, property tax, insurance and fees are
                    all ledger-backed and none of them is interest, so the line
                    is identified by provenance -- the loan's configured interest
                    category -- and never by "the split that is not the principal
                    transfer". Changing the order of a payment's split lines must
                    not change Interest Paid.
                    The rate is a separate fact from the interest and does not
                    fall with it: a loan with no recorded rate history keeps
                    its configured rate on a zero-interest row, the only rate on
                    record for that date. Nothing marks a rate as variable since
                    1.20.0 stopped reading the variable-rate flag, so a variable loan whose
                    changes were never recorded shows its current rate there;
                    recorded rate history replaces it with the dated rate.
                    And 0% is a rate, distinct from "no rate recorded", at every
                    step: a fixed interest-free loan carries 0 on every row
                    (`Number(null)` is also 0, so the test is `!= null`, never
                    `> 0`), its `principal + 0` installment is COMPLETE rather
                    than partial because the interest is known to be zero, and
                    every surface renders it as `0%` rather than "Not set".
                    A forward PROJECTION may estimate -- that is its job, and
                    its rows are labelled projected. The prohibition is on a
                    historical row.
                    A historical row is a row the ledger moved by today: a VOID
                    payment or interest expense moved nothing and a future-dated
                    one has not happened, so neither is history
                    (deriveLoanPaymentHistory's required `todayYmd`, audit
                    A26-M28). Interest is the signed sum of its rows, so a
                    refund from the lender lowers Interest Paid (INV-REPORT-004,
                    A26-S15-05). A loan whose repayments recorded no interest at
                    a non-zero rate has an unknown interest saving, never the
                    whole of it as saved (loan-past-impact.ts, A26-L34).
Source of truth     transaction_splits (the payment's recorded interest leg,
                    identified by accounts.interest_category_id) and the
                    interest-category expenses on the loan's configured source
                    account. Not accounts.interest_rate, which describes the loan
                    and not what any payment settled -- and, for the projection
                    that reads this history, not accounts.interest_rate as the
                    CURRENT rate either: recording a rate change never writes it,
                    so loan_rate_changes at or before today is the current rate.
Enforcement         One producer: frontend/src/lib/loan-history.ts
                    deriveLoanPaymentHistory / classifyPayment, which takes
                    neither the running balance nor the rate timeline as an
                    argument, so there is nothing for an estimate to be computed
                    from. analyticInterest is deleted. The backend computes only
                    forward schedules (accounts/mortgage-amortization.util.ts,
                    for previews and scheduled-payment setup), so no second
                    producer of the historical figure exists.
                    frontend/src/lib/loan-history.guard.test.ts holds two source
                    scans: no catch anywhere in the module, since a swallowed
                    lookup failure resolves to [] and [] is read as "no interest
                    was booked"; and no truthiness read of a resolved annual rate
                    anywhere in frontend/src, since `0` is a rate and five sites
                    rendered a recorded 0% as "Not set". The second carries a
                    self-test over known good and bad lines, because a scanning
                    pattern that quietly matches nothing is worse than no scan.
                    frontend/src/lib/loan-rate-changes.contract.test.ts holds the
                    rate-history endpoint's precondition as one list -- against
                    the backend constant that decides the 400, the two frontend
                    lists that coincide with it, and every caller of
                    loanRateChangesApi.getAll.
Concurrency scope   -- (read path)
Failure response    The rejection propagates to the caller's error-and-retry
                    state: useReportData in the three loan reports, the
                    failedAccountId branch of hooks/useLoanProjection.ts, the
                    page error on the account detail route. A success retires
                    the same account's earlier failure, or the figures stay
                    unavailable after recovery.
Required tests      Present: the principal-only matrix in
                    frontend/src/lib/loan-history.test.ts (every account type x
                    mortgage type x frequency x rate-timeline presence -- each
                    was a separate door into the estimate), the
                    configured-rate Rate-column cases, the
                    reconstruction paths re-pinned against RECORDED interest so
                    the Canadian semi-annual and day-count annualizations stay
                    covered, the split-provenance group (escrow before interest
                    and interest before escrow yielding the same figure, the
                    refusal to guess between two uncategorized lines, a transfer
                    leg never counting), the rate-authority group (a stale scalar
                    losing to the timeline, a future-dated row being a step and
                    not the current state), the interest-free group (0% carried
                    on every row while an unconfigured rate stays null, the
                    COMPLETE `principal + 0` installment at 0% against the
                    incomplete one at 6%, and 0% rendering as 0%), the rejection
                    test, the two source scans and the endpoint contract test
                    above, the report's error-and-retry and rate-history-wiring
                    tests in
                    frontend/src/components/reports/LoanAmortizationReport.test.tsx,
                    the failed-rate-history refusal in
                    frontend/src/app/accounts/[id]/page.test.tsx, and the
                    failure-then-refresh-then-success recovery test in
                    frontend/src/hooks/useLoanProjection.test.tsx.
Known gap           **Standalone interest is attributed by `(interest category,
                    source account)`, which is not per-loan.** A loan's separate
                    interest expenses are fetched with exactly that pair
                    (`fetchLoanInterestTransactions`) and nothing on those rows
                    names the loan they belong to. Two loans paid from one
                    account and sharing one interest category therefore merge:
                    each one's history absorbs the other's interest, and
                    `pairSeparateInterestByDate` sums both onto whichever
                    payment date matches. The source comment has always said to
                    give each loan its own category; what makes the state normal
                    rather than exceptional was the DEFAULT -- the setup and
                    create paths used to fall back to one user-level
                    `Loan -> Loan Interest` category for every loan. They now
                    require the user to choose a category per loan
                    (INV-LOAN-010), so a shared category is a user's choice,
                    not a default; the merge still happens when one is chosen.
                    Worked example: Loan A pays 800 principal + 200 interest and
                    Loan B pays 500 + 100 on the same date from the same
                    chequing account; A's history reports 300 of interest and an
                    1,100 installment instead of 200 and 1,000.
                    Closing it needs a durable provenance link (the loan account
                    id, or the principal payment / scheduled occurrence, recorded
                    on the interest transaction) plus a decision about existing
                    data. That is a schema/product
                    decisions, so the status is `partial` and says so rather than
                    the catalogue claiming a guarantee the code does not give.
                    A second, smaller gap: `accounts.interest_booking_mode`
                    (`AUTO | SPLIT | SEPARATE`) is persisted, offered in the
                    account form and written by the MNY importer, but no reader
                    branches on it -- so it constrains nothing here, and a
                    `SPLIT` loan can still consume a standalone expense. Its
                    cross-layer meaning is undefined and needs a truth table
                    before any reader starts honouring it.
Status              partial -- the estimate is gone and the provenance of a
                    SPLIT-recorded interest line is enforced; the provenance of
                    a STANDALONE interest expense is not.
```

Issue #1255: a $450 principal-only transfer on a $10,000 loan at 6% rendered as
Payment $500 / Principal $450 / Interest $50. The $50 was never paid, and it
reached Interest Paid, every cumulative total, the CSV and PDF exports, and the
installment the forward projection was seeded with.

Two things the estimate was quietly holding up, and both are the interesting
half of the fix. The Rate column was reconstructed *from* the interest charged,
so removing the interest removed the rate as well -- for a fixed-rate loan that
is a known fact being discarded, not an unknown being reported. And
`observedInstallment` returns `principal + interest`, which for a loan
booking its interest outside the app is now under one period's interest, so
`generateLoanSchedule` refuses the seed: `buildLoanProjectionInput` falls back
to the stored contractual payment, and where the rate timeline records the
payment in effect that value is authoritative even when it does not amortize
(`INV-LOAN-HISTORY-001` covers the interest; the payment's authority ordering is
documented in `docs/frontend/financial-figures.md`).

## Sovereign bonds

The bond engine is country-agnostic (`docs/specs/polish-retail-bonds.md`
section 2.0); these invariants hold for every adapter.

### INV-BOND-001 -- published terms, period rates, instruments and programs are immutable

```text
Statement           A stored bond terms version, a stored announced period
                    rate, a stored bond instrument (series) and a stored bond
                    program are never updated or deleted; a correction is a
                    new terms version.
Source of truth     bond_terms_versions, bond_period_rates, bond_instruments,
                    bond_programs
Enforcement         bond_reject_mutation(), a row-level BEFORE UPDATE OR DELETE
                    trigger on all four tables (the first two: migration
                    20261010170817_bond_reference_tables.sql; bond_instruments
                    and bond_programs: migration
                    20261011090000_bond_instruments_immutable.sql paired with database/schema.sql);
                    ON DELETE RESTRICT from the first two to bond_instruments,
                    from bond_instruments to bond_programs, from
                    securities.bond_program_id to bond_programs and from
                    investment_transactions.bond_instrument_id to
                    bond_instruments. TRUNCATE is not
                    covered: no application path issues it, and the
                    integration test reset relies on it.
                    The catalog's writers (BondCatalogService: the boot seed
                    of the programs, and storeEntry for a series) are not
                    refused by the trigger, they never reach it: they insert
                    with INSERT ... ON CONFLICT (bond_instrument_id, version)
                    DO NOTHING (and the equivalent on the instrument and
                    program keys), so the trigger, which fires only on UPDATE
                    and DELETE, never sees a second writer.
                    A series is stored in its own transaction
                    (BondSeriesService.store) and the seed stores each program
                    in its own, so one failing statement rolls back that one
                    only.
Concurrency scope   global (per instrument)
Retry semantics     A retried or concurrent insert of the same (instrument,
                    version) or (instrument, period) inserts nothing and
                    raises nothing (ON CONFLICT DO NOTHING on the primary key
                    makes the second writer a no-op; it never overwrites).
                    storeEntry then compares the stored content_hash with the
                    entry's: the same hash is unchanged, a differing one is a
                    conflict (SERIES_TERMS_CONFLICT) and nothing is written:
                    changed terms are not applied until they are a new version.
Crash semantics     Single-row inserts; nothing partial to recover. A failure
                    of one series' or program's transaction loses that one
                    only.
Failure response    refuse an UPDATE or DELETE (the statement raises); an entry
                    whose content differs from the stored version is refused
                    as a conflict and logged
Required tests      bond-reference-tables.integration.spec.ts: update and delete
                    of all four tables raise and leave the row unchanged;
                    bond-catalog.service.spec.ts: a version stored again with
                    differing content is a conflict and inserts no second one;
                    one failing program does not roll back the others.
Status              enforced
```

### INV-BOND-002 -- a missing rate is unknown, never substituted

```text
Statement           A period that has started and whose rate is neither in the
                    terms, announced, nor derivable from the stored observation
                    for its own month or day has no rate. Nothing substitutes
                    another month's observation, the latest value, 0 or the
                    first-period rate. A period that has not started is
                    PROJECTED from a named assumption (supplied, else the
                    newest stored observation), labelled as such, never KNOWN.
Source of truth     benchmark_values, benchmark_series.covered_through,
                    bond_period_rates
Enforcement         resolvePeriodRates (backend/src/bonds/engine/rate-resolution.ts):
                    a started period without a rate yields null values, a
                    `missing` entry naming the benchmark, the observation and
                    its publisher, and referenceDataComplete = false (every
                    such null also makes valuationComplete false); a future
                    period is PROJECTED from a named assumption, structured as
                    { benchmarkId, value, basis, observation }.
                    One bounded exception, under WHOLE_MONTHS_COMPOUND only
                    (US savings bonds, docs/specs/us-savings-bonds.md 7): in
                    the first whole month (m = 0) of a started period with no
                    rate, inputsOnDay (engine/prepared-lot.ts) passes 0 as that
                    period's rate so the earlier periods can be valued. The
                    value is PV(k-1) x (1 + r)^(0/n), so the placeholder cannot
                    move it; the period's rate stays null in the rate schedule
                    and in `missing`, valuationComplete stays false, and from
                    the second month the value is null again.
Concurrency scope   --
Retry semantics     -- (computed on read)
Crash semantics     -- (nothing stored)
Failure response    null with the missing observation named; a future cash
                    flow whose amount is unknown is emitted with status UNKNOWN
                    and amount null, never dropped; a benchmark with neither an
                    observation nor an assumption is listed in
                    projectionMissing { benchmarkId, publisher | null }. A
                    STEP benchmark (NBP) whose archive cannot prove that no
                    decision is missing is covered only up to the archive's
                    newest date (coveredThrough); a later day is unknown, not
                    derived from an older rate. Each benchmark's coveredThrough
                    and lastFetchedAt are returned as benchmarkCoverage.
Required tests      bond-engine.spec.ts truth-table rows (spec section 4), the
                    STEP coverage rule, the UNKNOWN cash flow and
                    projectionMissing cases, and the NBP coverage cases; for
                    the m = 0 exception, bond-engine-monthly.spec.ts ("the
                    first month of a period with no rate", and the second
                    month unknown) and the savings goldens S12b and S13
                    (adapters/us/savings-cases.json).
Status              enforced (engine, read by bond-valuation.service.ts and by
                    the bond_engine price sync in bond-price.service.ts, which
                    writes no price for a day whose lots lack a gross value)
```

### INV-BOND-003 -- money is exact until the issue document rounds it

```text
Statement           Bond amounts and rates are computed in exact rational
                    arithmetic and rounded only where the issue document
                    rounds: per bond and then multiplied by the quantity under
                    rounding.basis PER_UNIT (the default), once on the lot under
                    PER_HOLDING, per reference amount and then scaled under
                    REFERENCE_AMOUNT (roundLot, engine/rounding.ts).
Source of truth     the terms document (rounding, capitalization.baseRounding)
Enforcement         ExactDecimal (backend/src/bonds/domain/exact-decimal.ts)
                    parses only decimal strings; the engine's formulas take
                    and return ExactDecimal. Golden tests E1 to E16 pin the
                    rounding points. country-agnostic.guard.spec.ts fails
                    parseFloat, Number( or Math. in domain/ or engine/ outside
                    the calendar-date module.
Concurrency scope   --
Retry semantics     --
Crash semantics     --
Failure response    --
Required tests      unit (golden fixtures) and the source scan above.
Status              enforced
```

### INV-BOND-004 -- known and projected never mix

```text
Statement           A bond cash flow or maturity value is KNOWN only when every
                    rate it depends on comes from the terms, an announcement or
                    a stored observation; otherwise it is PROJECTED and the
                    valuation lists the assumption.
Source of truth     the resolved period rates of one valuation
Enforcement         valueBondLot (backend/src/bonds/engine/bond-engine.ts):
                    maturityValueKnown is null while any rate it needs is
                    projected; each cash flow carries its status (KNOWN,
                    PROJECTED, or UNKNOWN with amount null).
Concurrency scope   --
Retry semantics     --
Crash semantics     --
Failure response    the figure moves to the projected fields
Required tests      bond-engine.spec.ts known/projected cases.
Status              enforced
```

### INV-BOND-005 -- a linked security's automatic price is the bond engine's, for series priced by their terms; it replaces every non-manual row and never a manual one

```text
Statement           A security linked to a bond program
                    (securities.bond_program_id, allowed only on a security
                    of type BOND) is priced automatically by the bond engine
                    and by no quote provider; the engine's unit price is
                    blended over the lots of every series the security holds,
                    each lot valued by its own series' terms
                    (docs/specs/bond-program-securities.md section 2.4). For a linked security the engine
                    row replaces every non-manual row on its days (provider
                    rows and transaction-derived rows: a transaction price is
                    one lot's trade price, not the holding's value); a
                    transaction-derived price never replaces a bond_engine
                    row; a manual price always wins and the engine never
                    replaces it. An engine row stores adjusted_close NULL
                    (coupons are recorded as INTEREST income, the close is the
                    value), and a manual price written over an engine row does
                    not inherit the engine's adjusted_close. An unchanged day
                    is not rewritten. Per marketability
                    (docs/specs/bond-marketable-primitives.md section 3): the
                    engine writes the price only when every series the
                    security's ledger names is RETAIL_REDEEMABLE or a discount
                    instrument (ZERO_COUPON_DISCOUNT); for a MARKETABLE coupon
                    series it writes none, deletes any bond_engine row of the
                    security, and the valuation reports marketPriceRequired
                    true so the surface tells the person to enter the price
                    (a manual price always wins). A quote provider is still
                    never asked about a linked security.
                    The same policy values a holding on every surface:
                    bondHoldingValue (backend/src/bonds/bond-holding-value.ts)
                    gives a holding of such a series the person's price times
                    its quantity, and none (unpriced) without a price, never
                    the engine's par.
Source of truth     securities.bond_program_id; security_prices.source
Enforcement         Three mechanisms.
                    1. One predicate, isPricedByQuoteProvider
                       (backend/src/securities/provider-priced.util.ts), read by
                       every path that asks a provider about a security:
                       isRefreshEligible (the quote refresh, the selected
                       refresh, the settlement, the historical backfill and the
                       on-demand fill), fetchAndStoreRange (every backfill, even
                       a forced one), backfillSecurityHoldingPeriod and the
                       intraday chart. provider-priced.guard.spec.ts fails when
                       a method that reaches a provider stops consulting it. The
                       "refresh price" of a linked security first fetches its
                       program's current offer and a bounded piece of its
                       history (INV-BOND-008), then recomputes the engine
                       prices instead of reporting 0 updated.
                    2. BondPriceService.upsertPrices
                       (backend/src/bonds/bond-price.service.ts): one
                       INSERT ... ON CONFLICT (security_id, price_date) DO UPDATE
                       whose WHERE admits every source except 'manual' AND a
                       close or source that differs, and writes
                       adjusted_close NULL; the same constant
                       BOND_ENGINE_PRICE_SOURCE is bound by the delete of days
                       that no longer get a price (it deletes only
                       bond_engine rows). The transaction-price upsert's
                       replaceable-source list (TRANSACTION_SOURCES)
                       does not contain bond_engine for a linked security, and
                       the manual-price write sets adjusted_close from its own
                       input, never from the row it replaces.
                    3. The link and its edits, all in the write's own
                       transaction (SecuritiesService assertBondLink, shared
                       by update, the AI/MCP update_security preview and the
                       undo of a security edit): the program must exist, be
                       priced in the security's currency (INV-PRICE-001) and
                       the security's type must be BOND (code
                       LINK_REQUIRES_BOND_TYPE; changing the type of a linked
                       security away from BOND is refused unless the same
                       request unlinks it); the link is refused (code
                       LINK_QUANTITY_NOT_BONDS) when the link is being set
                       and the security has priced acquisitions (BUY,
                       REINVEST and its variants, not void) whose price is
                       not within [0.5, 2] x the face value of the row's own
                       series (BOND_UNIT_PRICE_BAND; for a marketable coupon
                       series, whose unit price is a cash price, within
                       (0, 5] x it: BOND_CASH_PRICE_BAND)
                       (its stored series, or the one on sale on its date)
                       per bond, because the quantity is then not a number of
                       bonds. The same band is the rule of every WRITE of a
                       linked security, not only of the link:
                       BondWriteGuard.verify (backend/src/bonds/
                       bond-write-guard.ts), in the transaction of every
                       write path (create, update, updateLinkedTransfer,
                       transferSecurity, an embedded split row, remove, void,
                       undo, redo and once per file in the imports), reads the
                       stored price and series of the rows just written
                       (findQuantitiesNotBonds, backend/src/securities/
                       bond-link.util.ts) and refuses a BUY or REINVEST*
                       priced outside the band with errorCode
                       QUANTITY_NOT_BONDS before anything commits. Only
                       acquisitions are read: a SELL or REDEEM of a long-held
                       bond may be worth more than twice its face value, and a
                       removal counted in currency units is refused by the lot
                       derivation. The face value is the row's series' (newest
                       terms version, instrument.faceValue) and, for a row with
                       no series of the program, the program's product
                       template's (BondProgramDefinition.faceValue,
                       templateFaceValueOf, backend/src/bonds/
                       bond-adapters.ts): an empty catalog is never a way past
                       the band. A row already outside the band when the guard
                       began does not block an unrelated write or a delete.
                       The manual price of a linked security is read against
                       the same cash band: for a security linked to a
                       marketable coupon program (the only source of such a
                       holding's value) a close, open, high or low above
                       5 x the face value is refused with errorCode
                       MANUAL_PRICE_NOT_CASH_PRICE
                       (assertManualPriceIsCashPrice, backend/src/bonds/
                       bond-write-guard.ts) inside the transaction of
                       SecurityPriceService.createManualPrice and updatePrice,
                       the only routes that write a manual price (the AI
                       assistant and MCP have no price-writing tool; the .mny
                       import writes its own source, not manual); a series the
                       engine prices and a Polish bond are not read.
                       After the commit of a split parent's create, edit, void
                       or delete, the embedded rows' securities are repriced
                       (recomputeBondPricesAfterWrite via
                       TransactionSplitService, never inside the transaction;
                       INV-CACHE-001) on every route: TransactionsService
                       create/update/remove, updateSplits/removeSplit, the
                       reconciliation status endpoints and the bulk status
                       update; bondProgramId is canonicalized to lowercase
                       before comparing and storing; a link that changes
                       (unlink, another program) also clears, in the same
                       transaction, the series its transactions name outside
                       the new program (INV-BOND-007);
                       linkChanged is decided inside the update transaction from
                       the row locked FOR UPDATE. Undo and redo snapshots carry
                       bond_program_id and are applied through the same
                       validation and the same engine-price cleanup and
                       post-commit recompute; a restored state that fails them
                       is refused (code UNDO_LINK_INVALID).
                       fk_securities_bond_program is ON DELETE RESTRICT.
Concurrency scope   per security; recomputes and unlink cleanups of one security
                    are serialized by a transaction-scoped advisory lock
                    (LockScope.BondPriceRecompute in common/db/locks.ts, keyed
                    on the security id; first statement of the transaction,
                    before the account locks of lockAccountsForBalanceWrite),
                    and the recompute reads the link after taking it. Unlinking
                    deletes that security's bond_engine rows in the same
                    transaction. A manual price wins over a bond_engine row
                    whatever the write order: the engine upsert's WHERE never
                    admits source = 'manual', and the manual write replaces the
                    engine row. A provider write inserts only WHERE the
                    security has no bond link at write time, so an in-flight
                    refresh cannot price a just-linked security.
                    Every creation, edit, void or delete of an investment
                    transaction of a linked security (UI service, bulk, AI
                    action, MCP, import) dispatches that security's recompute
                    after the commit, as does a restore (every linked security
                    of the restoring user). The request recompute and the cron
                    use one definition of "today", the user's financial today.
                    A series of days is valued from one resolution of each
                    lot's schedule and period rates (the engine's series API,
                    exact because a period that has started on a day has the
                    same rate or the same "missing" whether resolved then or
                    now), so a recompute costs O(days + lots x periods).
Lots                Lots are derived per account and per series (spec section
                    12.2 and bond-program-securities.md 2.3): an acquisition's
                    lot carries the series its row names; a removal that names
                    a series takes first-in first-out from that series' lots of
                    the row's own account (REMOVAL_EXCEEDS_SERIES when it holds
                    less), one that names none takes first-in first-out across
                    the account's series; a paired TRANSFER_OUT/TRANSFER_IN
                    moves the quantity FIFO from the source account's lots to
                    the destination account keeping purchase dates and series;
                    an unpaired leg is a removal / a new dated lot as before. A
                    row without a stored series (written before the link) is
                    read as a write would resolve it, from its date, and when
                    that is not determined the lots are unknown
                    (SERIES_NOT_DETERMINED). The security's price is the blend
                    over all accounts and all series. A lot whose purchase
                    date is outside terms.saleWindow gets no valuation:
                    status REFUSED, refusal PURCHASE_OUTSIDE_SALE_WINDOW, every
                    figure null, valuationComplete false (a null saleWindow is
                    no restriction), and its day gets no price row; a lot of a
                    MARKETABLE series bought on or after its maturity is
                    REFUSED the same way (PURCHASE_AFTER_MATURITY), unless its
                    purchase date is an assumed stand-in.
Retry semantics     A retried recompute writes nothing it already wrote
                    (written = 0, deleted = 0).
Crash semantics     Reads, the upsert, the delete and the account updated_at
                    marker share one transaction; the portfolio memo and the
                    net-worth recompute are dispatched after the commit
                    (INV-CACHE-001), and a lost debounce is recovered from the
                    marker by sweepStaleSnapshots.
Failure response    refuse a link the instrument cannot honour (400, nothing
                    written); a day whose lots have no gross value gets no row
                    (INV-BOND-002); lots that cannot be derived (a split, a
                    fractional or over-removed quantity) price nothing and the
                    valuation names why. A valuation or scenarios request with
                    asOf after today is refused (code AS_OF_IN_FUTURE; a future
                    projection is the scenarios' job, with assumptions).
                    A support backup stores bond_program_id and the
                    transactions' bond_instrument_id as NULL. A user restore
                    whose catalog lacks the program restores the link as NULL
                    and reports unlinkedBondSecurities { count, symbols }
                    (symbols capped at 50); a transaction whose series the
                    catalog lacks is restored without it and counted in
                    unlinkedBondSeries { count }.
                    Surfaces that rank or date market moves (Top Movers and the
                    daily-change boards, the global "last price update" marker)
                    exclude bond-linked securities and bond_engine rows; the
                    price source bond_engine is shown by a translated label.
Required tests      bond-prices.integration.spec.ts (real PostgreSQL: a manual
                    price survives; a provider and a transaction-derived price
                    on a linked security's day are replaced by the engine row
                    and a transaction price never replaces an engine row; an
                    engine row has adjusted_close NULL and a manual write over
                    one does not inherit it; an unchanged day is not rewritten;
                    stale rows are deleted; every refresh path skips a linked
                    security with an explicit provider override; another user's
                    security answers 404; a transaction write, a bulk, AI, MCP
                    and import write each dispatch the recompute);
                    bond-price.service.spec.ts (including the 10-year EDO lot
                    series bound and the blend over two series),
                    bond-lots.spec.ts (per-account and per-series FIFO and the
                    paired transfer), bond-manual-price-band.integration.spec.ts
                    (a manual price of a marketable coupon security above five
                    times the face value is refused on create and update, an
                    engine-priced bill and a Polish bond are not read),
                    bond-write-guard.spec.ts (assertManualPriceIsCashPrice),
                    securities.service.spec.ts (link
                    refusals: type, quantity, currency, uppercase UUID, undo),
                    action-history undo spec, provider-priced.guard.spec.ts,
                    backup specs (support backup drops the link; restore
                    names and recomputes). A benchmark observation stored or
                    corrected outside the 06:25 run (the boot warm-up, the refresh
                    after a stored series) dispatches the recompute of the series
                    reading that code after its run, outside the lease
                    (BenchmarkRefreshService.recomputeAfterChange, A26-L22):
                    benchmark-refresh.service.spec.ts "the recompute after a store".
Status              enforced
```

### INV-BOND-006 -- terms enter the catalog from the official source or an administrator, never from a user's numbers

```text
Statement           A bond terms version is stored only from one of two
                    origins: the adapter's fetch of its official source, or an
                    administrator's manual entry built on the adapter's product
                    template (an adapter ships no series of its own,
                    INV-BOND-008). A request from a
                    person who is not an administrator carries only a country
                    and a series code, never a rate, a margin, a fee or a date.
                    Every stored version names its origin in source.provider
                    (the official host the fetch read, or manual). Terms are
                    inserted once and never changed (INV-BOND-001): a series already stored is
                    returned and nothing is fetched or written, and a read
                    whose content differs from the stored version 1 is refused
                    and logged, never stored over it. A refused fetch leaves no
                    row.
Source of truth     bond_terms_versions.terms ->> 'source' (provider, url,
                    document) and bond_terms_versions.source_url; the series
                    code and country on bond_instruments
Enforcement         Three mechanisms.
                    1. The entry points take no terms from a person.
                       FetchBondSeriesDto (backend/src/bonds/dto/) has exactly
                       two bounded fields under whitelist and
                       forbidNonWhitelisted, so POST /bonds/instruments/fetch
                       (throttled to 10 a minute per user), the Refresh of a
                       linked security (no input but the security; it fetches
                       the codes the adapter's own listing and series-code
                       grammar name, bounded per program), the fetch_bond_series
                       AI and MCP tool (the same two fields in
                       fetchBondSeriesSchema) and the daily cron
                       (BondSeriesService.scheduledCurrentOffer, which takes the
                       codes from the adapter's own listing of the offer, only
                       for the programs a security has switched auto-fetch on
                       for) cannot
                       carry a value. Values enter only through POST
                       /bonds/instruments/manual behind RolesGuard with
                       Roles("admin"), and the MCP tool
                       enter_bond_series_manually, which refuses a caller that
                       BondSeriesService.isAdministrator does not find with the
                       admin role, validates the values before asking, and
                       confirms with the user before it stores. Both build the
                       entry through the adapter's manualSeries: the same
                       template, bounds and strict parseBondTerms as a fetch.
                    2. Every check runs before the write. The adapter reads its
                       host only (getFromIssuer refuses another host, a final
                       url elsewhere, a status other than 200 and an oversized
                       body), SeriesHttp makes the request with
                       redirect: "manual", a 30 s timeout and a 5 MB streaming
                       cap behind the obligacjeskarbowe circuit breaker (the
                       NBP and GUS benchmark fetches use the same door, limited
                       to the https hosts their adapter declares), and the
                       series page and the issue letter are cross-checked field
                       by field before the template is filled and parsed. A
                       refusal is a SeriesFetchError thrown before
                       BondSeriesService opens the write transaction.
                    3. One store path. BondSeriesService.store runs
                       BondCatalogService.storeEntry
                       in one withScopedDb transaction whose first statement is
                       pg_advisory_xact_lock(LockScope.BondSeriesFetch, 8,
                       keyed on the deterministic instrument id). storeEntry
                       reads inside the lock: the instrument row and version 1
                       are inserted ON CONFLICT DO NOTHING, and a stored
                       version is compared by content_hash. A differing hash,
                       or an instrument row that disagrees, throws
                       SERIES_TERMS_CONFLICT inside the transaction, which rolls
                       back. The immutability trigger of INV-BOND-001 is the
                       last backstop.
                    Not enforced: the content of an adapter's product template
                    beyond the strict parser (it is reviewed code), and the truth of an
                    administrator's manual values within the adapter's bounds
                    (the role is the control; the card says the terms were
                    entered by hand).
Concurrency scope   per instrument (the advisory lock); the network read is
                    outside it
Retry semantics     A repeat of a stored series answers created: false and
                    fetches nothing. Two concurrent first fetches of one series
                    queue on the lock: the first inserts, the second finds the
                    same content hash and writes nothing. A differing repeat is
                    a conflict, retried never.
Crash semantics     One transaction; a crash leaves no instrument or version
                    row. The cron's lease (fetch_sync job bond-series) is a
                    cost control: the store is idempotent however many replicas
                    run.
Failure response    SeriesFetchError codes, each with errors.bonds.<code> in
                    every locale: SERIES_CODE_INVALID and
                    SERIES_FETCH_UNSUPPORTED 400, SERIES_NOT_PUBLISHED 404,
                    SOURCE_UNAVAILABLE 503, SOURCE_FORMAT_CHANGED 502 (422 for
                    a manual entry), SOURCE_INCONSISTENT and
                    TEMPLATE_NOT_VALIDATED 422, SERIES_TERMS_CONFLICT 409.
Required tests      bond-series-fetch.integration.spec.ts (real PostgreSQL, a
                    fake BondFetch over the saved fixtures, never the network: a
                    fetch inserts one instrument and version 1; a repeat writes
                    nothing; a differing repeat is SERIES_TERMS_CONFLICT; a
                    refused fetch leaves no row; two concurrent fetches insert
                    once; a manual entry is stored with provider manual and an
                    out-of-bounds one leaves no row);
                    bond-series.service.spec.ts, series-http.spec.ts,
                    bonds.controller.spec.ts (DTO bounds, throttle, admin
                    guard, error mapping), the fetch_bond_series and
                    enter_bond_series_manually tool specs,
                    provider-call.guard.spec.ts (the fetch goes through the
                    breaker) and country-agnostic.guard.spec.ts (the service
                    names no country).
Status              enforced
```

### INV-BOND-008 -- no country's bond data is fetched or stored without a person's action

```text
Statement           No series, terms version or benchmark observation of any
                    country is fetched or stored unless a person asked for it:
                    a series fetch or manual entry, the current-offer fetch, a
                    program switched to auto-fetch (bond_auto_fetch), a
                    restore of the person's own backup (only the series that
                    backup's rows reference), or a stored series that reads
                    the benchmark. An adapter ships
                    product templates and programs only; the boot seed stores
                    programs and makes no network call.
Why                 A deployment follows the bonds its people chose (Polish
                    bonds for a person in Poland, Canadian ones for a person in
                    Canada); default fetching would send every deployment's
                    traffic to every country's issuer and statistics office and
                    fill its catalog with data nobody holds.
Mechanism           The BondAdapter type carries no series catalog; the boot
                    seed stores programs only; the series cron and backfill
                    read the auto-fetch programs first; the benchmark refresh
                    reads the benchmarks of stored series first.
Enforcement         backend/src/bonds/no-automatic-bonds.guard.spec.ts (every
                    installed adapter: boot, crons, templates, type) and
                    backend/test/integration/no-automatic-bonds.integration.spec.ts
                    (real database, a fetch that throws if called).
Status              enforced
```

### INV-INTEREST-001 -- interest paid on a security is stored on that security

```text
Statement           An INTEREST investment transaction may name the security it
                    was paid on, as Microsoft Money does for a bond's coupon.
                    When the entry form is given one, the transaction stores it
                    (investment_transactions.security_id) and the per-security
                    history and the investment reports attribute the interest to
                    that security. Interest entered with no security stays an
                    account-level row, exactly as before. The form offers every
                    security for Interest, of any securityType (issue #2257):
                    income earned on a non-bond security no longer has to be
                    recorded as a Dividend. Editing an existing Interest row
                    keeps the security it carries, and a row saved as another
                    action (a Dividend on a stock) that is changed to Interest
                    keeps that security too. Emptying the security on an
                    existing row sends securityId null, which the update stores
                    as no security (an omitted field means unchanged), so the
                    row becomes account-level.
Source of truth     investment_transactions.security_id on the INTEREST row.
Enforcement         Server: InvestmentTransactionsService.create and update
                    store whatever security (or none) the caller's own
                    ownership-lookup validates, with no restriction on its
                    securityType. Client: InvestmentTransactionForm offers
                    every security for Interest and sends what is described
                    above. A bond program's series resolver treats INTEREST as
                    a row that names no series.
Concurrency scope   -- (single-row write)
Retry semantics     Same as any investment transaction create or update.
Crash semantics     Same as any investment transaction create or update.
Failure response    -- (no Interest-specific refusal; ordinary ownership
                    checks still apply to the security id).
Required tests      Present: investment-transactions.service.spec.ts (create
                    and update store a bond or a non-bond security, or no
                    security; a Dividend on a stock turned into Interest keeps
                    the stock; clears to null) and frontend unit tests in
                    InvestmentTransactionForm.test.tsx (every security is
                    offered, a bond or a stock reaches create, no security
                    stays undefined, an edit keeps it, clearing it on an edit
                    sends null, a Dividend on a stock changed to Interest keeps
                    it). Owed: an integration test that INTEREST with a security
                    is reported against it in the per-security history and the
                    investment reports.
Status              partial
```

### INV-BOND-007 -- a program-linked security's rows name a series of its program, or the ledger says which does not

```text
Statement           A security linked to a bond program
                    (securities.bond_program_id) holds the program's series
                    (the product, e.g. one security for all of EDO). Every
                    share-moving row of such a security stores the series it
                    acts on in investment_transactions.bond_instrument_id, and
                    that series belongs to the security's program.
                    - A BUY or REINVEST has a purchase date of its own: its
                      series is the one named or, when none is, the program's
                      series whose newest terms version's saleWindow contains
                      the transaction date; the server resolves and stores it,
                      and a series a client names is checked against the
                      program, never trusted.
                    - ADD_SHARES and an unpaired TRANSFER_IN have no purchase
                      date of their own (the date is the transfer's or the
                      grant's): they name the series explicitly
                      (SERIES_REQUIRED), never inferred. A paired transfer
                      moves the source's lots with their series.
                    - A removal (SELL, REDEEM, REMOVE_SHARES, an unpaired
                      TRANSFER_OUT) may name a series (absent: first-in
                      first-out across series). It is checked at write time:
                      a write after which the account does not hold enough
                      (of the named series, REMOVAL_EXCEEDS_SERIES; at all,
                      OVER_REMOVAL) is refused and nothing commits.
                    - A file import (QIF/OFX, Money) names no series: a BUY or
                      REINVEST takes the series on sale on its date, any other
                      acquisition, or one with none on sale, is stored with
                      NULL and counted (bondRowsWithoutSeries); the lots then
                      refuse with SERIES_NOT_DETERMINED, naming the row,
                      instead of the import dropping it.
                    A security that is not program-linked never has the column
                    set. The series-naming refusals (SERIES_NOT_IN_PROGRAM,
                    SERIES_NOT_DETERMINED, SERIES_REQUIRED,
                    SERIES_NOT_ALLOWED) run in the write's own transaction
                    before anything is written.
Source of truth     investment_transactions.bond_instrument_id;
                    bond_instruments.bond_program_id;
                    securities.bond_program_id
Enforcement         One resolver, resolveTransactionSeries
                    (backend/src/bonds/bond-series-resolver.ts), called by
                    every path that writes the column, inside its transaction
                    and before the first write: InvestmentTransactionsService
                    create (also reached by bulk, the AI action executor, the
                    MCP tools and the scheduled-transaction post), update,
                    updateLinkedTransfer, transferSecurity and
                    createEmbeddedForSplit; and the AI and MCP previews through
                    previewCreateInvestmentTransaction, so a card never shows
                    what the commit would refuse. The file imports use
                    resolveImportedSeries (the program looked up once per
                    security per run); undo and redo use restoredSeries, which
                    puts the snapshot's series back exactly, never inferred (a
                    series outside the security's current program is stored as
                    NULL). A form resends the stored series on every save, so on
                    update only a series that differs from the stored one is a
                    request, and an edit that changes neither the series, the
                    security, the action nor the date keeps the stored value,
                    NULL included (keepStored). A split parent's edit recreates
                    its embedded rows: a recreated row that names no series
                    keeps its predecessor's (readEmbeddedSeriesCarry,
                    takeCarriedSeries; matched on security, action, quantity and
                    date, since a split stores no position). The write guard
                    (BondWriteGuard, bond-write-guard.ts) runs in the same
                    transaction, after the mutation, in create, update,
                    updateLinkedTransfer, transferSecurity,
                    createEmbeddedForSplit, remove (so bulk, AI and MCP
                    deletes), updateStatus (void), reverseAndRemoveEmbedded and
                    applyParentStatusToEmbeddedRows (a split parent's delete,
                    void, and, through deleteSplitSideEffects, replacement),
                    undo and redo, and once per file in the imports. A split
                    parent's delete is guarded once over all its embedded rows,
                    so a parent holding a BUY and the SELL it covers is not
                    refused half way; a replacement of the splits tracks one
                    guard before the teardown and verifies it after the
                    successors are written. The guard derives the lots over the
                    security's whole
                    ledger (bondLotsFromTransactions over loadBondLedger, the
                    derivation the valuation reads) and throws when OVER_REMOVAL
                    or REMOVAL_EXCEEDS_SERIES refuses it now and it was
                    derivable before the write, or the refusal names a written
                    row; a refusal that already existed about another row does
                    not block an unrelated edit. GET
                    /bonds/securities/:id/series-on-sale and /series-holdings
                    answer the form with the same code (seriesOnSaleSql, the
                    lot derivation); the redemption split reads the portions a
                    removal takes, with the exact cost each carried, from the
                    fold itself (takenByLastRow), never from a difference of
                    two folds grouped by day. The link follows the rows:
                    clearForeignSeries (securities update and the undo of a link
                    change) clears the series outside the new program in the
                    link's transaction, hasQuantitiesThatAreNotBonds reads a
                    row of another program as the series it will be read as
                    under the new one, and clearForeignSeriesOfUser does the
                    same after a restore, whatever the file said. A BUY or
                    REINVEST written before the link, or by a path that
                    predates the column, is read by loadBondLedger as a write
                    would resolve it (the same seriesOnSaleSql), never guessed
                    when two series were on sale; an ADD_SHARES or unpaired
                    TRANSFER_IN without a series is never inferred. Not enforced
                    by the database: a CHECK cannot compare a row's series
                    program with its security's program across tables; the ON
                    DELETE RESTRICT foreign keys keep the named series and
                    program in the catalog.
Concurrency scope   per row; the security's link is read without a lock, so a
                    link changed concurrently with a trade is repaired by
                    clearForeignSeries at the link's commit and by the lots'
                    inference of a row without a series
Retry semantics     The resolution is a function of the row, the program and
                    the stored terms: repeating a write resolves the same
                    series.
Crash semantics     The series is a column of the row; nothing partial to
                    recover. A series stored after a row was written (a fetch,
                    the offer, the cron, the backfill) changes how a BUY or
                    REINVEST without one is read: the engine prices of the
                    program's securities are recomputed after that commit
                    (BondPriceService.recomputeLinkedSecuritiesOfSeries,
                    INV-CACHE-001).
Failure response    400 with errors.bonds.SERIES_NOT_IN_PROGRAM (names the
                    series and the program), SERIES_NOT_DETERMINED (names the
                    date and the program, says to fetch the series),
                    SERIES_REQUIRED, SERIES_NOT_ALLOWED, REMOVAL_EXCEEDS_SERIES
                    or OVER_REMOVAL (errorCode is the code, the message names
                    the removal's date and quantity), in every locale; nothing
                    written. A bulk row that is refused is skipped with the same
                    message; an import is refused as a whole before anything is
                    kept when a removal is not covered. A read of lots that
                    cannot be derived (series-holdings) is 422 with the
                    refusal code as errorCode.
Required tests      bond-series-resolver.spec.ts (every branch: inferred,
                    named, foreign program, none on sale, two on sale, a code
                    reference, removal, unlinked, cash action, stored series
                    kept or dropped, keepStored, SERIES_REQUIRED, restored
                    series, imported series, clearing);
                    bond-write-guard.spec.ts; investment-transactions
                    .service.spec.ts ("the bond series of a share-moving row":
                    create, update, transferSecurity, an embedded split and
                    the preview, each refusing before a write);
                    embedded-series-carry.spec.ts;
                    import-investment-processor.service.spec.ts,
                    write-investments.spec.ts, action-history.service.spec.ts
                    (undo and redo), the AI and MCP tool specs (the series
                    reaches the descriptor and the commit), bond-lots.spec.ts
                    (per-series lots), bond-holdings.service.spec.ts,
                    bond-valuation.service.spec.ts (two series),
                    bond-series-write.integration.spec.ts,
                    bond-prices.integration.spec.ts and
                    bond-valuation.integration.spec.ts (real PostgreSQL),
                    backup-restore.integration.spec.ts (the series follow the
                    program).
Status              enforced
```

### INV-BOND-009 -- a redemption's cash is returned principal plus interest

```text
Statement           The split of a bond-linked redemption satisfies
                    payout = principalReturned + interest exactly, interest >= 0
                    and principalReturned <= principal; at maturity the
                    deduction is 0. What a bond pays above the principal it was
                    bought at is interest (a discount instrument's discount
                    included), net of an early-redemption deduction taken from
                    it, never a capital gain.
Source of truth     the lot's terms, rates and redemption date, through the same
                    schedule, rate, penalty, floor and rounding code as the
                    valuation (spec docs/specs/bond-redemption-interest.md
                    sections 2 and 3)
Enforcement         redemptionSplit (backend/src/bonds/engine/bond-engine.ts,
                    redemption-split.ts): every figure is rounded as the
                    terms' rounding.basis says (per bond and then multiplied by
                    the quantity under PER_UNIT; once on the lot under
                    PER_HOLDING; per reference amount under REFERENCE_AMOUNT;
                    roundLot, engine/rounding.ts), so the three sums hold to
                    the last digit; interest is
                    max(0, grossInterest - deduction) and principalReturned is
                    payout - interest. A refused day or an unknown rate gives a
                    refusal and null figures, never 0.
Concurrency scope   --
Retry semantics     --
Crash semantics     --
Failure response    a refusal (NOT_REDEEMABLE, TOO_EARLY, TOO_LATE, RECORD_DAY,
                    TERMS_INCOMPLETE, RATE_UNKNOWN, PURCHASE_OUTSIDE_SALE_WINDOW,
                    PURCHASE_AFTER_MATURITY)
                    and null figures
Required tests      backend/src/bonds/engine/redemption-split.spec.ts (the
                    table of the spec, a day-by-day sweep of the identity for a
                    compounding bond, a coupon bond and a discount bill, refusals,
                    unknown rates, per-bond rounding) and
                    backend/src/bonds/adapters/pl/redemption-split.golden.spec.ts
                    (the maturity value of EDO0423 stated by the Ministry, early
                    redemptions of EDO and COI worked by hand from the letters).
                    The endpoint (GET /bonds/securities/:id/redemption-split,
                    BondHoldingsService.redemptionSplit), which splits the lots
                    the write guard's own derivation removes, is covered by
                    bond-holdings.service.spec.ts, bonds.controller.spec.ts and
                    bond-series-write.integration.spec.ts (first in first out
                    across two purchase dates, a quantity above the series held
                    refused, the row being edited not counted, another user's
                    security 404); the form that fills the price and the accrued
                    interest from it by
                    InvestmentTransactionForm.bondRedemption.test.tsx.
Status              enforced
```

### INV-BOND-010 -- a bond holding's current value is its own account's lots

```text
Statement           The current market value of a bond-linked holding (one
                    account, one security) is the sum of the engine's grossValue
                    of that account's open and matured lots on the person's
                    financial today, never quantity x the security's daily
                    bond_engine price, which blends the lots of every account.
                    An unknown lot makes the holding unpriced (marketValue null,
                    pricesComplete false), never the blend. A holding of a series
                    the engine does not price (a marketable coupon security,
                    marketPriceRequired) is instead the person's price times its
                    quantity, unpriced without a price, never the engine's par
                    (INV-BOND-005); bondHoldingValue
                    (backend/src/bonds/bond-holding-value.ts) is the one function
                    that decides, and every holdings surface calls it.
Source of truth     the account's lots (bondLotsAsOf over the ledger) valued by
                    the engine (BondValuationService.valueByAccount)
Enforcement         bondHoldingValue, called by
                    PortfolioCalculationService.valueBondHoldings, used by
                    calculateHoldingsWithValues and getAccountMarketValues; the
                    account balances report (valuePositions), sector weightings
                    and GEM positions call valueByAccount once per linked
                    security. Not enforced for historical per-account series
                    (net worth by account, an account's value chart): they
                    still read the daily blend, so their per-account split is
                    approximate for a security held in several accounts while
                    their total is exact (spec
                    docs/specs/bond-program-securities.md 2.4).
                    A blend reader (a series that multiplies a quantity by a
                    stored close) values a linked security through
                    valuationClosePointOn (securities/bond-valuation-close.util.ts):
                    the engine's row of that day only, so a day the engine refused
                    (no row; INV-BOND-002) is unknown, never the previous engine
                    close carried over it and never one lot's trade price
                    (INV-BOND-005). The daily movement (DailyMovementService) reads
                    it (A26-M26).
Concurrency scope   --
Retry semantics     --
Crash semantics     --
Failure response    the holding is unpriced and named in unpricedSecurityIds
Required tests      backend/src/securities/portfolio-calculation.service.spec.ts
                    (two accounts holding different series of one program, an
                    unknown lot, a valuation that throws);
                    backend/test/integration/bond-holding-value.integration.spec.ts
                    (including a series valued by the person's price),
                    backend/test/integration/us-treasury-flow.integration.spec.ts
                    (a bill, a note and a TIPS through the write path)
Status              partial. The holdings surfaces (portfolio holdings and totals,
                    account market values, the account balances report, sector
                    and asset-class weightings, GEM positions) all value a
                    bond-linked holding through bondHoldingValue, a source scan
                    holds that none calls valueByAccount without it. Still
                    reading positionCloseAsOf (a carried engine
                    close, or a trade price) over a refused day, and to be moved
                    to valuationClosePointOn with the refusal carried as an
                    unknown component: net worth daily and monthly
                    (net-worth.service.ts loadDailyInvestments,
                    recalculateBrokerageAccount; loadTxPriceSeries reads trade
                    prices of linked securities), and through them latest net
                    worth, the account summary totals, the period result and the
                    investment report. Still reading the daily blend per account
                    (A26-S14-02): Monte Carlo getHoldingStats, the investment
                    report holdings, net worth by account for the current month;
                    valueBondHoldings is the per-account answer. And the historical
                    per-account series named above.
```

### INV-BONDNOTIFY-001 -- the bond notification producer fetches nothing

```text
Statement           BondNotificationService (backend/src/bonds/) reads stored
                    terms, observations and the ledger through
                    BondValuationService and BondHoldingsService, and writes
                    nothing but notification rows, through
                    NotificationDispatchService.notify after every read has
                    committed. It never fetches a series, a benchmark or an
                    offer.
Why                 A notification cron that fetched would send every
                    deployment's traffic to every issuer daily (INV-BOND-008),
                    and a push or email fan-out inside a read transaction holds
                    a connection across an external call.
Mechanism           The service injects no fetching collaborator; dispatch runs
                    after the reads, outside any transaction.
Enforcement         backend/src/bonds/no-automatic-bonds.guard.spec.ts (the
                    producer's source names none of BondSeriesService,
                    BenchmarkRefreshService, SeriesHttp, BondOfferService and
                    makes no request) and bond-notification.service.spec.ts
                    (dispatch outside the transaction).
Status              enforced
```

### INV-BONDNOTIFY-002 -- one row per event, and a state-keyed event once

```text
Statement           Each event has a dedupe key (docs/specs/bond-notifications.md
                    section 4) and NotificationService.create refuses a second
                    row with the same key per user. The two state-keyed events
                    (bond:unbooked:*, item 4, and bond:missing:*, item 6) are
                    raised once while their state lasts: the nightly purge
                    keeps their rows, read or dismissed, and forgets one only
                    when it was dismissed more than 365 days ago. Items 2 and 3
                    look back 3 days with date-scoped keys, so a skipped day is
                    caught up without a duplicate.
Why                 The dedupe row is the only memory that an event was
                    raised; purging it at 30 days raised the same state again
                    every month.
Mechanism           INSERT ... ON CONFLICT DO NOTHING against the unique
                    idx_notifications_dedupe; STATE_KEYED_DEDUPE_PREFIXES
                    (backend/src/notification-center/notification-bounds.ts)
                    excluded from both DELETEs of NotificationService.purgeOld
                    by a parameterized LIKE ANY.
Enforcement         notification.service.spec.ts (the purge SQL),
                    bond-notification-events.spec.ts (dedupe keys, window
                    edges), backend/test/integration/bond-notifications.integration.spec.ts
                    (real database: a row dismissed 31 days ago survives the
                    purge and the next run raises nothing; one dismissed 366
                    days ago is forgotten).
Status              enforced
```

### INV-BONDNOTIFY-003 -- the engine's figures

```text
Statement           Every amount, rate and date in a bond notification is
                    BondValuationService.valueSecurity's (lot figures) or
                    BondHoldingsService.redemptionSplit's (a payout), so the
                    notification and the security page cannot disagree.
Mechanism           The event rules (bond-notification-events.ts) are pure over
                    the valuation; nothing is recomputed. An affected series of
                    item 5 carries its rate source, and a projected rate is
                    worded as projected.
Enforcement         bond-notification-events.spec.ts,
                    bond-notification.service.spec.ts,
                    frontend/src/hooks/useNotificationCopy.test.ts
Status              partial: the copy of both layers is held by unit tests,
                    there is no guard scanning the rules for a recomputed figure
```

### INV-BONDNOTIFY-004 -- unknown is said, never zero

```text
Statement           A figure the engine cannot work out (a payout, a coupon
                    whose rate is not published) is null in the row's data, and
                    both copies say it is not known and why; a refused ledger
                    names the row (action, date) and what to do.
Mechanism           payoutOf / unknownPayout, sumExact (null when any flow is
                    unknown), missingDataNotification (causes carry the
                    refusal's action, date and row id; the dedupe hash covers
                    the code, row and date, never a translated text).
Enforcement         bond-notification-events.spec.ts,
                    notification-email-copy.spec.ts,
                    frontend/src/hooks/useNotificationCopy.test.ts
Status              enforced
```

### INV-BONDNOTIFY-005 -- country-agnostic

```text
Statement           The producer holds no country, program, publisher or
                    benchmark literal.
Mechanism           Every such value arrives in the valuation or the stored
                    benchmark row.
Enforcement         backend/src/bonds/country-agnostic.guard.spec.ts
Status              enforced
```

## Scheduled occurrences

### INV-OCCURRENCE-001 -- one occurrence, one effect

```text
Statement           One scheduled occurrence may create at most one financial
                    effect.
Source of truth     scheduled_transaction_postings, one row per occurrence
Enforcement         A durable occurrence key claimed atomically.
                    processAutoPostTransactions passes the occurrence it selected
                    as post()'s expectedDueDate; post() locks the schedule and
                    CAS-checks next_due_date is still that occurrence, then claims
                    it with
                    INSERT INTO scheduled_transaction_postings ... ON CONFLICT
                    (scheduled_transaction_id, original_due_date) DO NOTHING
                    RETURNING id (scheduled-transactions.service.ts), throwing
                    ConflictException on a lost claim. The unique index
                    idx_stp_occurrence (schema.sql, migration 140) is the
                    database-level backstop, so exactly-once holds regardless of
                    replica count; the cron treats the ConflictException as
                    "claimed by another replica".
                    The two human entry points carry the occurrence the person
                    saw: POST /scheduled-transactions/:id/post and /:id/skip
                    require expectedOccurrenceDate (the date the occurrence falls
                    on, nextOccurrenceDueDate on the client) and
                    expectedOverrideId (the override shown, or null), and post()
                    and skip() compare them, before the lock and again under it,
                    with the cursor and the override at the cursor slot
                    (occurrence-pin.ts assertOccurrencePin). A stale view is
                    refused with 409 before anything is written, so it can
                    neither post the next occurrence under the old one's date
                    nor skip it. skip() takes the same row lock. Both refuse a
                    schedule with no occurrence left (occurrences_remaining 0,
                    or the cursor past end_date), so an exhausted schedule posts
                    nothing more by any route.
                    The cursor steps past every claimed slot on or after it on
                    every advance (schedule-cursor.ts claimedSlotsFrom, read in
                    the posting transaction after the claim), so a slot a
                    settlement rule claimed ahead of the cursor (INV-LOAN-008)
                    is never where the cursor stops.
Concurrency scope   per (scheduled transaction, occurrence date)
Retry semantics     Safe: a re-post is refused by the occurrence claim, and a
                    manual retry by the pin once the cursor has moved.
Crash semantics     The claim, the money, the override removal and the cursor
                    advance commit or roll back together in one withScopedDb
                    transaction: a crash before the commit leaves no claim, no
                    row and no advance; after it, all of them.
Failure response    the losing claim gets ConflictException, having posted nothing.
                    A replica whose selection went stale (the winner already
                    advanced next_due_date) is refused by expectedDueDate; without
                    it, post() re-read the row and posted the NEXT occurrence under
                    a fresh claim key, once per extra replica. A stale browser
                    view is refused the same way by its pin (audit A26-H07).
                    A failure AFTER the posting commit (completeTransfer, the
                    loan template recalculation) is logged by post()'s
                    afterPostCommit and the post is reported as done: the cron
                    raises no SCHEDULED_POST_FAILED alert for a posted
                    occurrence and an HTTP caller receives the posted schedule,
                    so neither is invited to post it again (audit A26-M14;
                    scheduled-post-commit-failure.integration.spec.ts).
Required tests      Present (unit): scheduled-transactions.service.spec.ts, a cron
                    whose post() re-reads an advanced next_due_date posts nothing,
                    and post() recording its transaction on the claim.
                    Present (integration, real post() against PostgreSQL):
                    scheduled-posting.integration.spec.ts (two cron replicas
                    under a barrier post once) and
                    scheduled-post-occurrence-pin.integration.spec.ts (a stale
                    post, skip and exhausted-schedule post are refused 409 with
                    the ledger unchanged; a cron tick racing a pinned manual
                    post has one effect; a rule claim ahead of the cursor is
                    stepped over by post() and skip()).
Status              enforced
```

This was `docs/concurrency-and-idempotency.md` CONC-004's canonical case -- the
logical operation key `(scheduledTransactionId, occurrenceDate)` that simply was
not persisted -- and it now is, as scheduled_transaction_postings.

A second writer of the same key, and release on delete (B5 of
`docs/specs/loan-installment-settlement.md`, spec section 4.6):
a `settle_loan_installment` rule claims an occurrence a bank row paid through
the same `INSERT ... ON CONFLICT DO NOTHING RETURNING id` (INV-LOAN-008), so a
bill post and a settlement of one slot cannot both succeed. And `post()` now
records the transaction it created on its claim (`transaction_id`, `ON DELETE
CASCADE`), for every schedule: deleting a posted bill's transaction deletes the
claim in the same statement. The occurrence then has no effect, and the cursor
is not rewound, so the auto-post cron (which reads the cursor) does not re-post
it; a person who moves `next_due_date` back onto that date can post it again,
where before the claim outlived its transaction and `post()` answered "already
posted". An investment post records no transaction.

Undo of a schedule's delete. `removeWithoutHistory` reads every row the delete
takes, under the schedule's `FOR UPDATE` lock and before it, into the entry's
`beforeData.removedSchedule` (`snapshotDeletedSchedule`): the rows of the
one-time restore described next, and the newest 500 claims. The undo
(`backend/src/action-history/schedule-delete-undo.ts`) re-inserts them through
the same `restoreRemovedSchedule`. The claims matter because the payments they
name outlive the schedule: without them an occurrence a rule settled ahead of
the cursor would be offered, or auto-posted, a second time. A claim whose
payment was deleted in between is left out, as its cascade would have done. A
redo reads the rows again, because editing one occurrence records no history.
An entry recorded before the snapshot existed re-inserts the schedule's own row
alone. `scheduled-delete-undo.integration.spec.ts` holds it. A KMyMoney sync
mapping (`kmy_sync_entities`) is not restored, for a schedule or anything else.

Undo of a posting (issue #2165). `post()` writes the money through
`TransactionsService.create`, `writeTransferLegs` or
`InvestmentTransactionsService.create` with their own history switched off
(`recordHistory: false`) and, after its commit, records one
`scheduled_posting` entry (`backend/src/scheduled-transactions/scheduled-posting-history.ts`):
the rows it wrote, the claim, the slot, and either the cursor advance (the
columns before and after, and the overrides the posting removed, read under
the schedule lock before the advance) or, for a one-time bill, every row of the
schedule its delete cascaded over (`to_jsonb`, rebuilt with
`jsonb_populate_record`). The undo (`backend/src/action-history/scheduled-posting-undo.ts`)
locks the schedule row and refuses before any write while a later slot of the
schedule holds a claim made after the posting (`SCHEDULED_POSTING_UNDO_LATER_OCCURRENCE`,
last in, first out, as for a rule run's settlements; a claim the posting found
ahead of the cursor is recorded with it and does not count) or while the cursor
stands anywhere but where the posting left it (`SCHEDULED_POSTING_UNDO_CURSOR_MOVED`:
a skip records no entry, and a rewind past it would undo the skip too). It then
removes the rows through the undo of the create that wrote them, after the
strict reconciled lock on every row, releases the claim, and rewinds the cursor
with `rewindScheduleCursor` (an override it puts back whose category was
deleted since loses the category, as `ON DELETE SET NULL` did), putting an
estimated schedule's stored amount back to the estimate it held before the
posting, or re-inserts the one-time
schedule (over the columns the table has now, so one added since takes its
default; with its lines, their tags, its overrides, its payroll rules and its
loan link; a category, a payee or the schedule's own transfer account deleted
since is cleared, as `ON DELETE SET NULL` would have, and anything else gone
refuses `SCHEDULED_POSTING_UNDO_REFERENCE_GONE`), all in the undo's one
transaction. Where the hourly auto-post cron would post the occurrence again
(the schedule auto-posts, is active, is not estimated, and the slot is due
today or earlier in the user's effective timezone, by its override's date when
it has one, an earlier one included), the undo removes the money and releases
the claim but leaves the cursor advanced and a one-time bill deleted, so the
occurrence ends as a skip leaves it (`wouldAutoPost`; maintainer decision on
issue #2165); a schedule the advance left active is active again, since the
removed payment may have retired it after the commit (a loan's last
installment). Redo is
refused (`SCHEDULED_POSTING_REDO`): posting again is `post()`'s job, at the
prices, rates and loan balance of the day. A posting that wrote no money of its
own (`recordOnly`, a retired loan) records no entry, and a transfer with a leg
in another owner's account keeps the transfer's per-owner entries, whose undo
does not rewind the schedule. `scheduled-posting-undo.integration.spec.ts`
holds the ledger, the balances, the claim and the cursor across a plain bill,
a consumed override, a one-time split bill, a transfer, a claim found ahead of
the cursor, a category deleted before the restore, the due auto-post skip
(with a cron tick after it) and the refusals.

### INV-OCCURRENCE-002 -- a stored override price survives

```text
Statement           A stored override price is not replaced by a market quote
                    without an explicit user action.
Source of truth     scheduled_transaction_overrides.investment_price
Enforcement         The market-price auto-fill is gated. OverrideEditorDialog
                    seeds from the stored value and writes the fetched market
                    price only when investmentPrice is empty (frontend
                    scheduled-transactions/OverrideEditorDialog.tsx), so a stored
                    or inherited price is never overwritten by a differing quote.
Concurrency scope   per occurrence
Failure response    a stored ten-at-100.00 stays ten at 100.00 across a reopen.
Required tests      Present: OverrideEditorDialog.test.tsx -- reopen with a stored
                    price and a differing quote asserts the stored price stands,
                    plus the typed-total-before-close case.
Status              enforced
```

### INV-OCCURRENCE-003 -- one effective occurrence, everywhere

```text
Statement           Every surface that presents or aggregates a scheduled
                    occurrence reports the amount THAT occurrence would post
                    *today*, on the date it actually falls, and reports the
                    amount as unavailable when it cannot be determined. The
                    persisted amount is never substituted, and the recurrence
                    slot is never reported as the due date when an override moved
                    the occurrence off it. For a loan bill, an occurrence other
                    than the next one is priced the same way, by the dated
                    payment and rate (INV-LOAN-009) rather than repeated from the
                    next occurrence or the template: the occurrence picker and
                    the override editor read the loan occurrence projection, one
                    GET per loan schedule, and this service prices a loan bill's
                    occurrences after the next, through one year ahead, by the
                    same projection (spec scheduled-loan-installment-pricing.md
                    8.7); one due later keeps the template's amount.
Source of truth     Two files, and only two:
                    common/scheduled-occurrences.ts (expandOccurrenceSlots) owns
                    occurrence IDENTITY -- walking a recurrence over a window and
                    matching each slot to its override. The identity is
                    original_date (the unique index says so); override_date moves
                    the occurrence, and filtering is on the date it falls.
                    ScheduledOccurrenceService (backend
                    scheduled-transactions/scheduled-occurrence.service.ts) owns
                    PRICING: it hydrates each candidate's overrides, asks
                    ScheduledEffectiveAmountService.resolveMany once, and returns
                    EffectiveScheduledOccurrence {amount, currencyCode, complete,
                    dueDate, originalDate, overrideId, settlementAccountId}.
                    ScheduledEffectiveAmountService remains the arithmetic layer:
                    it owns the #1167 stored-if-current-else-resolve decision and
                    the combination of rate and stored scalar.
                    scheduled_transactions.amount is a snapshot at whatever rate
                    was current when it was written.
Enforcement         Server: every occurrence-aware surface consumes the occurrence
                    service -- getLlmUpcomingBillsAndDeposits (AI + MCP),
                    BudgetsService.getUpcomingBills / getVelocity /
                    ensureBillAlerts, BillReminderService,
                    ForecastAggregatorService, BalanceForecastService, and
                    GET /scheduled-transactions/occurrences for clients. findAll
                    still emits effectiveAmount / effectiveAmountComplete /
                    effectiveCurrencyCode / settlementAccountId per schedule (and
                    the amount fields per override), which is a SCHEDULE-level
                    read model: it says what the base occurrence costs, WHOSE
                    balance that costs, and carries the overrides beside it. The
                    account travels with the amount because it is the other half
                    of the answer -- an investment schedule's accountId is the
                    brokerage, so the dashboard's below-zero projection, keyed on
                    that column, warned that a purchase would overdraw an account
                    the trade never moves while the funding account covering it
                    exactly went unprojected.
                    occurrence-selection.guard.spec.ts is the scan. Two of its
                    checks read wider: the stored-sign direction read over every
                    file that imports the schedule entity (one counted exception,
                    a loan-managed override's own sign in
                    project-loan-occurrences.ts), and an override amount
                    defaulted to anything but null over every source file. The
                    rest read the files that import the resolver or the
                    occurrence service: a second
                    recurrence loop, a second overrideEffectiveKey lookup, a read
                    of the resolver's `base` outside the two places where the base
                    is the question, a new resolveMany call site, or a direction
                    read of a schedule's stored amount each fail with the file and
                    line. Both matchers are shape-based rather than name-based --
                    `const b = resolved.base` and
                    `Number(b.amount) > 0` inside a `??` expression are the two
                    aliases that slipped past their first versions -- and the
                    base-read and resolver-call allowances are COUNTS per file,
                    asserted to be exactly right so a dead allowance cannot hide a
                    matcher that stopped matching.
                    Client: lib/scheduled-effective-amount.ts is the only reader
                    of those fields (nextOccurrenceEffectiveAmount for a
                    schedule-level surface, nextOccurrenceDueDate for the date it
                    falls on); lib/scheduled-kind.ts occurrenceKind is the only
                    place an occurrence's kind is decided, and the guard scans for
                    the composed `scheduledKind({ amount: x ?? y })` shape it
                    replaced -- `Number(null)` is 0, which paints an unpriceable
                    bill as a grey reminder.
                    lib/scheduled-effective-amount.guard.test.ts scans src/ for
                    the `override.amount ?? …amount` fingerprint, for a client
                    -side recurrence expansion outside its four named exemptions,
                    and for the Upcoming Bills report actually calling
                    getOccurrences (import presence is not proof: the report
                    imported the helper throughout the period it was applying one
                    amount to every occurrence). The same scan fails a
                    `<map>.get(<x>.accountId)` in any file that resolves an
                    occurrence's amount: which account settles is
                    occurrenceSettlementAccountId's answer (the server's
                    settlementAccountId, else the funding or linked cash account),
                    and the two exemptions -- the helper itself and lib/forecast.ts
                    reading the brokerage's own currency -- each record why they
                    address the brokerage on purpose.
Aggregation rule    A total is null when any component is unknown; the partial sum
                    travels in a separately named field (knownUpcoming*Subtotal,
                    knownSubtotal) and never under the total's caption.
                    A total also spans one currency or it spans none: each
                    occurrence is converted into the reporting currency before it
                    joins a sum, and a pair with no rate withholds the total and
                    is NAMED (getVelocity's upcomingBillsMissingRates,
                    LlmUpcomingScheduledResult.missingRatePairs,
                    ConvertedTotal.missingCurrencies) so the reader knows which
                    rate to fix. Backend aggregation goes through FxAggregate,
                    client aggregation through sumConverted /
                    sumEffectiveOccurrences; a currency-blind adder is the defect
                    (the report summed 1,350 CAD beside 500 USD and printed 1,850
                    in the reader's default currency, and the AI/MCP rollup did
                    the same after the report was fixed).
                    A published total also NAMES its currency
                    (LlmUpcomingScheduledResult.totalsCurrency, echoed in the
                    executor's summary line), because the items beside it carry
                    their own settlement currencies. The currency a reader falls
                    back to with no preference row is one constant
                    (FALLBACK_DEFAULT_CURRENCY, backend/src/common/
                    default-currency.util.ts) -- thirteen copies had drifted to
                    two different currencies.
Direction           Bill or deposit, outflow or income, is decided from
                    EffectiveScheduledOccurrence.directionAmount, which is
                    `number | null`: the occurrence's own amount when known, the
                    snapshot's sign only where that sign is PROVABLE without the
                    missing rate (a top-level investment is one scalar times one
                    positive rate; a split whose lines all point the same way
                    stays on that side of zero, because an investment line's cash
                    impact is signed by its action), and `null` for a mixed-sign
                    aggregate, whose direction the missing rate decides. "An
                    exchange rate is positive, so it cannot flip a sign" holds for
                    the first two and fails for the third: a +10 parent made of a
                    fixed +100 beside an unpriceable BUY posts -20 or +20.
                    `null` travels rather than collapsing: AI/MCP report
                    `kind: "unknown"` and withhold BOTH bucket totals (the item
                    could belong to either), the reminder email draws a neutral
                    badge, the forecast prompt says DIRECTION UNKNOWN, the client's
                    occurrenceKind answers `'unknown'` with neutral styling and no
                    sign, and an outflow-only read KEEPS the occurrence -- its
                    amount is unknown too, so the consumer's total is withheld,
                    where dropping it would hide a possible payment behind a total
                    that still looked complete.
                    The candidate read may narrow on the stored sign only for
                    shapes nothing can move: it keeps every FX-sensitive schedule
                    AND every schedule carrying an override with an amount or its
                    own splits (an override replaces the amount and the SHAPE, so
                    a +100 schedule overridden to -250, or to a split holding an
                    embedded investment with no amount of its own, is a genuine
                    outflow the snapshot cannot see). The direction is applied
                    after pricing, and the per-schedule cap after that -- capping
                    first let an overridden credit hide the real outflow behind it.
Concurrency scope   per occurrence; the resolver's FX caches are per read
Failure response    the occurrence renders as unavailable (UnknownAmount, or the
                    localized budgets.alerts.billDue.amountUnavailable copy) and
                    every total containing it is withheld -- never the stale
                    figure, never a measured zero.
Persisted alerts    A BILL_DUE row carries structured data (payeeName, amount,
                    amountComplete, dueDate, originalDate, currencyCode) and the
                    client composes both lines from it, counting the days from
                    `dueDate` against its own clock: the row outlives the day it
                    was written, so a stored "due in 3 days" would go on saying
                    three days. `title`/`message` remain as the English fallback
                    for a consumer with no catalog. `originalDate` is also what
                    decides "already alerted" and what the weekly digest compares
                    `nextDueDate` against -- an override can move an occurrence
                    EARLIER than its slot, and comparing the announced date then
                    reads an unposted bill as paid and drops it from the digest.
Required tests      Occurrence identity and window: scheduled-occurrences.spec.ts
                    (slot-versus-override-date matching, an occurrence moved out
                    of the window, an occurrence moved INTO it from beyond the
                    horizon, end date, remaining count, maxOccurrences ordering).
                    Pricing and selection: scheduled-occurrence.service.spec.ts
                    (override amount wins, a moved override still wins, an
                    unpriceable override stays unknown instead of falling back to
                    the base).
                    Consumers, each with an override case that fails if the base
                    is read: scheduled-transactions.service.spec.ts
                    ("quotes the next occurrence's override amount",
                    "announces the date an override moved the occurrence to",
                    "withholds the bills total when the due occurrence's override
                    cannot be priced"); budgets.service.spec.ts (getVelocity
                    override + moved-date + moved-out-of-period, and the alert
                    path's moved occurrence and its identity-based dedup);
                    bill-reminder.service.spec.ts (override amount and override
                    date in the email); forecast-aggregator.service.spec.ts;
                    balance-forecast.service.spec.ts (settlement account, unknown
                    rate withholding the series, per-occurrence overrides) and
                    balance-forecast.util.spec.ts.
                    Frontend: UpcomingBillsReport.test.tsx (per-occurrence
                    override in the list, the calendar, the CSV and the PDF, and
                    an unresolvable occurrence withholding the total),
                    NotificationList.test.tsx (localized bill-due copy, including
                    the unavailable-amount case), UpcomingBills.test.tsx and
                    BudgetUpcomingBills.test.tsx (moved next occurrence),
                    plus scheduled-utils, BudgetVelocityWidget,
                    RecurringChargesPanel (including the date an override moved
                    the occurrence to, which the panel sorted by and printed the
                    slot for) and ScheduledTransactionList.
                    Direction and currency: scheduled-occurrence.service.spec.ts
                    (a mixed-sign split parent whose effective sign flips, both
                    ways, plus the unpriceable fallback),
                    scheduled-transactions.service.spec.ts (the AI/MCP kind),
                    forecast-aggregator.service.spec.ts (isIncome),
                    budgets.service.spec.ts (a CAD occurrence converted into a USD
                    budget, and a missing display rate withholding the total),
                    scheduled-effective-amount.test.ts (conversion before summing)
                    and UpcomingBillsReport.test.tsx (a mixed-currency total and
                    the CSV currency column).
                    Each mutant these exist for was confirmed to fail them: base
                    instead of override, and keying the override on override_date.
Settlement account  An occurrence is charged to the account that actually moves
                    the cash. `EffectiveScheduledOccurrence.settlementAccountId`
                    carries it, derived through
                    `InvestmentTransactionsService.resolveSettlementAccountId` --
                    the same decision the posting makes, and the one the currency
                    pair is derived from, so the account and its currency cannot
                    disagree. A scheduled investment's `accountId` is the
                    brokerage, so `BalanceForecastService` keyed on that column
                    charged the brokerage for cash it never moved and left the
                    funding account's own chart missing the outflow it pays; the
                    amount alone could not have fixed it.
Cumulative series   A projected balance is cumulative, so an occurrence nobody can
                    price makes every point after it wrong. `BalanceForecastResult`
                    withholds the forward line (`complete: false`, only today's
                    anchor) and names the schedules in `gaps`; the client draws
                    `BalanceForecastUnavailable` instead of a stub line and reports
                    the projected-balance card as unavailable rather than falling
                    back to today's figure. Completeness is decided from the
                    occurrences that actually landed in the window, so an
                    unpriceable schedule with no occurrence inside it does not
                    withhold anything.
                    A `crossCurrencyTransfer` gap is a separate cause with its own
                    copy: the schedule's amount is the SOURCE account's, the
                    arriving amount is resolved at posting, and this endpoint
                    applies no rate -- so the destination's projection reports it
                    rather than adding a foreign number (INV-FX-001's rule applied
                    to a projection).
Overdue             An occurrence dated before a projection's first day that the
                    expansion still returns was neither posted nor skipped -- both
                    advance next_due_date, and the walk starts there -- so it is
                    owed, and both projections apply it on their first day
                    instead of dropping it (discussion #1784). The cash-flow
                    forecast (lib/forecast.ts, generateOccurrences with
                    carryOverdue) lands it on today, its first point, tagged
                    overdueOriginalDate; the tooltip counts them through
                    countOverdueOccurrences, keyed on schedule and slot so the two
                    legs of a transfer count once. The account balance forecast
                    expands from overdueCarryFrom(today) and places each occurrence
                    through forecastLanding (accounts/balance-forecast.util.ts): today's
                    point is the posted balance, so the first projected day is
                    tomorrow; a bill due today lands there too but is not overdue.
                    BalanceForecastResult.overdue {date, count, amount} names
                    them, null when there are none or the series is withheld; the
                    detail chart marks the day (useOverdueForecastMarkers) and the
                    projected-balance note says how many. Which date decides is
                    the date the occurrence falls, so an override that moves an
                    overdue slot into the window applies it there, unmarked, and
                    one that moves an occurrence into the past makes it overdue.
                    Overdue occurrences spend occurrencesRemaining and stop at
                    endDate like any other, an unpriceable one withholds the
                    series like any other, and both walks stop after 2000 steps
                    (OCCURRENCE_WALK_GUARD, MAX_OCCURRENCE_STEPS). Only the last
                    OVERDUE_CARRY_DAYS (31) are carried, the same constant on both
                    sides: an older occurrence is read as a forgotten schedule and
                    dropped. BudgetsService.getUpcomingBills counts from the same
                    day. getForecastSummary's startingBalance is the first point
                    less what it carried, so it matches the account's balance.
                    The calendar's daily totals carry them unannotated.
                    getProjectedBalanceAtDate, the posting dialog's balance
                    before, does not carry them. Pinned by forecast.test.ts
                    (`overdue occurrences`), balance-forecast.util.spec.ts
                    (forecastLanding), balance-forecast.service.spec.ts
                    (`occurrences already due and still unposted`) and
                    budgets.service.spec.ts (getUpcomingBills).
Known scope         Two client-side expansions remain, both named in the frontend
                    guard's exemption list with their reasons: `lib/forecast.ts`
                    (the cash-flow forecast, which resolves each occurrence
                    against `futureOverrides` and the effective-amount contract --
                    it is the surface the others were wrong against) and the bills
                    calendar in `app/bills/page.tsx` (which draws names on dates
                    and prints no amount per occurrence). A third,
                    `OccurrenceDatePicker`, offers dates to attach an override to.
                    The AI forecast summary describes every active schedule, so it
                    asks for one occurrence per schedule over a deliberately wide
                    horizon (FORECAST_OCCURRENCE_HORIZON_DAYS) rather than a
                    product window.
Status              enforced
```

### INV-OCCURRENCE-004 -- an estimated occurrence is its month's estimate

```text
Statement           An occurrence of a schedule with amount_is_estimated, which
                    no override states the amount (or split lines) of, is priced
                    at the payee and category's history estimate for the month
                    it falls in, on every surface and at posting; an unknown
                    estimate is unknown, never the stored snapshot; an override
                    that states an amount is never replaced by an estimate; an
                    estimated schedule's occurrence is posted automatically
                    only when its override states the amount and opts in
                    (auto_post = true): one that follows the estimate never is
                    (docs/specs/scheduled-amount-estimate.md, issue #2096). An
                    estimated transfer's occurrence is its month's estimate of
                    the transfers between its two accounts, raised (never
                    lowered) to what the destination owes for the occurrences
                    its balance floor governs (section 10, issue #2164). A bill
                    entered in another currency is estimated in that currency
                    and converted into the account's at the newest stored
                    rate, and posts its month's estimate at the posting date's
                    rate (section 11, issue #2458).
Source of truth     The ledger (non-void payments to the payee in the category,
                    24 months; for a transfer, the transfers between its
                    accounts and the destination's as-of balances) read by
                    ScheduledAmountEstimateService; the arithmetic in
                    scheduled-transactions/amount-estimate.ts and
                    transfer-estimate-floor.ts.
                    scheduled_transactions.amount is a snapshot of the next
                    occurrence's estimate, written on save.
Enforcement         ScheduledOccurrenceService.expand prices each estimated slot
                    (priceEstimatedOccurrences), so every occurrence consumer
                    INV-OCCURRENCE-003 names reads it; findAll sends the
                    per-month amountEstimate and the next occurrence's estimate
                    as effectiveAmount; post() books the occurrence's estimate
                    when no amount is entered and refuses an unknown one. On the
                    client estimatedOccurrenceAmount (lib/scheduled-effective-
                    amount.ts) is the one reader, used by lib/forecast.ts, the
                    Post dialog, the occurrence editor and picker; it reads a
                    transfer's floor months before the plain month, and the
                    server applies the floor inside estimatedAmountFor, so no
                    caller prices a transfer without it. Auto-post:
                    assertEstimatable refuses the schedule-wide pair before any
                    write; whether one occurrence auto-posts is
                    occurrenceAutoPosts (scheduled-transactions/occurrence-auto-
                    post.ts) over the schedule and its current override, the
                    cron's override read is the same predicate in SQL
                    (OCCURRENCE_AUTO_POSTS_SQL) and its by-date read filters
                    amount_is_estimated; the under-lock requireActiveAutoPost
                    check and the posting undo's wouldAutoPost call
                    occurrenceAutoPosts; assertOverrideAutoPostAllowed refuses
                    an override opting in while it follows the estimate,
                    inside the override write's transaction with the schedule
                    read under a share lock. Bill reminders (the daily email
                    and the budget bell's manualOnly read) keep an occurrence
                    only when autoPosts is false.
Concurrency scope   schedule; the estimate is read-only.
Retry semantics     a read; a retried post recomputes the same estimate from the
                    same ledger.
Crash semantics     nothing is written per occurrence; the snapshot is written
                    in the schedule's own update.
Failure response    unknown amount (null) with the status that says why; a post
                    of an unknown estimate without an amount is a 400.
Required tests      amount-estimate.spec.ts, transfer-estimate-floor.spec.ts,
                    scheduled-amount-estimate.service.spec.ts (and its
                    integration twin),
                    scheduled-occurrence.service.spec.ts and
                    scheduled-transactions.service.spec.ts (the estimate
                    blocks), occurrence-auto-post.spec.ts and
                    scheduled-occurrence-auto-post.integration.spec.ts (the
                    per-occurrence auto-post choice), forecast.test.ts, the dialog and form tests named
                    in docs/specs/scheduled-amount-estimate.md section 8.
Known scope         GET /scheduled-transactions/due and /upcoming return the raw
                    row with its snapshot amount (no client surface reads them).
                    No CHECK constraint holds auto_post off on an estimated row:
                    the expanding migration leaves it to the service so the
                    previous release keeps working during a rollout, and a later
                    contract migration can add it. No source-scanning guard
                    keeps a new client surface off amountEstimate.
Status              partial
```

## Payroll deductions

Specified in `docs/specs/payroll-deductions.md`. A rule names a payroll
scheduled bill, one of its deduction categories, a yearly maximum and the
date the count resets; the bill's line for that category is reduced to the
room left under the maximum when the occurrence posts, and the cash-flow
forecast projects the same reduction.

### INV-PAYROLL-001 -- a rule never writes the ledger

- **Statement.** `backend/src/payroll-deductions/` reads `transactions` and
  `transaction_splits` and writes only `payroll_deduction_rules` and its
  figures per period, `payroll_deduction_rule_periods`. A rule
  created, changed or deleted in October leaves every row posted before
  October as it was; the cap applies to the next occurrence posted.
- **Mechanism.** The module imports no ledger writer and issues no
  `INSERT`, `UPDATE` or `DELETE` against a ledger table;
  `payroll-deductions.guard.spec.ts` scans its sources for both.
- **Status.** enforced.

### INV-PAYROLL-002 -- the cap is decided under the posting lock

- **Statement.** The year-to-date figure that caps a line is read inside
  the posting transaction, after `ScheduledTransactionsService.post` has
  locked the schedule row, on the same `EntityManager`, in the period that
  contains the posting date.
- **Mechanism.** `applyPayrollDeductionCaps` takes the posting's manager and
  runs after the lock and before the occurrence claim;
  `payroll-deduction-cap.spec.ts` pins the period and the query shape, and
  the posting spec pins the call site.
  `test/integration/payroll-deduction-cap-race.integration.spec.ts` posts two
  bills against one maximum on two connections and books -100 and -50, never
  -200.
- **Status.** enforced.

### INV-PAYROLL-003 -- one definition of paid, remaining and capped

- **Statement.** The posting and the projection reduce a line by
  `capDeductionLine` over `remainingRoom(yearlyMaximum, paidToDate)`; the
  forecast reads `remaining` from the read model's `payrollDeductions` and
  never re-derives it from rows.
- **Mechanism.** `payroll-deduction-cap.ts` holds the three functions and the
  one query; `loadScheduledPayrollDeductions` stamps the figures onto every
  `findAll` row; `frontend/src/lib/forecast.ts` pools the room per category
  across every bill (`buildDeductionPools`), spends it per occurrence in date
  order (`spendPayrollDeductions`), projects the template less its current
  line plus the deduction due, refills on the anchor's anniversary, and
  answers one occurrence's lines to the Edit Occurrence dialog
  (`projectPayrollOccurrence`); `forecast.test.ts` and
  `OverrideEditorDialog.payroll.test.tsx`. The rows "paid" sums are one SQL
  fragment, `CATEGORY_DEDUCTION_ROWS_SQL`, which the payroll deductions report
  (`payroll-deduction-report.ts`) reads too, so its columns add up to the
  figure the cap spends; `payroll-deduction-report.spec.ts`.
- **Status.** enforced.

### INV-PAYROLL-004 -- one reminder per reset

- **Statement.** The two-months-before reminder is raised once per rule per
  reset date, whichever replica runs the cron and however many days of the
  window pass.
- **Mechanism.** The notification's `dedupe_key` is
  `pdr:reset:<ruleId>:<resetOn>` and `NotificationService.create` is
  `INSERT ... ON CONFLICT DO NOTHING`; `pdr:reset:` is in
  `STATE_KEYED_DEDUPE_PREFIXES`, so `NotificationService.purgeOld` does not
  forget the row inside the window. A rule whose next period already has its
  own figures is not reminded. `payroll-deduction-reset-reminder.service.spec.ts`
  covers the window, the lost insert, the next period already entered and the
  purge prefix.
- **Status.** enforced.

### INV-RETIRE-001 -- a retirement plan never writes the ledger

- **Statement.** `backend/src/retirement-plans/` reads `transactions` and
  `transaction_splits` and writes only its own six tables
  (`docs/specs/retirement-accounts.md` section 6, spec RA-1). Creating,
  editing or deleting a plan, or entering a year's figures, leaves every
  posted row, balance and holding as it was.
- **Mechanism.** The module imports no ledger writer and no transaction,
  split or holding entity, writes no ledger or balance entity through the
  entity API (it reads `Account` only to check a membership), and issues no
  `INSERT`, `UPDATE` or `DELETE` against a ledger table, its name quoted or
  not; `retirement-plans.guard.spec.ts` scans its sources for all four. The
  current year's projection (spec section 16) reads scheduled occurrences
  through `RetirementPlanProjectionsModule`
  (`backend/src/retirement-plan-projections/`), which imports the scheduled
  transactions module and exports only its own read, so the plans module
  never imports the module whose service posts occurrences. The same guard
  scans that directory (`projectionOffences`): the RA-1 bans hold there, it
  may take from `scheduled-transactions/` only the module (in its module
  file), `ScheduledOccurrenceService` and the schedule entity, and it calls
  no write method and issues no SQL write at all. A suggested amount is
  written by the client through the scheduled transactions route.
- **Status.** enforced.

### INV-RETIRE-002 -- a row counts once

- **Statement.** A ledger row counts in at most one plan, one contribution
  kind and one plan year (spec RA-2).
- **Mechanism.** An account is in one plan on any date: the plan write checks
  every membership's dates against the owner's other plans under the
  per-owner advisory lock (`lockRetirementPlans`) before its first write,
  and `retirement-plans.integration.spec.ts` commits only one of two
  concurrent plans naming one account. Kinds are tried in position order and
  the first match wins (`retirement-plan-rows.ts`, its unit spec). A row's
  plan year is `planYearOf` its date over windows that partition the calendar
  (INV-RETIRE-003).
- **Status.** enforced.

### INV-RETIRE-003 -- windows partition the calendar

- **Statement.** The window of plan year N runs from the day after the
  deadline of N-1 through the deadline of N, so a plan's windows never
  overlap and never leave a gap (spec RA-3).
- **Mechanism.** A window is derived from two consecutive deadlines
  (`windowOf`, `retirement-plan-window.ts`), never stored. A year write or a
  change of the plan's default deadline is refused unless every deadline is
  strictly later than the one before it (`findDeadlineOrderViolation`),
  checked under the plan row lock before the first write;
  `retirement-plan-window.spec.ts` and `retirement-plans.integration.spec.ts`.
- **Status.** enforced.

### INV-RETIRE-004 -- one function for a kind's rows

- **Statement.** The retirement plans page and the Tax Summary read a kind's
  rows for a year through one function and differ only in the currency they
  convert to (spec RA-4).
- **Mechanism.** `loadRetirementPlanRows` (`retirement-plan-rows.ts`) takes
  the currency its rate basis targets. The page's summary
  (`retirement-plan-summaries.ts`) and the Tax Summary
  (`loadRetirementPlanTaxRows`, `retirement-plan-tax.ts`) both read through
  it, with the same kinds in the same order (`planKindMatchers`) and the same
  windows (`planDeadlines`, `windowOf`);
  `tax-summary-retirement-plans.integration.spec.ts` compares the two figures
  for one year.
- **Status.** enforced.

### INV-RETIRE-005 -- a row a treated kind counts is in no category's tax figure

- **Statement.** A ledger row counted by a contribution kind that has a tax
  treatment is reported in the Tax Summary only by that kind, in the plan year
  whose window holds the row's date. Neither of its legs is in a category's
  figure, count or missing currency, in that tax year or any other (spec
  RA-5).
- **Mechanism.** Each plan row that is a transfer's leg names the ledger row
  or split line of its other leg (`RetirementPlanRow.otherLeg`). `loadRetirementPlanTaxRows`
  (`retirement-plan-tax.ts`) reads every plan that has a treated kind over its
  window, the tax year and the incoming-leg date of every transfer the
  category read returned, and answers the keys of both legs of each row a
  treated kind counted, whatever its plan year. `applyRetirementPlans`
  (`backend/src/built-in-reports/tax-summary-plans.ts`) drops those rows from
  the category read before `summarizeTaxRows` sees them. A row an untreated
  kind takes first stays with its category.
  `tax-summary-retirement-plans.integration.spec.ts` covers the three transfer
  shapes, a transfer out, an ordinary deposit and legs dated in two tax years;
  `retirement-plan-tax.spec.ts` and `tax-summary-plans.spec.ts` the keys and
  the counts.
- **Status.** enforced.

### INV-RETIRE-006 -- unknown is never zero or room

- **Statement.** No figure entered for the year, a gap in a `CUMULATIVE`
  limit's span, or a row with no rate into the plan's currency makes the
  figures it reaches `null` with the reason (`missingYears`,
  `missingCurrencies`) and the known part beside them; an empty window with
  everything known is a known zero, and a kind with nothing to match on reads
  `tracked: false` (spec RA-6, section 11).
- **Mechanism.** `retirement-plan-summary.ts` folds every figure through
  `FxAggregate` and reads room only from entered figures;
  `retirement-plan-summary.spec.ts` covers each case of spec section 11 and
  table D. The current year's projection (`retirement-plan-projection.ts`,
  spec section 16.4) folds the same way: an occurrence of unknown amount or a
  row with no rate withholds the projected figures it reaches and the
  suggestion, `retirement-plan-projection.spec.ts`.
- **Status.** enforced.

## Authentication and authorization

### INV-CLAIM-001 -- a claim token is consumed exactly once

```text
Statement           An emergency-access claim token may be consumed successfully
                    exactly once.
Source of truth     emergency_access_contacts.claim_token_used_at
Enforcement         A single conditional UPDATE consumes the token before any
                    credential is touched. emergency-access-claim.controller.ts
                    runs UPDATE ... SET claim_token_used_at = CURRENT_TIMESTAMP
                    WHERE claim_token_hash = $1 AND claim_token_used_at IS NULL
                    AND claim_token_expires_at >= CURRENT_TIMESTAMP RETURNING; a
                    zero-row result is a NotFoundException, so the loser of two
                    concurrent completes writes nothing and rewrites no password.
Concurrency scope   per token, per owner
Retry semantics     Safe: the second complete finds the token consumed and is
                    refused.
Failure response    the loser gets 404, having written nothing --
                    docs/financial-calculation-contract.md section 7.
Required tests      emergency-access-claim.controller.spec.ts asserts the loser (a
                    zero-row consume) is refused;
                    test/integration/emergency-access-claim-race.integration.spec.ts
                    races two completes of one link on two connections: one wins,
                    the other is a 404, and the password is the winner's.
Status              enforced
```

### INV-AUTH-001 -- refresh rotation

```text
Statement           A presented refresh token rotates once; presenting it again
                    revokes the family, except that the immediate predecessor of a
                    successor minted within the rotation grace is answered with an
                    access token only.
Source of truth     refresh_tokens.is_revoked, per family_id
Enforcement         TokenService.refreshTokens takes lockTokenFamily, then a
                    pessimistic write lock on the RefreshToken row by tokenHash.
                    A token already revoked is reuse: the family UPDATE commits and
                    the 401 is raised after withScopedDb resolves (a throw inside
                    the callback rolled the revocation back until A26-H01). The
                    expired-token mark and the inactive-user family revoke commit
                    the same way. The one exception is the grace
                    (TokenService.ROTATION_GRACE_SECONDS, 10 s): when the presented
                    token's replaced_by_hash names a successor that is still live
                    and whose created_at is inside the window, the answer is an
                    access token with no refresh token, nothing is revoked or
                    minted, and the controller leaves the refresh cookie the first
                    response set. A predecessor whose successor has itself rotated,
                    or one presented after the window, is reuse. The browser
                    client serializes refreshes across tabs with the Web Locks API
                    (frontend/src/lib/api.ts, monize-token-refresh), so the grace
                    is the fallback rather than the common path.
Concurrency scope   per token family
Retry semantics     A retried rotation of the same token inside the grace gets an
                    access token; outside it, it is reuse by design.
Crash semantics     A crash before commit leaves the presented token valid; a
                    crash after leaves the successor valid. Both are consistent.
Failure response    401 after the family revocation has committed.
Required tests      Real database: test/integration/refresh-reuse-revokes-family.integration.spec.ts
                    rotates and re-presents a token past the grace and after a
                    second rotation (family ends with zero live rows, successor
                    refused), the grace answer (no revocation, successor still
                    rotates), two concurrent refreshes of one token (exactly one
                    live successor), and the durable expired and inactive-user
                    branches. Unit (supporting): token.service.spec.ts records
                    whether each refusing transaction committed.
                    Still owed: a two-page Playwright test that both tabs stay
                    signed in when the access cookie expires (e2e/ has no fixture
                    that expires it).
Known limit         The nightly purge deletes revoked rows, so a token reused more
                    than a day after its rotation is "invalid", not "reused", and
                    revokes nothing (D-S03-04). Inside the grace a thief presenting
                    the predecessor is not detected; it receives one access token
                    and no refresh token.
Status              enforced
```

Recorded as enforced because the mechanism is real and a real-database test now
holds it. It was recorded as enforced before the reuse branch's revocation was
found to roll back with its own exception (A26-H01): the mock-based unit test
asserted the `update` call, which a rolled-back update also satisfies.

### INV-AUTH-004 -- a logout reports only what it achieved

```text
Statement           A logout that did not revoke the session must not be presented
                    to the user as a completed logout.
Source of truth     refresh_tokens.is_revoked for the family
Enforcement         The handler awaits the revoke before reporting success, and
                    the revoke is locked. auth.controller.ts logout awaits
                    revokeRefreshToken (under withSystemContext) before
                    clearAuthCookies and the success body, with no try/catch, so a
                    revoke failure propagates and is never presented as a completed
                    logout. The family revoke takes lockTokenFamily before its
                    UPDATE (token.service.ts revokeTokenFamily), so it is a real
                    protocol rather than the value's order-independence.
Concurrency scope   per token family
Retry semantics     Safe: setting is_revoked twice is a no-op.
Failure response    a failed revoke surfaces as an error, not a cleared session.
Required tests      Failpoint (the load-bearing kind per docs/verification-contract.md):
                    backend/test/integration/logout-revoke-failpoint.integration.spec.ts
                    forces the family-revocation write to fail with a BEFORE UPDATE
                    trigger and asserts the real revokeRefreshToken rejects and the
                    family stays live, with a control case proving the same call
                    revokes when nothing blocks it. Unit (supporting):
                    auth.controller.spec.ts asserts the controller propagates that
                    rejection without clearing cookies or emitting the success body.
                    Still owed: the user-visible E2E assertion.
Status              enforced
```

Split out from INV-AUTH-001 because the two are different properties that happen
to touch the same table. Rotation is about exactly-once; this is about truthful
reporting, and conflating them hid the fact that only the first has a mechanism.

### INV-AUTH-002 -- every failed login is counted

```text
Statement           A failed login attempt increments the counter the lockout
                    threshold reads.
Source of truth     users.failed_login_attempts
Enforcement         An atomic CTE increments in the database. recordFailedLogin
                    (auth/login-lockout.ts, called by AuthService) runs one UPDATE
                    users SET failed_login_attempts = failed_login_attempts + 1
                    with the lockout threshold folded into the same statement --
                    not a JavaScript read-modify-write across the bcrypt compare --
                    so two concurrent failures cannot lose an increment. The same
                    statement bounds the lock (30 minutes doubling per five
                    failures, at most 4 hours) and forgets the escalation once a
                    lock expired more than 24 hours ago, so a stranger who knows
                    the address cannot extend a lockout without limit. The count
                    is per account, not per IP, so guesses spread over many
                    addresses share one budget. Under a password lock, a browser
                    holding this account's login_device_* cookie (auth/login-
                    device.ts, #2181; HMAC over the account, its issue time and
                    the current password hash) goes on to the password check on
                    its own auth_attempt_counters budget, reserved before bcrypt
                    (CONC-010), and its failures do not feed this counter; past
                    that budget, or under a lock the 2FA budget set (marked by
                    the 2fa-lock counter), it is refused like any other. So
                    strangers cannot lock the owner out of a browser they already
                    use, and the owner's sign-in there does not clear their count.
                    A password reset (email, admin, owner of a delegate, emergency
                    claim) clears the counter and the lock, and revokes every such
                    cookie with the hash. The success path (other than through a
                    lock on a known device) resets the
                    counter and the lock in SQL and then writes only last_login
                    (AuthService.recordLastLogin); it used to save the entity read
                    before bcrypt, which wrote the old count back over the reset
                    (A26-M01, CONC-008).
Concurrency scope   per account
Failure response    the counter equals the number of failures; lockout is not
                    delayed.
Required tests      Two connections: test/integration/login-lockout.integration.spec.ts
                    runs N concurrent failures on two pools and asserts the counter
                    equals N, and proves the cap and the decay against real
                    PostgreSQL. test/integration/credential-writes-atomic.integration.spec.ts
                    drives AuthService.login with four prior failures (plain and
                    trusted-device 2FA) and asserts the counter is 0 and one later
                    failure does not lock; its #2181 block proves on real
                    PostgreSQL that a known device signs in through the lock
                    without clearing it, that 15 concurrent wrong guesses on one
                    cookie get exactly 10 password checks, and that a replaced
                    password revokes the cookie. Unit: login-lockout.spec.ts pins
                    the parameters; auth.service.spec.ts asserts the login emits
                    the single incrementing statement and, in "known login device
                    (#2181)", the unlocked, refused, spared, 2FA-lock and
                    spent-budget cases; login-device.spec.ts pins the cookie
                    binding and expiry; auth-email.service.spec.ts asserts a
                    reset clears the lock.
Status              enforced
```

### INV-AUTH-005 -- a replaced password ends every credential issued on the old one

```text
Statement           When a password is set because the old one may be known to
                    someone else (emailed reset, change from settings, admin reset,
                    an owner's reset of a delegate, emergency-access claim) or an
                    account is linked to an identity provider, no personal access
                    token, trusted device, refresh token or OAuth grant issued
                    before it keeps working. Minting a new PAT needs a step-up.
Source of truth     personal_access_tokens.is_revoked, trusted_devices,
                    refresh_tokens.is_revoked, the OAuth provider's payload store
Enforcement         backend/src/auth/credential-revocation.ts.
                    revokeStandingCredentials revokes PATs and deletes trusted
                    devices inside the password write's own withScopedDb
                    transaction, so a refused reset revokes nothing and a committed
                    one leaves neither live; on every path, the admin reset and
                    disable and the owner-of-delegate reset included (A26-L07).
                    After the commit, refresh sessions go through the converging
                    revocation under the family locks
                    (TokenService.revokeAllUserRefreshTokens, or
                    revokeRefreshSessionsAfterCommit where TokenService cannot be
                    injected: change password, admin reset, disable and delete,
                    owner-of-delegate reset); an in-transaction blanket UPDATE is
                    a first pass only, since it misses a successor a concurrent
                    rotation inserts after its snapshot (A26-M02, CONC-009).
                    revokeOAuthGrantsAfterCommit calls
                    OAuthProviderService.revokeAllForUser; a failure there is logged
                    at error with the account id and rethrown, never reported as a
                    clean reset. POST /auth/tokens carries
                    @RequireStepUp("personal-access-token") under StepUpGuard.
                    A replaced temporary password does not claim the login
                    either: the /register claim of a delegate-only login
                    (commitDelegateClaim, auth/delegate-claim.ts) writes in one
                    transaction that locks the login FOR NO KEY UPDATE,
                    re-verifies the proof against the locked row's hash when it
                    is not the one already checked, and writes only the claim's
                    columns (CONC-008); it used to save the snapshot it had
                    verified against, over a reset that committed in between.
                    That closes the order where the reset commits first. The
                    other order (the claim commits first, then a reset that
                    passed its "no other owner" check on an unlocked read saves
                    its snapshot over the claimed login) is closed only once
                    resetDelegatePassword decides and writes under the same
                    lock (PR #2877, INV-DELEGATION-001); until then the reset's
                    UPDATE waits for the claim's lock and then writes anyway.
Concurrency scope   per account
Failure response    a failed OAuth sweep after the commit surfaces as an error; the
                    password has changed and the log line names the account whose
                    grants need revoking by hand.
Required tests      Unit: auth-email.service.spec.ts, users.service.spec.ts,
                    admin.service.spec.ts, delegation.service.spec.ts,
                    emergency-access-claim.controller.spec.ts and auth.service.spec.ts
                    (confirmOidcLink) assert each path revokes PATs, trusted devices
                    and OAuth grants; credential-revocation.spec.ts covers the
                    helper's error path; pat.controller.spec.ts asserts the step-up
                    metadata. Real database:
                    test/integration/credential-writes-atomic.integration.spec.ts
                    forces a rotation to commit while each path's revoking UPDATE
                    waits on its row lock and asserts no refresh token is live
                    afterwards (change password, admin reset, admin disable,
                    owner-of-delegate reset), and installs a statement-level
                    BEFORE UPDATE trigger on personal_access_tokens to assert a
                    failed PAT revocation leaves the admin and delegate resets'
                    password, and the disable, unchanged.
                    test/integration/delegate-claim-reset-race.integration.spec.ts
                    commits an owner's reset between a delegate claim's password
                    check and its write, under the unprivileged role, and asserts
                    the claim with the old temporary password is refused and the
                    reset's hash stands. Still owed: a
                    real-database test that a PAT minted before a reset is refused
                    by the bearer guard after it.
Status              enforced
```

### INV-AUTH-006 -- a personal access token reaches only opted-in routes, with the scope the request needs

```text
Statement           A personal access token (`pat_...`, sent as
                    `Authorization: Bearer`) authenticates a REST request only on a
                    route that opted in with @AllowPat(), that asks for neither a
                    step-up (@RequireStepUp) nor a role (@Roles), and that is not
                    marked @NoPat(); and only when the token holds the scope the
                    request needs: `read` for GET, HEAD and OPTIONS, `write` for
                    every other method, except a non-GET handler marked
                    @PatScope("read"). `write` does not imply `read`. A route that
                    did not opt in is closed, so a new controller is session-only
                    until someone decides otherwise. A PAT always acts as its
                    owner, never as a delegate.
Source of truth     personal_access_tokens (hash, scopes, expires_at, is_revoked);
                    the @AllowPat / @NoPat / @PatScope metadata on each controller
Enforcement         backend/src/auth/guards/pat-access.guard.ts. PatAccessGuard is
                    global (APP_GUARD, registered from AuthModule). For a PAT bearer
                    it applies the route policy from metadata alone (403, before
                    any lookup), validates the token (PatService.validateToken:
                    401 when invalid, expired or revoked), then checks the scope
                    (403, hasApiScope, exact membership), and only then records
                    the token in a WeakMap (admitPat).
                    JwtStrategy.authenticate authenticates a PAT only from that
                    record (admittedPatOf), never from a fresh validation and never
                    from a cookie: a `pat_` bearer with no record fails with 401.
                    CsrfGuard skips the double-submit check for a PAT bearer, which
                    is safe only because patBearerOf
                    (backend/src/auth/pat-access/pat-bearer.ts) is the one
                    predicate PatAccessGuard, JwtStrategy and CsrfGuard all call.
                    The MCP transport is @PatSelfAuthenticated() and checks scope
                    per tool; a controller that authenticates nobody (health,
                    OAuth discovery) is @PatIgnored(). RequestContextInterceptor does not touch
                    users.last_activity_at for a PAT request, so a script cannot
                    hold off the emergency-access timer. The reviewed list of open
                    controllers (46) and of @PatScope("read") handlers is held in
                    pat-access.routes.guard.spec.ts, so opening a controller or
                    declaring a POST a pure read is an edit to that list in the
                    same PR.
Concurrency scope   per request
Failure response    401 for an invalid, expired or revoked token; 403 for a closed
                    route or a missing scope. The only write is the token's own
                    last_used_at, at most once a minute, once it has validated.
Required tests      Unit: pat-access.guard.spec.ts (route policy, scope matrix,
                    closed route refused before any lookup), pat-access.routes.guard.spec.ts (scans the
                    source: the open controllers and the @PatScope("read") counts
                    are exactly the reviewed lists, @AllowPat() sits only on a
                    class, and the session-only directories (admin, auth,
                    backup, delegation, emergency-access, mcp, oauth, push,
                    users) carry no PAT decorator), pat-bearer.spec.ts (the shared predicate and the
                    WeakMap record), jwt.strategy.spec.ts (a PAT authenticates only
                    from the guard's record, never falls through to the cookie),
                    csrf.guard.spec.ts (a PAT bearer skips the CSRF check). Still
                    owed: there is no real-HTTP or integration test that sends a
                    PAT through the full global guard chain to a real controller.
Status              enforced
```

### INV-AUTH-003 -- a destructive OIDC action needs a real round trip

```text
Statement           Restore, delete-account, delete-data and step-up on an OIDC
                    account require a signed proof of a fresh identity-provider
                    authentication, bound to the user and the action, single-use
                    and short-lived.
Source of truth     the identity provider
Enforcement         A signed, single-use, short-lived reauth artifact bound to
                    the user and action. OidcReauthService.issue mints an HS256
                    JWT bound to sub + purpose + jti with a 5-minute TTL;
                    consume verifies signature, type, subject, action and exp,
                    then claimJti runs INSERT ... ON CONFLICT (jti) DO NOTHING
                    RETURNING (single-use across replicas), and isFreshAuthentication
                    requires a real IdP round trip via auth_time. Step-up's
                    client-asserted boolean is gone (step-up.service.ts calls
                    oidcReauth.consume). Wired into destructive routes
                    (users.service.ts, backup-restore.service.ts).
Concurrency scope   per user, per action
Failure response    401 until a valid, unspent, unexpired proof is presented.
Required tests      Present: OidcReauthService specs cover forge/replay/expiry and
                    the single-use jti claim.
Status              enforced
```

The old sentinel string 'oidc-session-confirmed' survives only in comments and
superseded tests; `docs/verification-contract.md` section 5 (known-wrong tests)
covers retiring those.

### INV-ACTIVITY-001 -- activity is attributed to whoever acted

```text
Statement           users.last_activity_at records the authenticated user who
                    made the request, never the user they are acting as.
Source of truth     the authenticated principal (req.user.realUserId)
Enforcement         The interceptor stamps the authenticated identity.
                    request-context.interceptor.ts calls
                    touchLastActivity(realUserId), where realUserId =
                    user?.realUserId ?? userId, and the write targets
                    { id: realUserId } -- so a delegate acting on an owner's data
                    stamps the delegate's row, not the owner's.
Concurrency scope   per user
Failure response    --
Required tests      Present: request-context.interceptor.spec.ts asserts the
                    update targets the delegate's id while acting, leaving the
                    owner's row untouched.
Status              enforced
```

This is not a cosmetic attribution bug. Emergency-access eligibility is computed
from `lastActivityAt` -- the whole feature is "the owner has not been seen for N
days". A delegate with routine access keeps resetting that clock, so the grant
that is supposed to fire never does, and the safeguard fails silently in the
direction that withholds access from the people it exists for.

### INV-PROFILE-001 -- a profile response is an allowlist

```text
Statement           Every user-profile response is built by naming the fields to
                    include, never by removing the fields to hide.
Source of truth     the User entity
Enforcement         An allowlist, not a removal list. users/user-profile.ts
                    builds every profile response by copying only PROFILE_FIELDS
                    (typed `satisfies readonly (keyof User)[]`); a new column is
                    absent by default until someone names it there.
                    toDelegatedUserProfile additionally drops the owner's
                    credential-state fields for an acting delegate.
Concurrency scope   per user, and per delegate
Failure response    --
Required tests      Present: users/user-profile.spec.ts proves the allowlist is
                    exact, drops every @Exclude() column (read off
                    class-transformer metadata via user-profile.test-util.ts's
                    fullyPopulatedUser with LEAK- sentinels), and source-scans
                    src/ for a removal-list sanitizer anywhere.
Status              enforced
```

A removal list would be wrong structurally: the default for a new column is
"exposed", so the defect could be introduced by a change that never touches this
file, and the route is delegate-accessible so the leak would cross users. The
allowlist inverts that default.

### INV-DISPLAY-001 -- a figure is rendered in the reader's number locale

```text
Statement           Any number addressed to a PERSON -- money, a percentage, a
                    share count, a price, a plain count -- is rendered in that
                    person's effective number locale, on every surface that shows
                    it: the app, a PDF or CSV export, an email, a notification, a
                    generated report note. The effective locale is one
                    resolution, shared by both layers: an explicit
                    `user_preferences.numberFormat` wins; `"browser"` falls back
                    to `user_preferences.language`; a language that is not a real
                    Intl tag (`browser`, the `xx` pseudo-locale) falls through --
                    to the browser on the client, which has one, and to
                    DEFAULT_LOCALE on the server, which does not.
                    A fixed locale is permitted only where the output is read by
                    a MACHINE and the contract is documented: an LLM prompt, and
                    the English fallback string stored on a row whose client
                    composes its own copy from the structured payload beside it.
                    "It is already localized" is not a defence for
                    `toLocaleString()`: that follows the browser, and an explicit
                    numberFormat exists to override the browser -- a reader on
                    en-US hardware who chose pl-PL still gets `12,345`.
Source of truth     frontend/src/hooks/useNumberFormat.ts getEffectiveLocale;
                    backend/src/common/number-locale.util.ts resolveNumberLocale
Enforcement         Client: every figure goes through useNumberFormat(); a pure
                    module takes its NumberFormatters as an argument.
                    frontend/src/test/number-locale.guard.test.ts scans src/ for
                    four fingerprints -- a UI file importing the raw
                    formatCurrency/formatShareQuantity from @/lib/format, a
                    numeric toLocaleString(), a literal '%' beside an
                    interpolation, and an Intl.NumberFormat built on 'en-US' or
                    on `undefined` (the browser, which an explicit preference
                    exists to override) -- with a classified allowlist and a
                    comment stripper so the prose that has to NAME the banned
                    patterns does not trip its own scan.
                    A fifth scan fails a `.toFixed(` in UI code (components,
                    app, hooks): a classified list names the machine-read sites
                    (CSV rows, an API fraction string, a numeric table value)
                    and a shrink-only baseline names the readouts not yet
                    migrated, each with an exact count, so a new site and a
                    stale entry both fail. ui-conventions.test.ts fails a UI
                    import of the removed English-only formatRelativeTime, or
                    its return to lib/format.ts (use useRelativeTime). The PDF header's generation time is
                    formatted by the reader's date, time and timezone
                    preferences and labelled from the catalog (pdf-export.ts).
                    The percentage scan is keyed on the literal '%' rather than
                    on `toFixed`: written from the diff it matched only the
                    shapes the migration had just removed and reported clean over
                    fourteen survivors, because the codebase's commonest shape
                    (`{percentage}%`) names no formatter at all.
                    Server: numberFormatterFor(numberFormat, language) built from
                    the recipient's preference row, passed into the email
                    templates, the budget-alert and bill-due message builders,
                    the portfolio-movement push body, the anomaly-report
                    descriptions and the monthly-comparison notes.
                    notificationEmailCopy takes the pair through
                    NotificationCopyOptions.numberFormat, so the immediate
                    dispatch, the admin system alerts and the budget digests all
                    compose their figures from it; resolveUserEmailFormats
                    answers the language and the number format from the ONE
                    preferences read resolveUserEmailLocale already made, since
                    two readers of that row are two chances for the language
                    precedence to be spelled differently. The DATE in that copy
                    stays on the language: which language a month is spelled in
                    is not the number preference.
                    A producer that stores an English fallback a person can
                    still be shown formats the figure inside it the same way --
                    budgets.service.ts for BILL_DUE and
                    security-price-alert.service.ts for the price movement,
                    because notificationEmailCopy falls back WHOLE to that
                    stored pair for a row it cannot rebuild and an email then
                    renders it to the recipient.
                    A message CATALOG is the exception and carries its own list
                    in the guard: notification-email-messages.ts holds
                    '{{ percent }}%' as translatable source whose figure arrives
                    already formatted, and whose sign each locale places for
                    itself -- exempt because there is nothing there to route
                    through a locale, which is a different claim from "only a
                    machine reads this", and checked by asserting the file still
                    formats nothing.
                    backend/src/common/number-locale.guard.spec.ts holds the
                    classification of every caller of the en-US helpers (each
                    with the reason its output is not addressed to a person),
                    fails on a second hardcoded en-US formatter in src/, and runs
                    the same literal-'%' scan over the server -- excluding CSS
                    lengths, SQL LIKE wildcards and logger arguments, the last by
                    blanking whole logger CALLS, since a multi-line log message
                    puts the '%' nowhere near the logger call that names it.
Concurrency scope   per reader
Failure response    An unknown currency code costs the SYMBOL and keeps the
                    reader's separators.
                    A stored preference Intl cannot use at all is a different
                    case and is resolved BEFORE any formatter is built: `en_US`,
                    the underscore form, makes Intl.NumberFormat throw RangeError,
                    and nothing validated the column. The server falls back to
                    DEFAULT_LOCALE, the client to the browser (which is what an
                    absent preference already means). Catching the throw at the
                    call site is not enough and was the first fix's mistake: its
                    fallback rebuilt Intl from the same locale and threw too,
                    which 500'd a report and silently stopped that user's bill
                    reminders and budget alerts. IsNumberLocale on the DTO stops
                    new such values; the two fallbacks cover rows already stored.
Required tests      Present: useNumberFormat.test.ts (share quantity at 8dp under
                    pl-PL and en-US, tiny residual preserved, -0 normalized;
                    formatPercentTrimmed keeping 80 / 80.5 / 80.55 as they are;
                    an unusable stored locale rendering rather than throwing);
                    is-number-locale.validator.spec.ts;
                    SecurityList.test.tsx "number locale" (the reported screen,
                    under pl-PL, en-US chosen while the UI is Polish, browser
                    fallback, and one case where the preference deliberately
                    disagrees with the host locale); number-locale.guard.spec.ts
                    (the resolver's truth table and pl-PL/en-US rendering);
                    email-templates.spec.ts "recipient number locale" (a Polish
                    bill reminder);
                    resolve-user-email-locale.spec.ts (the number format
                    surviving a language that falls back, and the 'browser'
                    sentinel returned as stored rather than resolved);
                    notification-email-copy.spec.ts (an explicit numberFormat
                    beating the language, with the DATE staying on the language);
                    notification-dispatch.service.spec.ts (the same pair
                    DISAGREEING, end to end through sendEmail);
                    security-price-alert.service.spec.ts (the stored English
                    fallback's percentage, and the DTO refusing a precision the
                    form cannot round-trip).
                    A test whose two preferences AGREE cannot see this invariant
                    at all: with language pl and no numberFormat, dropping the
                    number preference anywhere in the chain still renders Polish.
                    Make them disagree. And a component test must not build its
                    expectation with the same helper the component renders
                    through -- SecurityList.test.tsx did, which is why the defect
                    shipped green.
Status              partial: the toFixed baseline in number-locale.guard.test.ts
                    still lists readouts in SavingsRateReport,
                    MonteCarloReport, CurrencyExposureReport, LoanSummaryCards,
                    CurrencyList and InvestmentTransactionListParts.
```

The number locale is a SEPARATE preference from the language, and that is the
part a mechanical fix gets wrong twice over. Replacing a hardcoded `en-US` with
`toLocaleString()` looks like a migration and is not -- it swaps one wrong locale
for another, and the new one happens to be right on the developer's machine.
Localizing the figure while leaving the sentence in English is right in one place
and wrong in another: it is right inside a stored English FALLBACK a client
overrides, and wrong as a substitute for putting the copy in a catalogue. Both
halves are decided per surface, and the classification is what the guard holds.

### INV-DISPLAY-002 -- a partial figure is relabelled where it is shown

```text
Statement           A figure shown under a total's caption -- net worth, total
                    assets and liabilities, a portfolio's or an account's market
                    value, a report's headline -- is either complete or marked as
                    the subtotal it is, on every surface that shows it: the app,
                    a PDF or CSV export, the assistant's summary line and the MCP
                    payload. A response carries one flag per cause (fxComplete,
                    pricesComplete) and one valuationComplete meaning every
                    component of every total is known. A scalar total is null
                    while a component is unknown, with the partial sum in its own
                    known* field and the missing pairs and securities named. A
                    series point keeps its numeric subtotal beside its flags
                    (stage 1 of docs/specs/fx-conversion-completeness.md), and a
                    consumer plots an incomplete point as null and never ranks it
                    as a period's high or low. The client reads each flag as
                    `=== false` (absent is no information) from the same
                    aggregate that produced the number on screen.
Source of truth     backend/src/accounts/accounts.service.ts NetWorthTotals
                    (getSummary, getLlmAccounts and through them the MCP
                    financial-summary resource and both list_accounts tools);
                    NetWorthService.getLatestNetWorth and getMonthlyNetWorth
                    (fxComplete, assetsFxComplete, liabilitiesFxComplete);
                    PortfolioService.getAccountMarketValues (AccountMarketValue)
                    and the intraday point and response flags;
                    MonthlyComparisonService.buildNetWorth. On the client
                    PartialTotal, UnknownAmount and PartialDataNotice, with
                    lib/net-worth-completeness.ts and lib/logical-accounts.ts
                    holdingsValuationIncomplete as the shared predicates.
Enforcement         Server: accounts.service.spec.ts, portfolio.service.spec.ts,
                    net-worth.service.spec.ts, monthly-comparison.service.spec.ts,
                    tool-executor.service.spec.ts and
                    test/integration/net-worth-completeness.integration.spec.ts
                    (a USD account of 1,000 beside 1,000,000 of a currency with
                    no rate: netWorth null, knownNetWorthSubtotal 1000, the pair
                    named, on the summary and the LLM shape). Client: one
                    component case per surface fed a partial month, a partial
                    account or an incomplete point (NetWorthReport, NetWorthChart,
                    AssetsVsLiabilities, the accounts page, AccountList,
                    logical-accounts, MonthlyComparisonReport, the portfolio
                    widget and charts, the report exports).
Status              partial
```

Partial, and why. The monthly snapshot (`monthly_account_balances`) stores one
converted figure per account and month, so a past month's `fxComplete` cannot
see an unpriced position or a gap between a security's currency and its
account's; the latest month is qualified from the live per-account valuation,
earlier months are not, and closing that needs a completeness column and a
migration (`docs/specs/fx-conversion-completeness.md` section 5). The
look-through and allocation totals (`sector-weighting.service.ts`) carry no
flags yet. Series values stay numeric subtotals until stage 2 of the FX spec.

### INV-MCP-001 -- identity comes from the credential on the request

```text
Statement           An MCP request is served as the user of the credential
                    presented ON THAT REQUEST, with that credential's current
                    scopes. No tool reads identity from a session, from tool
                    arguments, or from anywhere else. A 2025-era session is
                    additionally bound to the credential that opened it.
Source of truth     backend/src/mcp/mcp-context.ts resolveUserContext
Enforcement         mcp-http.controller.ts authorize() runs validatePat per
                    request and attaches the result as the SDK AuthInfo; a
                    handler reads it through resolveUserContext(ctx), which
                    validates the shape rather than trusting it. A credential
                    that cannot be identified (an OAuth grant with no id) is
                    refused 403 rather than served, because it can be bound to
                    nothing. On the 2025-era path authorizeExistingSession also
                    refuses with 403 unless the session's credentialId matches
                    the presented one (not just the userId), which is what stops
                    a read-only token inheriting a write session's scopes. A
                    revoked token 401s immediately rather than at session TTL.
                    The 2026-07-28 revision has no session at all, so the
                    per-request rule is the whole rule there.
Concurrency scope   per request; additionally per session on the 2025-era path
Failure response    401 for an unknown credential; 403 for one that cannot be
                    identified or does not match its session.
Required tests      Present: mcp-context.spec.ts covers the AuthInfo round trip,
                    the unbindable credential, and a malformed authInfo refusing
                    rather than resolving a partial user. mcp-http.controller.spec.ts
                    covers the 403 credential-mismatch and session/user-mismatch
                    cases, and asserts a 2026-07-28 request is served with its
                    own authInfo and touches no session. mcp-eras.spec.ts drives
                    both revisions against the real SDK and asserts the tool
                    resolves the caller from the request.
Status              enforced
```

### INV-MCP-002 -- an MCP request is answered by the MCP transport

```text
Statement           A request addressed to the MCP server is answered by the MCP
                    transport or refused by it. The Next.js application shell
                    never answers one, so an unauthenticated probe receives the
                    transport's own 401 rather than a page.
Source of truth     frontend/src/proxy.ts isRootMcpRequest
Enforcement         The proxy forwards a request to "/" to /api/v1/mcp when it
                    carries an event-stream Accept, an Authorization: Bearer
                    header, Mcp-Session-Id, MCP-Protocol-Version, Mcp-Method or
                    Mcp-Name. Before the bearer clause a probe carrying only a
                    bad token matched nothing, fell through to the app, and was
                    answered 307 -> 200 -- indistinguishable from a server
                    accepting an invalid token. mcp-http.controller.ts
                    validatePat refuses every malformed or unknown bearer with a
                    401 plus the RFC 9728 WWW-Authenticate header.
Failure response    401 from the MCP endpoint, naming resource_metadata.
Required tests      Present: proxy.test.ts covers the bearer probe (asserting the
                    401 reaches the caller), the case-insensitive scheme, the
                    Mcp-Method header, and that a cookie-authenticated browser
                    navigation still redirects to /login. Both bearer cases were
                    confirmed to fail without the clause.
                    mcp-http.controller.spec.ts covers nine malformed and unknown
                    Authorization shapes across POST, GET and DELETE.
Status              enforced
```

### INV-MCP-003 -- a write confirmation is bound to one credential and one change

```text
Statement           A confirmation a user gave authorizes exactly the change
                    they were shown, asked of exactly the credential that was
                    asked. It cannot be replayed by another caller, against
                    another tool, or re-aimed at a different change. It is
                    deliberately NOT single-use: the same seal and answer, from
                    the same credential against the same tool inside the TTL,
                    commits again -- the answer is client-asserted on this
                    revision, so a client able to replay one could equally have
                    fabricated it, and the seal bounds who and what rather than
                    how many times.
Source of truth     backend/src/mcp/mcp-request-state.ts,
                    backend/src/mcp/mcp-confirm.ts
Enforcement         On the 2026-07-28 revision the confirmation spans two calls
                    and the server holds nothing between them, so what carries
                    it is a signed requestState (HMAC-SHA256, ten-minute TTL)
                    bound to the request's credential and method. The SDK seam
                    verifies it BEFORE any handler runs and refuses a bad,
                    expired or foreign one with -32602. The seal also carries a
                    fingerprint of the items the user was shown; the round that
                    writes recomputes it from what it re-derived and throws
                    ConfirmMismatchError on any difference, so a retry that
                    resolved a name to another row or altered an amount writes
                    nothing. What is fingerprinted is the change and not the
                    round it was built in: roundStableAction (mcp-confirm.ts)
                    drops the fields the builder mints per build -- actionId and
                    expiresAt, named once by AI_ACTION_ENVELOPE_FIELDS beside
                    the descriptor and typed so the compiler refuses a new one
                    off the list, plus an attachment's parking slot, whose file
                    stays identified by sha256/filename/contentType/byteSize.
                    Hashing the descriptor raw makes every fingerprint unique
                    and refuses every confirmed write. The payload is signed,
                    not encrypted, so it holds the fingerprint and nothing else.
Concurrency scope   per confirmation flow
Failure response    -32602 from the seam for a bad seal; a tool error naming the
                    mismatch, with no write, for a re-aimed retry.
Required tests      Present: mcp-confirm.spec.ts covers the ask/answer matrix, a
                    fingerprint mismatch, a key-set mismatch, and a seal
                    replayed under another credential or another method, and
                    drives the REAL AiActionBuilderService twice to assert the
                    fingerprint holds across rounds while still separating two
                    different changes (a double that returns one frozen object
                    agrees with itself whatever is hashed, which is how the
                    unstable fingerprint shipped green).
                    transactions.tool.spec.ts drives both rounds of a real write
                    through a builder double that mints a fresh envelope per
                    call, as the real one does.
                    mcp-migration.guard.spec.ts asserts the sealed payload
                    carries nothing but the fingerprint, that the fingerprint is
                    taken over the round-stable projection, and that no tool
                    maps its own confirmation cards.
Status              enforced
```

### INV-MCP-004 -- a write happens only on the round a human answered

```text
Statement           A write reaches the database only after a user's answer is
                    read. An unanswered, declined or cancelled confirmation
                    writes nothing, on either protocol revision.
Source of truth     backend/src/mcp/mcp-confirm.ts
Enforcement         On 2026-07-28 the first round RETURNS the question
                    (resultType input_required) and writes nothing; only the
                    round carrying inputResponses can write, and anything that
                    is not an accepted elicitation -- declined, cancelled,
                    missing, dropped, or a response of another kind -- is read
                    as "declined". A client that fulfils nothing never calls
                    back, so nothing is written. On a 2025-era connection the
                    server waits for the dialog and refuses on any answer that
                    is not an accept, except where the client demonstrably
                    cannot show one ("unsupported"), where the client's own
                    per-tool approval prompt is the consent step -- for a
                    single create or edit only (INV-MCP-005).
Concurrency scope   per tool call
Failure response    A tool error naming the refusal; no write.
Required tests      Present: mcp-confirm.spec.ts covers every non-accept answer.
                    mcp-eras.spec.ts drives a real 2026-07-28 client that
                    accepts, declines, and never answers, asserting the write
                    happened only in the first case. The write-tool specs cover
                    the same on both rounds.
Status              enforced
```

### INV-MCP-005 -- an unanswered confirmation never deletes or writes in bulk

```text
Statement           When no confirmation dialog reached a human ("unsupported":
                    a client that declared no elicitation, or whose dialog was
                    never answered: a timeout or a closed connection),
                    nothing is deleted and no more than one action card is
                    written; every such round leaves a log line
                    that separates it from a write a person approved. This
                    protects users of clients that cannot show a dialog; it is
                    not a defence against a stolen bearer, whose caller answers
                    its own dialog (that is the credential layer's job).
Source of truth     backend/src/mcp/mcp-confirm.ts
Enforcement         confirmWriteMany, the only confirmation door, applies
                    applyUnconfirmedPolicy to every round on both revisions
                    before returning to the tool: needsHumanAnswer (fails closed:
                    more than one action card, an action that is missing, has
                    no string type or has an unknown type, any delete_* action
                    or merge_payee (a merge deletes the payee merged away;
                    `deletesRecords`), a payee edit or batch row carrying
                    applyCategoryToTransactions (a backfill recategorizes
                    many rows; `recategorizesRows`), or a batch_actions,
                    create_transactions, create_investment_transactions or
                    run_transaction_rule card; the first three holding exactly
                    one row and not deleting count as a single write) throws
                    ConfirmRequiredError, which safeToolError returns as a
                    refusal before the tool writes. A dialog that times out or
                    loses its connection in a round that needs a human throws
                    ConfirmNotAnsweredError instead, without marking the
                    session silent; for a single write it marks the session
                    "unanswered" and the write proceeds. Each unconfirmed round logs a Logger.warn line
                    "mcp-unconfirmed-write outcome=refused|allowed" with the
                    user, the credential and the action types.
Concurrency scope   per tool call
Failure response    A tool error telling the user to approve the change in the
                    Monize web chat, the app, or a client that shows dialogs
                    (ConfirmRequiredError), or that the confirmation was not
                    answered in time and the change can be made again or in the
                    Monize web chat or Monize itself (ConfirmNotAnsweredError);
                    no write.
Required tests      Present: mcp-confirm.spec.ts covers a delete, a bulk card and
                    a multi-item round with no elicitation and with an
                    unanswered one, a single create still allowed, and the log
                    line; transactions.tool.spec.ts drives the reported
                    raw-client delete and asserts nothing is removed.
Status              partial -- a single create or edit still proceeds on the
                    client's own approval prompt, and the record is an operator
                    log line, not something the user sees: no notification is
                    raised for a credential's first unconfirmed write.
```

### INV-CURRENCY-001 -- shared currency deletion

```text
Statement           A shared currency row is deleted only by its creator, and only
                    when a global reference count -- covering every foreign key in
                    the schema -- is zero, decided under a lock in the deleting
                    transaction.
Source of truth     currencies, and every table referencing currency_code
Enforcement         Creator-only, on a genuinely global count, under a lock.
                    CurrenciesService.removeWithin gates the currency-row delete on
                    createdByUserId === userId (a non-creator deactivates their own
                    preference but never takes the shared row), locks the currency
                    row with SELECT ... FOR UPDATE, and asks the SECURITY DEFINER
                    function currency_code_in_use_globally (migration 137) which
                    covers every FK including budgets and both exchange_rates
                    columns -- not the caller's tenant-scoped count.
                    No system row is created active, the bootstrap default and
                    the bond catalog's included, and none the user did not add
                    is listed to them. No user action creates a currency
                    offered to every user:
                    a request path calls ensureCurrencyForUser, which writes a
                    known ISO code as an inactive reference row and any other
                    code as the user's own, and activates only that user's
                    user_currency_preferences row; it runs inside the
                    transaction that writes the reference, before it (the
                    non-deferrable user_preferences.default_currency FK). A
                    user's self-delete locks the currencies they created and
                    removes the unreferenced ones after the user row goes; the
                    trigger currencies_creator_cleared_deactivate (migration
                    20261022133443) deactivates every currency whose creator is
                    cleared, on every deletion path (A26-M17, A26-M25).
Concurrency scope   global -- cross-tenant
Failure response    non-creator deactivates without deleting; 409 while referenced.
Required tests      Present: currency-references.spec.ts derives the reference list
                    from schema.sql in both directions so a new FK cannot be
                    forgotten; currencies.service.spec.ts asserts a non-creator's
                    remove deletes only the preference and never the currency row.
                    A two-connection delete-versus-use test is still owed.
                    currency-ownership.integration.spec.ts: a first default of
                    PLN saves on a fresh instance and is offered to nobody else;
                    a new user is listed only the default they chose, never the
                    inactive bootstrap USD or a bond program's PLN (#2186);
                    a non-ISO code is its user's own; deleting the creator
                    removes an unreferenced custom currency and deactivates a
                    referenced one, also on a direct DELETE FROM users.
Status              partial -- rows written before migration 20261022133443 are
                    not repaired: an active system currency an earlier import,
                    preference or deletion created stays offered to every user,
                    and the admin delete path (admin.service.ts) deactivates a
                    deleted user's currencies but does not remove the
                    unreferenced ones.
```

The global count is a SECURITY DEFINER function precisely so that under
`RLS_MODE=enforce` it does not degrade to a tenant-scoped count that sees only the
caller's rows and reports zero for another user's references.

## External effects

### INV-ATTACHMENT-001 -- metadata resolves to committed bytes

```text
Statement           Attachment metadata that a user can see resolves to bytes
                    that are durably present, and no bytes exist without
                    metadata.
Enforcement         Ordered so a failure leaves recoverable bytes, never a row
                    promising absent bytes. attachments.service.ts commits an
                    upload-intent tombstone on its own connection before the put,
                    compensates on rollback (storage.delete + clear the intent),
                    and distinguishes the database provider's joint commit from
                    external providers via objectWritten. A reconciliation job
                    exists: attachment-orphan-sweeper.service.ts (hourly, under
                    withSystemContext) claims tombstones and deletes leased-past
                    orphaned bytes. Local writes are crash-atomic
                    (local-storage.provider.ts writeFileAtomic). A restore
                    stages its objects under the same protocol
                    (backup-attachment-transfer.service.ts: an intent with a
                    two-hour lease before each put, cleared in the restore
                    transaction, kept when a discard's delete fails; A26-L10;
                    backup-restore-staging.integration.spec.ts). "No bytes without
                    metadata" holds eventually rather than instantaneously, which
                    is what the invariant asks.
Concurrency scope   per attachment
Retry semantics     Deletes are idempotent on a missing key; a failed create's
                    bytes are swept.
Crash semantics     A transient orphan on rollback is durably recoverable by the
                    sweeper, not silent.
Status              enforced
```

### INV-ATTACHMENT-002 -- a scan pair is one attachment

```text
Statement           A scanned document and the unprocessed photo it came from
                    are one attachment to every reader: one row in the list,
                    one against the per-transaction cap, one in the register's
                    attachment count, one in the has-attachments filter. They
                    are written together or not at all, and deleting the
                    visible one deletes the original.
Enforcement         `transaction_attachments.original_of_attachment_id` is set
                    on the ORIGINAL and points at the visible row, so "a
                    visible attachment" is `IS NULL` on that column -- written
                    once in `backend/src/attachments/primary-attachment.util.ts`
                    and used by all four readers, with
                    `primary-attachment.guard.spec.ts` failing a second copy.
                    The link carries ON DELETE CASCADE and a partial unique
                    index (at most one original per attachment); a CHECK stops
                    a row being its own original. Both rows and both objects
                    are written inside one `withScopedDb`, the visible row
                    first because the foreign key is immediate, each object
                    behind its own upload intent so INV-ATTACHMENT-001 holds
                    per object. `remove` deletes both and returns both storage
                    keys, so the bytes are swept immediately rather than by the
                    hourly pass.
Concurrency scope   per transaction (the cap is counted under its row lock)
Retry semantics     A failed pair leaves neither row; the compensation deletes
                    whichever objects were written, and any it cannot reach are
                    swept from their intents.
Crash semantics     A crash between the two writes rolls both back; the
                    intents outlive the process, so neither object is orphaned
                    undiscoverably.
Status              enforced
```

### INV-ATTACHMENT-003 -- the row says which backend, and a switch is a move

```text
Statement           An attachment's bytes are read from the backend its own row
                    names, whatever ATTACHMENT_STORAGE_PROVIDER now says, and a
                    change to that setting relocates every attachment into the new
                    backend without a window in which one is unreadable. A row is
                    never flipped to a backend that does not yet hold a verified
                    copy of its bytes.
Enforcement         Reads go through AttachmentStorageRegistry (resolve/require on
                    row.storage_provider), so the bound provider is consulted only
                    for where NEW bytes go; an unaddressable backend is a
                    ServiceUnavailableException naming it, never a 404, and the
                    preview renders that state as "intact, not servable from here"
                    rather than offering a download that fails identically
                    (isStoreUnreachable).
                    AttachmentStorageMigrator (onApplicationBootstrap, plus hourly
                    at :50) does the move per attachment inside one transaction:
                    SELECT ... FOR UPDATE, check the source bytes against the row's
                    byte_size/sha256, save to the destination, read the copy back
                    and check it again, flip storage_provider, retire the source
                    (tombstone for local/s3, transactional blob DELETE for
                    database). The destination write is preceded by an upload intent
                    and the intent is cleared inside the flip, fenced on swept_at
                    (the create path's protocol). The source object is deleted after
                    the commit, through AttachmentOrphanSweeper.sweepKey, which
                    sweeps each addressable backend and refuses any key a live
                    transaction_attachments row still points at.
Concurrency scope   per attachment (the row lock), with a deployment-wide lease
                    (FetchSyncService "attachment-relocation") as a cost control
                    only
Retry semantics     Every refusal is before the destination write, so a failed row
                    is unchanged and the next hourly pass retries it. A lost lease,
                    an expired one and a duplicate pass all converge: the key is the
                    attachment id, so a repeated copy writes identical bytes and the
                    locked re-read lets only one flip happen.
Crash semantics     Before the commit: bytes in the destination that nothing
                    references, enumerable from the intent. After it: the source
                    object survives under its tombstone until a sweep takes it.
                    Neither state makes an attachment unreadable, because the row
                    points at whichever copy is intact.
Status              enforced
```

### INV-SHARE-001 -- a shared file uses the doors that already existed

```text
Statement           A file shared into the installed PWA from the OS share sheet
                    reaches the server only through an endpoint that already
                    existed, under the same authentication, CSRF, magic-byte
                    sniffing and size rules as a file the user picked. No
                    unauthenticated, unvalidated bytes are stored server-side on
                    the share target's behalf.
Enforcement         No backend route was added. The review screen uploads through
                    `attachmentsApi.upload` and the import wizard through its own
                    parse endpoints, both behind `AuthGuard('jwt')` and the CSRF
                    double-submit cookie. The worker answers the manifest's POST
                    itself and stashes the files in its own Cache API store, so
                    on that path the request never leaves the device. When no
                    worker is controlling the POST reaches `frontend/src/proxy.ts`,
                    which redirects 303 before its auth check and without
                    touching the body -- asserted behaviourally (`request.bodyUsed`
                    stays false and `fetch` is never called) and structurally by
                    a source scan holding the share branch ahead of any code that
                    consumes a body.
Concurrency scope   per share
Retry semantics     Uploads are the attachment path's, so INV-ATTACHMENT-001
                    governs them; re-sharing mints a new bundle rather than
                    reusing one.
Crash semantics     A share interrupted before its index is written leaves
                    unreferenced bytes in the device's own cache, swept by the
                    next purge. Nothing server-side is touched.
Status              enforced
```

### INV-SHARE-002 -- a share is reviewed, never applied

```text
Statement           Nothing is imported, attached or saved as a consequence of a
                    share arriving. Every write happens on a screen that shows
                    what will happen, after the user presses the control that
                    does it.
Enforcement         The worker's only action is to stash and redirect. `/share`
                    has no auto-advance for any bundle, single-file included:
                    the three destinations are the existing transaction form's
                    save, the import wizard's review step, and the assistant's
                    composer -- all unchanged, and each still submitted by the
                    user. The assistant is offered only when a provider can
                    answer (`useAiConfigured`) and the chat accepts every usable
                    file (`assistantAcceptsFiles`), so no destination is a button
                    whose press can only fail. A share whose usable files
                    disagree about their destination is
                    offered neither, rather than a guess. `src/app/share/page.test.tsx`
                    asserts the form is not mounted until the button is pressed,
                    and `src/components/ai/ChatInterface.test.tsx` that handed-over
                    files are staged on the composer with nothing sent;
                    `e2e/tests/share-target.spec.ts` shares a statement and a
                    receipt end to end and asserts the account holds no
                    transaction while the review screen and the wizard are open.
Concurrency scope   per share
Retry semantics     A consumed bundle is discarded, so a second press cannot
                    apply it twice; the import wizard and the assistant's page
                    each discard the bundle only once they hold the contents.
Crash semantics     A crash mid-review leaves the bundle intact and unapplied,
                    which is the state the screen is for.
Status              enforced
```

### INV-SHARE-003 -- the stash is bounded, and it does not outlive the session

```text
Statement           The share stash holds only files within the declared limits
                    (10 MB per file, 10 files and 50 MB per share), no bundle
                    survives its one-hour lifetime, and none survives a logout.
                    A file refused by a limit has its reason recorded and its
                    bytes discarded. Logout is the sweep, not the access rule --
                    INV-SHARE-005 is what keeps one account's share out of
                    another's inbox when no logout ever runs.
Enforcement         `public/sw.js` checks each file as it arrives and writes a
                    reason instead of bytes; the limits mirror
                    `src/lib/share-target.ts` (which derives the per-file and
                    per-share caps from `MAX_ATTACHMENT_BYTES` and
                    `MAX_ATTACHMENTS_PER_TRANSACTION`), and
                    `src/test/sw-share-target.test.ts` fails when the two
                    disagree. Expiry is swept by the worker on `activate` and
                    before every new share, and by the app on every navigation
                    (`ShareStashSweeper`); orphaned bytes whose index is gone are
                    swept with them. The share cache is on the `activate`
                    keep-list, so a worker update is not what empties an inbox.
                    `authStore.logout` calls `clearShareInbox()` beside
                    `clearAllCache()`.
Concurrency scope   per bundle
Retry semantics     Deletes are idempotent on a missing key; a purge that
                    cannot open the cache is a no-op and runs again.
Crash semantics     Expiry is a property of the stored timestamp, not of a timer,
                    so a process that never runs again does not extend a
                    bundle's life beyond the next purge by either door.
Status              enforced
```

The same device-sharing threat applies to `sessionStorage`, which a sign-out
and a delegate context-switch reload both leave in place (A26-M36): the
intraday portfolio series is keyed by user and acting context, and
`clearIdentityScopedSessionStorage` (`frontend/src/lib/identity-session-storage.ts`)
drops it and the remembered entry date and currency on `logout` and before the
switch's reload; `frontend/src/lib/session-storage.guard.test.ts` lists every
`sessionStorage` writer with whether it is identity-neutral or identity-scoped.

### INV-SHARE-004 -- a share never dead-ends

```text
Statement           On every path -- worker present or absent, body readable or
                    not, browser capable or not, bundle live, expired, empty or
                    gone -- the user lands on a Monize page that says what
                    happened and what to do next. A share never produces a
                    browser error page or a blank screen.
Enforcement         `handleShareTarget` in the worker always resolves to a
                    redirect: to `/share?id=` on success and `/share?error=stash`
                    on any failure, including a malformed multipart body. The
                    proxy's fallback redirects to `/share?missed=1`. The review
                    screen renders a distinct explanation for each of missed,
                    unreadable, unsupported browser, expired, unknown id, empty
                    and nothing-usable, and every share-inbox function treats an
                    unusable Cache API as an empty inbox rather than rejecting.
                    Each state has a case in `src/app/share/page.test.tsx`, and
                    the worker's redirect-on-failure has one in
                    `src/test/sw-share-target.test.ts`.
Concurrency scope   per share
Retry semantics     Every state names the way forward (share again, or add the
                    files from inside Monize).
Crash semantics     A stash that cannot be read is reported as nothing to
                    review, never as a share with no files in it.
Status              enforced
```

### INV-SHARE-005 -- a stashed share belongs to one account

```text
Statement           A bundle in the share stash belongs to the first
                    authenticated reader that observes it, and from that moment
                    no other account signed in on the same browser can list it,
                    read its bytes or be notified about it. An unobserved bundle
                    is unclaimed, which is claimable -- never everyone's.
Enforcement         The service worker cannot decide this: a share can arrive
                    with nobody signed in, which is the whole point of the
                    logged-out resume. So ownership is settled on the app side.
                    `src/lib/share-inbox.ts` is the one reader, and both of its
                    observing functions -- `listSharedBundles` and
                    `readSharedBundle` -- require a `viewerUserId`, stamp
                    `ownerUserId` on an unclaimed index, and filter out a bundle
                    owned by anybody else. Listing claims as well as reading,
                    because a share the sharer was merely NOTIFIED about is
                    already theirs. The two call sites take the id from
                    `useAuthStore` and read nothing while it is undefined
                    (`src/app/share/page.tsx`, and `useSharedFilesHandoff` in
                    `src/app/import/page.tsx` and `src/app/ai/page.tsx`).
                    `ShareStashSweeper` is not one of them: a lifetime sweep
                    decides on `createdAt` alone, observes no bundle and claims
                    none, so it needs no reader.
                    `share-inbox.test.ts`'s `ownership` block covers the claim,
                    the claim on listing, another account's bundle reading as
                    absent, an unreadable stamp reading as unclaimed, and an
                    unnamed reader seeing and claiming nothing.
Concurrency scope   per bundle
Retry semantics     A claim that cannot be written (storage refused) leaves the
                    index unclaimed and the next observation retries; the reader
                    that failed to write still sees its own bundle.
Crash semantics     The stamp is a property of the stored index, so a process
                    that dies after the claim leaves the bundle owned. A crash
                    before it leaves the bundle unclaimed and therefore
                    claimable, which is the pre-existing state rather than a new
                    exposure.
Status              enforced
```

### INV-PAYEE-001 -- a contact lookup never overwrites the user's value

```text
Statement           A looked-up website, address, email or phone is written only
                    into a column that is NULL at the moment of the write; a
                    value the user entered, before or during the lookup, is
                    never replaced. The automatic (background) lookup runs at
                    most once per payee across replicas and retries.
Source of truth     The payees row: the four contact columns, contact_lookup_at
                    (the attempt) and contact_lookup_source (which lookup wrote
                    at least one field).
Enforcement         One statement, ENRICHMENT_UPDATE_SQL in
                    payee-contact-enrichment.service.ts: every contact column is
                    COALESCE(column, $n); contact_lookup_source moves only when
                    the statement itself set a field (the CASE reads the
                    pre-SET column values); the automatic path adds WHERE
                    contact_lookup_at IS NULL. The read that precedes it (whose
                    only job is to say which fields THIS write set) takes the
                    row's write lock, FOR UPDATE, and holds it to the commit,
                    so the two statements are one decision rather than a
                    check-then-act a concurrent user edit can land inside. The provider call runs outside any
                    transaction and PayeesService.create dispatches it only after
                    its own withScopedDb resolved with no ambient manager
                    (getActiveScopedManager() === undefined). The AI/MCP preview
                    looks up before the card and hands its stamp to the commit,
                    which stores it instead of looking up again. A client that
                    will show the answer for confirmation says so on the create
                    (CreatePayeeDto.deferContactLookup, read by
                    PayeesController as a CreatePayeeOptions field and never
                    stored on the row), so the background lookup does not pay
                    for a second call nor write values the user is still being
                    asked about: the transaction page's payee quick-create runs
                    POST /payees/:id/lookup-contact itself and opens the same
                    confirmation dialogue. The form path persists nothing until
                    the user saves.
                    A lookup given the payee's own stored details may answer with
                    a FULLER value for a field that already has one (the branch
                    address behind a stored "Toronto"), and may answer with more
                    than one candidate where the name means more than one
                    organisation or branch. Neither reaches the row by itself.
                    POST /payees/:id/lookup-contact WRITES NOTHING -- it returns
                    the candidates (PayeesService.lookupContactForPayee), the
                    detail screen shows them in a confirmation dialogue naming
                    each field as an add or a replace beside the value it would
                    replace, and the user's confirmation goes through
                    PATCH /payees/:id as their own edit. That is the only path by
                    which a looked-up value replaces a stored one, and it is a
                    user edit rather than a lookup write. A suggested value equal
                    to what the user already holds is dropped by
                    sanitizeContactSuggestion rather than counted; a fuller one is
                    named in PayeeContactSuggestion.refined, which the payee form
                    uses to replace-and-undo before Save.
Concurrency scope   per payee
Retry semantics     A re-dispatch, a second replica or a retried request matches
                    zero rows on the automatic path; the user-initiated re-run
                    omits the contact_lookup_at predicate and still only fills
                    gaps. A failed attempt stamps nothing, so it may be retried.
Crash semantics     A crash before the UPDATE leaves the row untouched and
                    unstamped (a later attempt runs); after it, the row is
                    complete. The favicon that follows a looked-up website is a
                    separate best-effort write keyed on that website.
Failure response    The coordinator never throws: disabled / no_provider /
                    failed / none are returned and shown distinctly; a failure is
                    never presented as "nothing found". `none` is an answer --
                    the source looked and had nothing, which for the AI adapter
                    means a parsed `{"matches": []}` -- and it is the reason
                    that STAMPS contact_lookup_at. An answer that could not be
                    read is not that: an empty turn (a web search paused past
                    its continuation limit returns content ""), an output cut
                    off at PAYEE_LOOKUP_MAX_TOKENS, or a relay agent replying in
                    prose is `failed`, which stamps nothing. Collapsing the two
                    retires the automatic lookup for that payee for good.
Required tests      payee-contact-enrichment.service.spec.ts (COALESCE and
                    predicate shape, stamp-on-answer only, favicon keyed on the
                    website), payees.service.spec.ts (dispatch after the
                    transaction, never inside one, never with a supplied field
                    or a preview stamp, never when the caller defers it, notes
                    carried in as context, and the detail-screen lookup writing
                    nothing), payees.controller.spec.ts (deferContactLookup
                    travels as an option, never as a payee field),
                    contact-suggestion.sanitize.spec.ts (a refinement is named,
                    an echo is dropped, candidates are capped and must be
                    distinguishable), lookup-context.spec.ts (what leaves the
                    row for the prompt), frontend PayeeForm.test.tsx (a replaced
                    field is named separately and the undo restores what the user
                    typed) and PayeeKeyInfoCard.test.tsx (nothing is written
                    until the dialogue is confirmed, a cancel writes nothing, and
                    the picked candidate is the one saved),
                    TransactionForm.test.tsx (a payee created there defers the
                    background lookup, runs its own and saves nothing until the
                    dialogue is confirmed), raw-sql-columns.spec.ts (column names
                    against schema.sql),
                    ai-payee-contact-lookup.provider.spec.ts (an unreadable
                    answer fails rather than reporting nothing found, and a
                    parsed empty answer still reports none). Owed: a
                    two-connection integration race proving the FOR UPDATE read
                    against a concurrent user edit, per
                    docs/verification-contract.md.
Status              enforced
```


### INV-PAYEE-002 -- the Google Places monthly cap is never exceeded

```text
Statement           The number of Google Places requests made in one PACIFIC
                    calendar month never exceeds the cap configured for the key
                    that pays for them. Pacific because that is the month
                    Google's free allowance resets on (midnight Pacific on the
                    1st); a cap counted in any other zone rations a window that
                    is not the one being billed. A user's own key is capped per user; the
                    operator's key (GOOGLE_PLACES_API_KEY) is capped once for
                    the whole deployment, because one key is one bill.
Source of truth     payee_lookup_usage(user_id, month).google_places_requests
                    for a user's key; google_places_instance_usage(month).requests
                    for the operator's.
Enforcement         One statement per scope, in PayeeLookupQuotaService.claim: an
                    INSERT ... ON CONFLICT DO UPDATE SET requests = requests + 1
                    WHERE $cap_disabled OR requests < $cap, RETURNING the new
                    count. The predicate is part of the write, so a second
                    claimant blocks on the first's row lock inside the statement
                    and re-evaluates against the committed value -- there is no
                    window between a read and a write. Zero rows back is the cap
                    being reached, and the caller falls back to the AI adapter.
                    The month is to_char(now() AT TIME ZONE
                    'America/Los_Angeles', 'YYYY-MM') -- the zone named once as
                    GOOGLE_PLACES_QUOTA_TIMEZONE and passed as a bind parameter
                    -- evaluated by PostgreSQL, so every replica rolls over on
                    one clock AND on the same instant Google's allowance does.
                    A named zone rather than a fixed offset because Pacific
                    observes DST. The claim runs through runOutsideActiveScopedManager
                    and commits BEFORE the request leaves: Google bills an
                    attempt whatever comes back, so a slot released because the
                    request then failed would under-count what is being paid for.
                    The operator's counter is claimed under withSystemContext
                    (the table is RLS-exempt, having no owner); a user's counter
                    is an ordinary policied row.
Concurrency scope   per user for a user's key; per deployment for the operator's
Retry semantics     Each attempt claims its own slot. A retry after a failed
                    request spends another, which is correct: Google billed both.
Crash semantics     A crash after the claim and before the request spends a slot
                    for a request nobody made -- the survivable direction, since
                    the alternative over-spends a paid quota.
Backup/restore      payee_lookup_usage is exported and restored so a month's
                    spend follows the user's key to another machine, and it is
                    the one table in PRESERVED_ON_RESTORE: the restore does not
                    clear it, so ON CONFLICT DO NOTHING gives the archive's
                    count to a machine with no row and leaves a live count
                    alone. No restore can lower a count and hand back spent
                    quota. google_places_instance_usage is not exported: it has
                    no owner and every user on the deployment spends it.
Failure response    ContactLookupOutcome.reason = "quota_exceeded" when the cap
                    is spent AND no AI provider can answer; otherwise the lookup
                    silently falls back to the AI adapter. A pinned AI provider
                    (payee_lookup_settings.ai_provider_config_id) that resolves
                    to nothing reports "no_provider" rather than falling through
                    to a model the user did not choose. payee_lookup_settings.ai_enabled
                    = false is the same answer reached earlier: the AI adapter is
                    not asked at all, so a spent cap is "quota_exceeded" with no
                    model call behind it, and Places being unreachable as well is
                    "no_provider".
Required tests      Two-connection: concurrent claims over the last slot, one
                    winner, for both scopes. Present in
                    backend/test/integration/payee-lookup-quota.integration.spec.ts
                    ("has exactly one winner when two claims race over the last
                    slot", "has exactly one winner when two users race over the
                    last slot"). The monthly reset is proven in the same file
                    ("starts the new month at one, however much the previous
                    month spent", both scopes) and the zone by "files the claim
                    under the current Pacific month". Transaction independence
                    -- the claim commits even when its caller is inside a
                    transaction -- is
                    payee-lookup-quota.transaction.spec.ts, because the sibling
                    unit spec mocks that plumbing away.
Status              enforced
```
### INV-PAYEE-003 -- a payee merge moves every reference to the payee it deletes

```text
Statement           Merging a payee into another (the Merge dialog, POST
                    /payees/merge, and Auto-Merge's apply) leaves no row that
                    pointed at the source payee without a payee: every one
                    points at the surviving payee before the source is deleted.
                    transactions and scheduled_transactions have no ON DELETE
                    action (a row left behind fails the delete), payee_aliases
                    cascades, and every other reference is ON DELETE SET NULL,
                    so a column the merge does not move is silently cleared by
                    the delete (#2026: warranties, email receipt parsers, a
                    loan's overpayment payee and shared-expense people lost
                    theirs). The same holds for a payee id stored in JSON, where
                    no foreign key exists: the condition and actions of
                    transaction_rules and the filters of custom_reports and
                    of saved_filters.
Source of truth     The foreign keys to payees(id) in database/schema.sql, and
                    PAYEE_JSON_REFERENCES for the ids kept in JSON.
Enforcement         PAYEE_REFERENCE_MOVES (backend/src/payees/payee-references.ts)
                    holds one statement per referencing column, each scoped to
                    the merging user; reassignPayeeReferences runs them all in
                    the merge's withScopedDb transaction before the remove, and
                    both merges call it. payee-references.spec.ts parses
                    schema.sql and fails when the map and the foreign keys
                    disagree in either direction. A moved receipt parser's
                    revision is bumped, so an editor holding the old revision is
                    refused rather than writing the deleted payee back.
                    A plain delete is refused the same way: PayeesService.remove
                    locks the payee row, findPayeeReferences counts every
                    reference (aliases excepted, plus rule and saved-report
                    JSONB and the $.action.descriptor.payeeId of a waiting
                    ai_review_requests.proposal) in the same
                    transaction, and any count above zero is a 409 RECORD_IN_USE
                    (recordInUseException, common/helpers/record-in-use.ts) with
                    { kind, count } per kind and nothing written;
                    previewDeletePayee (AI/MCP) refuses the same way.
                    PAYEE_REFERENCE_COUNTS is typed to PAYEE_REFERENCE_MOVES' keys.
                    saved_filters.filters is moved by a merge and counted by no
                    delete, of a payee, an account, a category or a tag: a saved
                    filter is a convenience, and an id in it that no longer
                    exists matches nothing.
                    Categories and securities are refused the same way (#2368):
                    CATEGORY_REFERENCES and SECURITY_REFERENCES give every
                    foreign key to the table a refuse, part or clear policy
                    (each refuse entry carries its counting sql), and
                    findCategoryReferences and findSecurityReferences count the
                    refuse ones through countReferences
                    (common/helpers/record-in-use.ts); a security delete also
                    counts the $.action.descriptor.securityId of a waiting
                    ai_review_requests.proposal. Deleting a schedule
                    refuses nothing: SCHEDULED_TRANSACTION_REFERENCES has only
                    part and clear, and removeWithoutHistory unlinks a loan's
                    payment schedule (accounts.scheduled_transaction_id) first;
                    their specs parse schema.sql through foreignKeysTo
                    (common/schema-references.test-helpers.ts). Accounts and
                    tags have ACCOUNT_REFERENCES and TAG_REFERENCES the same way
                    (findAccountReferences, findTagReferences); the undo of a
                    create and the redo of a delete run the entity's finder
                    first (action-history/undo-references.ts).
                    A tag delete refuses only for ids kept in JSON with no
                    foreign key (findTagBlockers: transaction_rules and
                    custom_reports); the link tables cascade and the schedules'
                    tag_ids is stripped, on purpose (PR #2378), by one helper,
                    stripTagFromSchedules (tags/tag-references.ts), which
                    TagsService.remove and the action-history delete of a tag
                    (the redo of a delete, the undo of a create:
                    undoSimpleEntity) both run in their own transaction before
                    the row goes. The redo of a tag delete refuses for the same
                    two kinds as the delete and the undo of a create for every
                    row carrying the tag. A category or account
                    delete also refuses for an email_receipt_parsers.definition
                    that names it at a category or account field (the paths in
                    PARSER_CATEGORY_ID_PATHS / PARSER_ACCOUNT_ID_PATHS, which
                    receipt-parser.id-paths.spec.ts holds equal to the fields
                    collectParserCategoryIds / collectParserAccountIds read, not
                    the definition's free text), and a security delete for an
                    upcoming scheduled override's investment line
                    (splits[].investment.securityId, is_split not false, on or
                    after the schedule's next_due_date; a schedule already
                    counted through its own columns is not counted twice).
                    Not enforced: a rule, report, parser or override saved while
                    the delete runs takes no lock on the record, so it can
                    commit after the count and leave a dangling id.
                    repointPayeeJsonReferences (payee-json-references.ts)
                    rewrites the JSON ids; payee-json-references.spec.ts fails
                    when a rule action type carrying a payeeId is missing from
                    PAYEE_RULE_ACTION_PATHS.
Concurrency scope   per user
Crash semantics     One transaction: the moves and the delete commit together or
                    not at all.
Required tests      Present: payee-references.spec.ts (schema parity and the
                    statements); payees.service.spec.ts and
                    payee-auto-merge.service.spec.ts (each move runs before the
                    remove); backend/test/integration/payee-merge-references.integration.spec.ts
                    (both merges under enforced RLS leave warranties, parsers,
                    loan overpayment links and shared people on the target, and
                    another payee's references untouched);
                    backend/test/integration/saved-filters.integration.spec.ts
                    (both merges move the ids in a saved filter; a delete of a
                    payee, tag, category or account it names goes through).
Status              enforced
```
### INV-BACKUP-001 -- a backup is complete, verified, owner-namespaced

```text
Statement           A backup artifact is namespaced by owner, written completely,
                    and verified before it is reported as done.
Enforcement         Namespacing: userFolderPath uses shardedSegments(userId) for
                    <base>/<ab>/<cd>/<userId>/, because the filenames carry only a
                    tier and a date; browse and validate are admin-gated.
                    Completeness: writeFileAtomic (atomic-file.ts) writes to a temp
                    file, fsyncs, size-checks, then renames and fsyncs the dir, and
                    refuses to publish a short file; promotions use copyFileAtomic
                    with a size check, not copyFileSync. The durable completeness
                    verdict lives inside the document (completeness in the envelope,
                    backup-format.ts, reached from digests) and restore refuses an
                    artifact whose completeness.complete is false. Encrypted
                    artifacts are truncation-authenticated frame-by-frame
                    (backup-envelope.ts). lastBackupStatus reflects the outcome
                    (complete vs partial), not an unconditional success.
Concurrency scope   per user
Crash semantics     A kill or ENOSPC mid-write leaves the temp file, never a
                    truncated final name -- the rename is the publish.
                    A legacy flat-folder artifact names no owner, so retention
                    never deletes it and the local target's remove refuses it
                    (A26-M07).
Required tests      Present: atomic-file.spec.ts and auto-backup.service.spec.ts
                    use a real mkdtemp; backup.service.spec.ts asserts restore
                    honours the artifact's own completeness claim;
                    auto-backup.service.spec.ts asserts a legacy flat file
                    survives any user's retention while the user's own sharded
                    files are still pruned.
Status              enforced
```

Encryption is settled and worth not re-litigating: a support backup is
unconditionally encrypted because it exists to leave the user's machine, and an
automatic backup whose stored key cannot be decrypted is *refused* rather
than written in clear.

What was *not* settled, and is the one thing this invariant does not claim: that
an automatic backup is encrypted at all. It is encrypted whenever the server
holds a usable backup key for the user (INV-BACKUP-008 says what that key is and
is not); until issue #1269 what it held instead, a copy of the password, was
keyed on `AI_ENCRYPTION_KEY` while that variable was optional -- so a deployment
that configured no AI provider wrote plaintext indefinitely, and nothing said so.
The key is `ENCRYPTION_KEY` (`common/encryption/encryption-key.ts`); the former
name is still read. It is not enforced at startup yet -- a deployment without one
boots and is warned, on every start, that backups are unencrypted and that a
future release will refuse to serve -- so the enforcement today is entirely
*visibility*: the boot warning, a warning on every unencrypted automatic backup,
and `getStatus` reporting "this server cannot encrypt" separately from "this user
has not enabled it". Plaintext remains a legitimate outcome for an account with
no backup key yet, which is why the boot check announces rather than refuses;
when the requirement lands, the unkeyed branch of `logEncryptionKeyStatus`
becomes a throw and this paragraph becomes one sentence.

### INV-BACKUP-002 -- an artifact is encrypted before it leaves the machine

```text
Statement           Only an encrypted (.mzbe) artifact is copied off the machine.
                    An unencrypted (.json.gz) one is refused for egress and the
                    refusal is recorded, never shipped in clear.
Source of truth     The artifact's own filename extension, written by the same
                    code that chose the encryption (backup/backup-file-names.ts).
Enforcement         isEncryptedBackupFileName gates every egress door.
                    BackupOffsiteDispatchService.dispatchScoped refuses before
                    any destination is reached; perform() asserts it again,
                    because the retry sweep is a second entry point; and
                    BackupOffsiteEmailSender.send throws on a plaintext name
                    rather than mailing the account's third-party API keys, which
                    the artifact carries in the clear inside it.
                    backup-offsite.guard.spec.ts holds all three mechanically:
                    both doors call the helper, no non-spec file under
                    backend/src/backup/offsite/ names the plaintext extension,
                    and every branch the gate refuses exits as
                    skipped-unencrypted.
Concurrency scope   per artifact
Retry semantics     The refusal is terminal: the row is written once with
                    ON CONFLICT DO NOTHING and the sweep never re-attempts a
                    skipped-unencrypted row.
Failure response    skipped-unencrypted on every destination the user enabled,
                    plus one BACKUP_PARTIAL admin alert per user per day saying
                    the copy was withheld. The local artifact is unaffected.
Required tests      Unit: backup-offsite-dispatch.service.spec.ts ("a plaintext
                    artifact (INV-BACKUP-002)" and "refuses a plaintext artifact
                    here too"), backup-offsite-email.sender.spec.ts (a plaintext
                    name throws rather than sending). Source scan:
                    backup-offsite.guard.spec.ts ("only an encrypted artifact
                    reaches a destination").
Status              enforced
```

The deployment that produces a plaintext artifact at all is the one with no
`ENCRYPTION_KEY` and no usable backup password (INV-BACKUP-001's closing
paragraph). For those the correct off-machine state is *no copy plus a visible
alert*: a durable row, because "off-site backups are working" and "off-site
backups are deliberately not happening" are otherwise indistinguishable.

### INV-BACKUP-003 -- a complete local copy exists before any off-machine copy

```text
Statement           No off-machine copy is attempted until the local artifact is
                    completely written and recorded. The copy never precedes,
                    replaces or deletes the local one, and its failure never
                    turns a written backup into a failed one.
Source of truth     The published artifact on disk, its run's report
                    (report.complete), and lastBackupStatus.
Enforcement         AutoBackupService.dispatchOffsiteCopy runs on the tail of a
                    run -- after applyBackupOutcome, outside the export
                    transaction, the push-after-commit shape of
                    docs/external-side-effects.md section 4a. It returns early
                    unless report.complete, and unless publishedOffsiteTier
                    recognises the name, so a partial-tier artifact is never a
                    candidate. dispatchAfterBackup never throws and the call site
                    catches anyway, because the cron's per-user catch would
                    otherwise record a complete backup as a failed window. The
                    copy re-reads the artifact by name under a containment-
                    checked join and refuses bytes whose size or digest no longer
                    match what was recorded, so what leaves is the artifact that
                    was measured.
Concurrency scope   per artifact, per user
Retry semantics     Re-dispatching the same complete artifact is a no-op: same
                    bytes, same digest, same key, and the claim's ON CONFLICT
                    keeps one row per (user, destination, key).
Crash semantics     A crash before the local rename leaves no candidate and no
                    copy. A crash after the local write leaves the artifact
                    intact and the copy pending or claimed; the retry sweep and
                    its lease pick it up (INV-BACKUP-005).
Failure response    An egress failure is its own durable row in
                    backup_offsite_uploads; lastBackupStatus is untouched.
Required tests      Unit: auto-backup.service.spec.ts ("is dispatched after a
                    complete automatic run, with the artifact's own digest", the
                    dispatch-after-outcome ordering case, the partial artifact
                    that dispatches nothing, "does not let a dispatch rejection
                    change the recorded status"), and
                    backup-offsite-dispatch.service.spec.ts ("refuses an
                    artifact whose name is not a published tier", "does not
                    upload an artifact whose bytes changed under it").
Status              enforced
```

### INV-BACKUP-004 -- the application cannot delete or overwrite an off-machine copy

```text
Statement           The code and the credential used for egress can add a new
                    object and can neither delete nor overwrite an existing one.
                    Retention off-machine is the operator's bucket lifecycle or
                    object-lock policy, never the application's.
Source of truth     The egress code path (backup/offsite/), and the IAM policy on
                    the token the operator issued.
Enforcement         Two independent layers, and only one of them is code.
                    (1) Application, enforced: BackupOffsiteS3Uploader is a
                    separate class from S3StorageProvider precisely because that
                    one implements delete; it constructs no DeleteObject,
                    GetObject or HeadObject, and every completing write
                    (PutObjectCommand, CompleteMultipartUploadCommand) carries
                    IfNoneMatch: "*", so even a mis-scoped token cannot clobber
                    an existing key. backup-offsite.guard.spec.ts scans the whole
                    directory from git ls-files -- so a split, a rename or a new
                    file is scanned too -- and fails a banned construction or an
                    unconditional completing write. AbortMultipartUpload discards
                    incomplete parts and is not object deletion.
                    (2) Operator, documentation only: the s3:PutObject +
                    s3:AbortMultipartUpload token on a versioned, object-locked
                    bucket is described in docs/specs/backup-off-machine.md
                    section 4 and docs/specs/backup-off-machine.md, and
                    nothing in this repository can observe the policy a
                    deployment actually issued. That half is why this entry is
                    partial rather than enforced.
Concurrency scope   deployment (one bucket) / per object (one key)
Retry semantics     A retry re-puts the same bytes under the same key; the
                    conditional put refuses and the caller reconciles by digest
                    rather than overwriting (section 6 of the spec).
Failure response    A taken key with the recorded digest is uploaded
                    (idempotent); a taken key with a different digest is
                    conflict plus an admin alert, never an overwrite.
Required tests      Source scan: backup-offsite.guard.spec.ts ("the off-site
                    egress path is append-only"). Unit against a local fake S3
                    endpoint: backup-offsite-s3.uploader.spec.ts (an existing key
                    is not replaced; a multipart failure aborts its parts).
                    Owed: nothing tests the operator's IAM policy, and nothing
                    can from here.
Status              partial
```

### INV-BACKUP-005 -- an off-machine copy is verified before it is recorded as done

```text
Statement           A copy is reported uploaded only after the destination has
                    verified it received the exact bytes, not after the call
                    returned. A copy that cannot be verified is recorded in a
                    form that says so, and a later pass finds it.
Source of truth     backup_offsite_uploads, one row per (user, destination,
                    object_key), carrying the egress digest, the status, the
                    attempt count and claimed_at.
Enforcement         S3: every put declares ChecksumSHA256, so the destination --
                    not this process -- validates the bytes, and the row moves to
                    uploaded only when the echoed checksum matches the declared
                    digest; a multipart upload re-hashes the whole object over
                    the same slices its parts were cut from and refuses a part
                    count the destination did not assemble
                    (backup-offsite-s3.uploader.ts). Claim: the row is moved
                    pending/failed -> uploading by one conditional UPDATE ...
                    RETURNING, so exactly one replica performs the copy. Lease:
                    handleRetrySweep expires a claim older than
                    OFFSITE_CLAIM_LEASE_MINUTES (60) back to failed in one
                    statement before it selects anything, because a replica
                    killed mid-upload would otherwise leave the row uploading
                    forever -- the unverifiable effect EXT-003 forbids. The trade
                    is stated rather than hidden: an S3 re-attempt of bytes that
                    did land is a digest-reconciled no-op, while an email
                    re-attempt can deliver the same artifact twice.
                    Email is the weaker half and is why this entry is partial:
                    sendMail resolving is the whole verification SMTP offers, so
                    "uploaded" there means the relay accepted the message, not
                    that a mailbox holds it.
Concurrency scope   per (user, destination, object key)
Retry semantics     A transient failure leaves failed with the digest recorded;
                    the sweep re-attempts the same bytes under the same key with
                    a doubling backoff and gives up at MAX_OFFSITE_ATTEMPTS,
                    alerting once.
Crash semantics     A crash between the verified put and the outcome write leaves
                    the row uploading; the lease hands it back after an hour and
                    the re-attempt reconciles by digest (S3) or re-sends (email).
Failure response    failed, conflict, skipped-unencrypted and skipped-too-large
                    are durable, attributable states; a withheld copy is never
                    silence.
Required tests      Unit against a local fake S3 endpoint:
                    backup-offsite-s3.uploader.spec.ts (a corrupted body is
                    rejected; an unconfirmed checksum is not recorded as a copy;
                    a re-run of an uploaded artifact is a no-op). Unit:
                    backup-offsite-retry.service.spec.ts (the expiry runs before
                    the selection, on the claim's own age, and logs what it
                    reclaimed). Two connections / PostgreSQL integration:
                    test/integration/backup-offsite-claim.integration.spec.ts
                    (one winner between two replicas; the backoff the database
                    evaluates). Owed: the lease's reclamation has no
                    two-connection test of its own yet.
Status              partial
```

### INV-BACKUP-006 -- an artifact is published whole or not at all, on every target

```text
Statement           A reader of the store sees an artifact's complete bytes under
                    its final name, or no artifact under that name. No target
                    ever exposes a partially written artifact, and a failed
                    publish never destroys the artifact already under that name.
Source of truth     The object or file under the final name.
Enforcement         One operation, named for the property: the storage seam
                    (backup/storage/backup-storage.interface.ts) offers publish
                    and no write, so a caller cannot ask for a non-atomic one.
                    local: writeFileAtomic / copyFileAtomic (atomic-file.ts) --
                    temp name, fsync, length check against the buffer, rename,
                    directory fsync; rename(2) within a filesystem is atomic, and
                    no code path opens the final name for writing, so there is
                    nothing to truncate.
                    s3: one PutObject with a known ContentLength and a declared
                    ChecksumSHA256, which S3 applies to the key only on a
                    complete, checksum-matching upload -- so the destination,
                    not this process, is what verifies the bytes arrived intact.
                    Promotion is a server-side CopyObject, likewise
                    all-or-nothing at the destination key. Where an
                    S3-compatible service ignores the checksum header we learn
                    it from a rejected put, not from a silent acceptance.
Concurrency scope   per (user, filename)
Retry semantics     Safe and idempotent: republishing the same filename replaces
                    it with the bytes the export just produced. Two runs for the
                    same user and day cannot interleave -- the run is claimed
                    (claimDueBackup) -- so last-writer-wins is never reached.
                    Unlike the egress path (INV-BACKUP-004) there is no
                    IfNoneMatch: replacing a day's own artifact is intended here.
Crash semantics     local: a crash leaves a temp file the next run's
                    sweepIncomplete removes, and retention never counts it.
                    s3: a crash leaves no object; an interrupted upload is not
                    applied to the key, and there is no intermediate state to
                    sweep.
Failure response    The run is recorded failed and alerted; nothing is published.
                    A promotion or retention failure is a BACKUP_PARTIAL admin
                    alert with the run still reflecting what the export found.
Required tests      Unit: local-backup-storage.target.spec.ts ("leaves the
                    previous artifact complete when a publish fails") and
                    s3-backup-storage.target.spec.ts (the declared length and
                    checksum; the absent IfNoneMatch). Integration against
                    MinIO: test/integration/backup-store-s3.integration.spec.ts
                    (a checksum that does not match the bytes is refused by the
                    destination and leaves the key absent; an aborted publish
                    leaves the previous artifact intact). The local half runs
                    against a real mkdtemp, never a mocked fs, because what is
                    claimed is what the directory looks like afterwards.
Status              partial -- the local target is enforced. The s3 half that
                    belongs to the service (a mismatched checksum is refused and
                    leaves the key absent; an aborted publish leaves the previous
                    artifact intact) is proved only by
                    backup-store-s3.integration.spec.ts, which is gated on
                    BACKUP_STORE_S3_TEST_ENDPOINT; no workflow sets it and the
                    backend-integration-tests job has no MinIO service, so CI
                    never runs those cases. The unit suite pins that the put
                    declares ChecksumSHA256; nothing in CI shows a destination
                    acting on it. The entry returns to enforced when that job
                    runs the suite against MinIO.
```

### INV-BACKUP-007 -- the store and the off-machine copy are two places

```text
Statement           A deployment's automatic backup store and any off-machine
                    destination are distinct locations. The same bucket and key
                    prefix cannot serve both.
Source of truth     The two configurations: the store's bucket and prefix
                    (BACKUP_STORE_S3_*) and the off-machine destination's
                    (BACKUP_S3_* for the deployment default, or the user's own
                    row).
Enforcement         Separate variable prefixes so the two cannot collide by
                    default, plus an equality refusal over what they resolve to.
                    assertStoreAndOffsiteDiffer (backup/storage/backup-store-config.ts)
                    compares endpoint, bucket and normalised prefix and refuses
                    when one prefix contains the other -- a trailing-slash
                    difference is not a difference, and backups/ and
                    backups/store/ are not separate failure domains. Not a
                    warning: the off-machine copy exists to survive the loss of
                    the store, and one bucket holding both is a 3-2-1
                    arrangement that is actually a 1.
                    The prefix split is the load-bearing half. BACKUP_S3_* was
                    already the off-machine destination's; a store reusing it
                    would have put the primary artifact and its off-machine copy
                    in one bucket by default and silently.
Concurrency scope   deployment (and per user for a user-configured destination)
Retry semantics     n/a
Crash semantics     n/a
Failure response    The store refuses the first operation that needs its
                    configuration, naming both locations, so no artifact is
                    written to a bucket that is also the egress target.
Required tests      Unit: backup-store-config.spec.ts (the comparison, including
                    a prefix that is a parent of the other either way round, a
                    trailing-slash difference that is not a real difference, a
                    sibling whose name merely begins the same way, the bucket
                    root against any prefix, and the same bucket name on two
                    endpoints); s3-backup-storage.target.spec.ts (a collided
                    deployment refuses before any command is sent; a separated
                    one publishes). Owed: the boot-time half -- a deployment
                    configured both ways refusing to start rather than refusing
                    at the first backup -- is task S2's third stage.
Status              enforced
```

### INV-BACKUP-008 -- the server stores nothing that decrypts to a password

```text
Statement           No column holds a user's login password, or an OIDC
                    account's dedicated backup password, in a form the server
                    can decrypt. An automatic backup is encrypted under a random
                    per-user data key; the server holds that key under
                    ENCRYPTION_KEY and wrapped under the password, never the
                    password itself.
Source of truth     users.backup_key_enc, backup_key_wrap and
                    backup_key_password_ref
                    (docs/specs/backup-envelope-key-wrapping.md).
Enforcement         BackupEncryptionService is the only writer of the backup
                    columns and has no path that encrypts a password:
                    storeBackupKey writes the wrapped key and clears
                    backup_password_enc in the same conditional UPDATE, from
                    registration, login, change-password, the Settings
                    confirmation, the OIDC form and the cron's lazy conversion.
Concurrency scope   per user
Retry semantics     n/a
Crash semantics     The conversion is one UPDATE; a crash before it leaves the
                    legacy copy, which the next sign-in or backup converts.
Failure response    n/a
Required tests      Unit: backup-encryption.service.spec.ts asserts, on every
                    write path, that backup_password_enc is cleared, no column
                    contains the password, and what the server can decrypt is a
                    random 32-byte key the password unwraps.
Status              partial -- rows written before the change keep their
                    recoverable backup_password_enc until that user's next
                    sign-in or automatic backup converts them, and the column
                    is dropped only in a later release.
### INV-BACKUP-009 -- a restore stays inside the restoring user's rows

```text
Statement           Restoring an uploaded backup inserts rows owned by the
                    restoring user and updates no row it did not insert. Every
                    UUID primary key and every reference column it writes names
                    a row of the same file, never another user's row, whatever
                    spelling of the UUID the file uses.
Source of truth     The uploaded document, which is untrusted.
Enforcement         resolveRestoreReferences (backup/restore-references.ts),
                    before re-authentication and before any write: every UUID key
                    and reference is canonicalised (canonicalUuid accepts every
                    form PostgreSQL's uuid input does), and a reference that does
                    not name a row of the referenced table in the file refuses
                    the restore -- except the two SEVERED_WHEN_UNRESOLVED
                    columns a genuine export can carry (a cross-owner transfer's
                    counterpart, a legacy backup's institution), which are set
                    NULL. The standard restore remaps keys to fresh IDs. The
                    UUID-preserving restore keeps archived keys, refuses
                    cross-table collisions, and uses strict inserts so an
                    existing row cannot receive a restored reference. In both
                    modes, an unresolved UUID nested in JSONB or an array is
                    replaced by one that names nothing (remapRestoreRow).
                    The Phase-3 repair UPDATEs carry user_id = $3, or the owning
                    parent's (DeferredFkRepair.ownedThrough). The reference
                    columns are RESTORE_REFERENCE_COLUMNS, checked against every
                    foreign key and scalar UUID column in database/schema.sql.
                    Holds with RLS_MODE=off, the default. A restore also removes
                    none of another user's rows for good: the grants,
                    favourites and net-worth exclusions on the user's accounts
                    are read before the wipe and written back onto the restored
                    accounts (restore-delegations.ts), the rest counted in
                    RestoreResult.delegationRows.
Concurrency scope   per restore (one transaction under the maintenance lease)
Retry semantics     A refused file is refused identically on retry; nothing was
                    written.
Crash semantics     n/a -- the check writes nothing.
Failure response    400 naming the table, column and value that does not resolve.
Required tests      Unit: restore-references.spec.ts (schema coverage in both
                    directions; a foreign account, schedule and security; a
                    non-hyphenated and upper-case victim id; a JSONB-embedded id;
                    the two severed columns); restore-plan.spec.ts ("confines
                    every repair to the restoring user's rows"). Integration:
                    backup-restore.integration.spec.ts (a crafted file naming a
                    second user's rows is refused and leaves both users' data
                    untouched; a delegate's grant, favourite and exclusion
                    survive a replace restore of the owner). Unit:
                    restore-delegations.spec.ts.
Status              enforced
```

### INV-BACKUP-010 -- a restore's outcome outlives its request

```text
Statement           Whether a restore is running, committed or failed is
                    readable after the request that started it was lost (a
                    reverse proxy's read timeout, a reload), for a day after it
                    finished; and a user has at most one restore running.
Source of truth     restore_runs.status, written by RestoreRunService
                    (backup/restore-run.service.ts).
Enforcement         The restore route answers 202 with the run once restoreData
                    calls onAccepted, after re-authentication; RestoreRunService
                    .track records committed (with the counters) or failed.
                    One running restore per user: the partial unique index
                    idx_restore_runs_one_running_per_user, whose 23505 is
                    answered 409 (migration 20261215205921). A replica that dies
                    stops the heartbeat; a running row past
                    RESTORE_STALE_AFTER_MS is failed as stalled by the user's
                    next read or start, and by the hourly sweep.
Concurrency scope   per user (the unique index); the status writes are their own
                    short transactions under the owner's withUserContext.
Retry semantics     A 409 is retried after the running restore finishes; a
                    stalled run frees the slot when it is failed.
Crash semantics     The restore transaction rolls back; the row stays running
                    until its heartbeat is stale, then reads failed (stalled).
                    A replica only blocked past the window that then commits
                    overwrites the row with committed.
Failure response    409 while a restore is running; failed with a reason
                    (refused + message, stalled, error) otherwise.
Required tests      Unit: restore-run.service.spec.ts (409 on the index's
                    constraint only, reap before start and read, commit never
                    overwritten by a failure, no unexpected error text stored,
                    heartbeat), backup.controller.restore.spec.ts (202 at
                    acceptance, a refusal before it is still the answer, the
                    upload reservation released when the restore settles),
                    backup.service.spec.ts (onAccepted only after
                    re-authentication). Integration:
                    restore-runs.integration.spec.ts (two concurrent starts,
                    one refused; a stale run failed before the next start and
                    a late commit still recorded; the sweep's stall and
                    one-day purge by the database's clock).
Status              enforced
```

### INV-CRON-001 -- one logical effect per tick

```text
Statement           A scheduled job produces one logical effect per tick,
                    regardless of replica count.
Enforcement         Per job, and now mostly a durable cross-replica claim.
                    common/jobs/job-claim.service.ts provides claimOnce (INSERT ...
                    ON CONFLICT DO NOTHING RETURNING) and claimLease/markDelivered
                    (at-least-once with a lease token + migration-143 fence). The
                    jobs previously unguarded are guarded: scheduled auto-posting
                    (INV-OCCURRENCE-001, occurrence-key claim), budget rollover
                    (ON CONFLICT (budget_id, period_start) DO NOTHING RETURNING with
                    the loser re-reading the winner), AI insight generation
                    (claimLease with the cooldown re-read under it, not a
                    process-local Set; the lease outlasts the provider call,
                    PROVIDER_CALL_BUDGET_MS plus a margin, is renewed by
                    JobClaimService.whileLeaseHeld while it runs, and the save
                    is fenced by holdsLease on the token, A26-L13), demo reset (claimOnce
                    keyed by the UTC day).
                    The MNY reaper's conditional CAS and the price/FX refreshes'
                    natural-key ON CONFLICT were already real.
                    Still partial: the account-balance recompute is idempotent
                    against itself and, under INV-BALANCE-001's lock, against a
                    concurrent delta -- but per-job two-instance test coverage is
                    not demonstrably complete across every job.
Concurrency scope   per job, per logical key
Required tests      Two-instance per job. The MNY job has one; the others rely on
                    the claim layer's unit coverage and are still owed theirs.
Status              partial
```

`docs/cron-jobs.md` lists schedules; per section 7 of
`docs/concurrency-and-idempotency.md` it must also record, per job, what prevents
two replicas from producing the same effect.

### INV-PUSH-001 -- a subscription belongs to its caller, and an endpoint to one account

```text
Statement           A push subscription is owned by the authenticated caller; a
                    browser endpoint has exactly one owner; and no request
                    writes to, or deletes, a row belonging to another account.
Source of truth     push_subscriptions.user_id, arbitrated by
                    idx_push_subscriptions_endpoint
Enforcement         Ownership: CreatePushSubscriptionDto has no userId field at
                    all and forbidNonWhitelisted rejects one, so the tenant can
                    only be req.user.id; every list, delete and outcome write
                    carries user_id in its own WHERE. Endpoint exclusivity: the
                    unique index is on endpoint_hash ALONE, not
                    (user_id, endpoint_hash) -- pushManager.subscribe() is scoped
                    to a browser profile and an origin, so two accounts used in
                    one browser receive the same endpoint AND the same encryption
                    keys, and a per-user index would leave both rows live and let
                    the first account's notification be decrypted and displayed on
                    the device the second is now using.
                    The second subscriber is REFUSED, not allowed to take the row
                    over: ON CONFLICT (endpoint_hash) DO UPDATE ... WHERE
                    user_id = EXCLUDED.user_id returns no row when the conflict
                    belongs to somebody else, and that is a 409. The takeover this
                    replaced deleted another tenant's row on the strength of a
                    client-supplied string -- an unauthorized cross-tenant write,
                    and a silent one: the first account lost push with no notice.
                    An endpoint is not proof of ownership, so it buys no right.
Concurrency scope   per endpoint, globally
Retry semantics     Safe: a repeat subscribe from the same browser refreshes the
                    one row rather than adding a device.
Failure response    409, having written nothing. Not a dead end: the client
                    unsubscribes and subscribes again for a fresh endpoint
                    (enablePushOnThisDevice, exactly one retry). Logout HOLDS
                    the departing account's row (INV-PUSH-011) and keeps the
                    browser subscription only once the server confirms the
                    hold; release is the fallback whenever it is not confirmed
                    (holdPushForSignOut -> releaseLocalPushSubscription). A
                    second account enabling push in that browser then takes
                    this 409 path, and the first account's held row stays
                    theirs, undeliverable, until the hold sweep removes it.
                    Both refusals on the subscribe path -- the channel being off,
                    and a superseded applicationServerKey -- are decided from a
                    read taken INSIDE the transaction that writes. Read outside
                    it, an administrator's rotation committing in the window
                    left a committed row whose 409 said nothing was written:
                    disableStaleSubscriptions cannot retire a row that does not
                    exist yet, so the device was listed live under a key nothing
                    can be delivered under.
                    The CLIENT's half of shared-browser safety is the registered-
                    endpoint marker, which records the OWNER beside the endpoint:
                    localStorage is per origin while a subscription's owner is an
                    account, so an owner-less marker let the second account read
                    the first's subscription as "revoked" and unsubscribe the
                    browser -- revoking push for somebody not even signed in.
                    classifyPushRegistration answers `foreign` there and acts on
                    nothing.
Required tests      push-subscription.service.spec.ts asserts no statement on
                    this path names another user (no DELETE, no `user_id <>`,
                    every statement bound to the caller), that a foreign conflict
                    is a 409, and that both preconditions are read with a
                    transaction already open (recorded, not asserted inside the
                    mock: an expect that throws there arrives as the rejection
                    the test was expecting). push.test.ts covers the client's
                    single retry, the logout release, the marker's owner and the
                    twelve-row classifier truth table including the foreign
                    rows; PushDevicesPanel.test.tsx covers the panel acting on
                    none of them. The database half needs no new
                    spec: the catalog-driven
                    rls-enforcement.integration.spec.ts enumerates the live
                    schema, so push_subscriptions is bucketed as direct by its
                    user_id column and its policy, its ENABLE and its cross-user
                    INSERT rejection are all asserted automatically -- and the
                    harness picks up migration 178 by content marker (it
                    references app_current_user_id).
Status              enforced
```

### INV-PUSH-002 -- the private key stays on the server

```text
Statement           The instance's VAPID private key is never returned by an API
                    and never stored in plaintext.
Source of truth     push_instance_config.vapid_private_key_enc
Enforcement         Storage: PushConfigService.ensureKeyPair refuses to generate a
                    pair at all when EncryptionService is unconfigured, so an
                    instance without ENCRYPTION_KEY has no push rather than a
                    plaintext secret; a server without the key no longer boots
                    (checkClusterBoot), so that branch is defence in depth.
                    Exposure: no response shape in src/push/ declares a private
                    field, and push-secret.guard.spec.ts scans the whole of src/
                    for a second reader of the column, a second caller of
                    getVapidIdentity, a second importer of web-push and a second
                    caller of sendNotification. The public half is public by
                    construction -- every subscribing browser is handed it.
Concurrency scope   per instance
Crash semantics     A pair this instance cannot decrypt (ENCRYPTION_KEY changed
                    under a live database) yields a null identity and a named log
                    line, not an AES-GCM failure behind a generic 500.
Required tests      push-config.service.spec.ts, push-secret.guard.spec.ts.
Status              enforced
```

### INV-PUSH-006 -- a channel is offered only while its key can be used

```text
Statement           Push reports itself available only while this server can
                    actually sign with the stored key pair.
Source of truth     Whether EncryptionService can decrypt
                    push_instance_config.vapid_private_key_enc, resolved once
                    per key pair by PushConfigService.resolveIdentity.
Enforcement         resolveIdentity is the single answer: canUseKeyPair gates
                    `enabled` on both the public and the admin shape, and
                    getVapidIdentity returns what it resolved, so the three
                    cannot disagree. It is memoised on the ciphertext -- key
                    derivation is scryptSync, tens of milliseconds, and this
                    answer is wanted on every config read, subscribe and send --
                    which a rotation invalidates by construction. The failure
                    is otherwise entirely silent: ENCRYPTION_KEY changes under a
                    live database (or a backup lands on another instance), the
                    column stays populated, every "is push configured?" check
                    says yes, and only the send fails -- the same shape
                    AiService names for a stored API key it cannot decrypt.
                    `keyUnreadable` is its own field rather than folded into
                    `configured` because the repairs differ: no key pair is
                    fixed by setting ENCRYPTION_KEY and restarting, an unreadable
                    one by rotating. Two causes, two repairs, one message each.
                    Rotation itself refuses with a 400 when there is nowhere safe
                    to store the new private half, rather than returning the
                    unchanged config -- which reported a refusal as a success,
                    indistinguishable from a genuine no-op rotation.
Concurrency scope   per instance
Failure response    The channel reads as unavailable everywhere, the admin page
                    names the cause and keeps rotation offered, and the account
                    surface stops offering an enable button that would produce a
                    subscription nothing is ever delivered to.
Required tests      push-config.service.spec.ts (both surfaces report the
                    unreadable pair, it stays distinct from having none, and the
                    rotation refusal throws); the admin page spec asserts the
                    two messages do not collapse into one.
Status              enforced
```

### INV-PUSH-003 -- a rotation retires what it supersedes

```text
Statement           After a key rotation, no subscription minted under the
                    superseded pair is listed as reachable.
Source of truth     push_subscriptions.vapid_public_key vs
                    push_instance_config.vapid_public_key
Enforcement         PushConfigService.rotateKeyPair writes the new pair and sets
                    disabled_at/disabled_reason = KEY_ROTATED on every live
                    subscription carrying a different key in ONE withScopedDb
                    transaction: the push service validates the signature against
                    the key the subscription was created with, so a new pair with
                    live old subscriptions is an interface listing devices it
                    cannot reach. WebPushSender re-checks the stored key before
                    every send, so an interrupted rotation cannot produce an
                    endless stream of 403s either.
Concurrency scope   per instance
Retry semantics     Re-running a rotation mints another pair and retires again;
                    idempotent in effect, not in identity.
Failure response    The count of retired devices is part of the response and of
                    the confirmation dialog, not a log line.
Required tests      push-config.service.spec.ts asserts both writes share one
                    transaction (by transaction identity, not call count);
                    web-push-sender.service.spec.ts asserts the pre-send check.
Status              enforced
```

### INV-PUSH-004 -- a push failure is reported, never raised

```text
Statement           A delivery failure does not roll back the operation that
                    produced the notification, and a subscription that cannot be
                    delivered to stops being attempted.
Source of truth     the PushSendOutcome returned by WebPushSender;
                    push_subscriptions.failure_count / disabled_at
Enforcement         WebPushSender never throws: every transport error is
                    classified and returned. Sends happen outside any
                    transaction, after the reads that selected the targets, and
                    each outcome is written in its own short transaction --
                    the ordering rule of docs/external-side-effects.md section
                    4a. 404 and 410 retire the device immediately (GONE);
                    everything else is transient and bounded by
                    MAX_CONSECUTIVE_FAILURES (FAILING), because retiring on 401
                    or 403 would empty every device list in the deployment over
                    one bad key or clock.
Concurrency scope   per subscription
Retry semantics     A success resets failure_count; the bound is on consecutive
                    failures, not on lifetime attempts.
Crash semantics     A crash between the send and the outcome write loses that
                    attempt's bookkeeping, not the notification. There is no
                    delivery ledger yet -- see docs/external-side-effects.md.
Required tests      web-push-sender.service.spec.ts (the full status table, and
                    that a bare non-Error rejection still resolves);
                    push-subscription.service.spec.ts (per-device outcomes are
                    reported rather than thrown).
Status              enforced
```

### INV-PUSH-005 -- a subscription is instance-bound, not portable

```text
Statement           A backup neither exports nor restores push subscriptions or
                    the instance key pair.
Source of truth     INTENTIONALLY_EXCLUDED_TABLES in
                    backend/src/backup/export-table-queries.ts
Enforcement         Both push tables are listed there, and neither appears in
                    RESTORE_PLAN. The failure being designed against is concrete:
                    a production backup restored into a test instance would hand
                    that instance the endpoints and keys needed to push to real
                    phones. Devices re-subscribe, which costs one click and is
                    the only way the new instance obtains a subscription the push
                    service will accept under its own VAPID key.
                    push_subscriptions.vapid_public_key is the second line of
                    defence: a row that did arrive by some other route carries a
                    key this instance does not hold and is skipped by the sender.
Concurrency scope   per instance
Required tests      The backup integration spec's coverage check fails on a
                    schema table that is in neither the export queries nor the
                    exclusion set, so a future migration cannot quietly start
                    exporting these.
Status              enforced
```

## Platform

### INV-PROVIDER-001 -- an unreachable provider stops being called, and is reported once

```text
Statement           A provider that stops answering stops being called: after
                    five transport failures inside a five-minute window no
                    request leaves the process until a single timed probe is
                    admitted. One outage
                    episode produces at most one alert email and one all-clear,
                    across replicas and across restarts.
Source of truth     The per-process ProviderCircuit decides whether to call out;
                    provider_health decides what has been said about it.
Enforcement         Not calling: ProviderCircuit's threshold over a sliding
                    time window (a consecutive run is not countable against a
                    provider that answers headers and stalls bodies), plus an
                    exclusive
                    half-open probe slot (bounded by PROBE_TIMEOUT_MS so a caller
                    that never reports cannot hold it for the life of the
                    process); assertAvailable runs before the concurrency gate,
                    so a refusal costs no socket. Reporting once: a single
                    conditional UPDATE on provider_health claims the notice
                    (state = 'down' AND outage_notified_at IS NULL AND
                    outage_started_at <= now() - 15min AND (last_notified_at IS
                    NULL OR last_notified_at <= now() - 6h) RETURNING), so the
                    claim is the serialization point rather than a read followed
                    by a write. The upsert preserves outage_started_at while the
                    stored state is 'down', which is what makes the 15-minute
                    gate survive the restart loop an outage provokes. Log volume:
                    ProviderHealthService.logFailure is rate-limited per provider
                    and silent for a refused call.
Concurrency scope   provider key (breaker: per process; notification: global)
Retry semantics     Refusals and successes are idempotent. A recovery clears the
                    episode marker, and last_notified_at is never cleared, so a
                    flapping provider cannot mail a pair per flap.
Crash semantics     The alert is at most once: the claim commits before SMTP is
                    called, so a process killed in between loses that notice --
                    deliberate for a monitoring email (the duplicate is the
                    failure mode being designed against), and the provider
                    becomes notifiable again once the 6-hour floor elapses. The
                    breaker's own state is process-local by design and resets on
                    restart; the durable episode start is what stops that reset
                    from re-arming the alert.
Failure response    ProviderUnavailableError to the caller, which every provider
                    client turns into its usual null/empty result -- an outage
                    leaves data unpriced, never a failed user request.
Required tests      Present: provider-circuit.spec.ts, provider-health.service
                    .spec.ts, provider-outage-alert.service.spec.ts,
                    provider-call.guard.spec.ts, the end-to-end pair in
                    yahoo-finance.service.spec.ts, and -- for the two properties
                    that live in SQL rather than in TypeScript --
                    test/integration/provider-health.integration.spec.ts against
                    a real PostgreSQL: the upsert's CASE preserving
                    `outage_started_at` across a restart, and three concurrent
                    sweeps producing exactly one email. That spec is what caught
                    the claim being read as `result[0]` when the driver returns
                    `[rows, rowCount]` for an UPDATE -- every unit test passed
                    against a mock that returned the flat shape, and in
                    production the send threw with the claim already committed.
                    Owed: nothing exercises two *processes*, so the exclusion is
                    proven across concurrent transactions rather than across
                    replicas.
Status              enforced
```

### INV-ALERT-001 -- a system alert is raised once, and only the insert winner emails

```text
Statement           A system-level alert (BACKUP_FAILED, JWT_SECRET_WEAK,
                    PROVIDER_OUTAGE, SMTP_FAILURE, SCHEDULED_POST_FAILED, ...)
                    is materialized at most once per (recipient, dedupe key)
                    however many replicas raise it, and its admin email is sent
                    only by whichever replica's INSERT actually created the row.
                    SMTP_FAILURE never emails at all.
Source of truth     notifications.dedupe_key under the partial unique index
                    idx_notifications_dedupe (user_id, dedupe_key) WHERE
                    dedupe_key IS NOT NULL (migration 170). The fingerprint
                    index from migration 140 cannot arbitrate these rows: it
                    keys on budget_id, NULL for every system alert, and NULL
                    never equals NULL in a unique index.
Enforcement         SystemAlertService.insertAlert asks
                    NotificationService.create, whose INSERT ... ON CONFLICT DO
                    NOTHING RETURNING id names no conflict target and so is
                    arbitrated for these rows by the dedupe index; the email leg
                    runs only where create returned a row. shouldEmail refuses
                    SMTP_FAILURE unconditionally.
                    The provider pair additionally sits behind provider_health's
                    conditional-UPDATE claim, so its episode semantics are
                    unchanged.
Concurrency scope   (user_id, dedupe_key)
Retry semantics     Raising the same alert again inside its dedupe bucket is an
                    idempotent no-op; the next bucket (day, week, or episode)
                    raises it afresh while the condition persists. The 30-day
                    purge frees the key, so a standing condition re-alerts --
                    intended, see docs/specs/system-alerts.md.
Crash semantics     The email is at most once: a process killed between the
                    insert committing and SMTP accepting loses that email; the
                    in-app row survives as the durable notice. Same trade as
                    INV-PROVIDER-001, same reason.
Failure response    raiseAdminAlert/raiseUserAlert never throw -- an alert is a
                    side reporting channel, and its failure is logged and
                    swallowed so it cannot end the sweep that noticed the
                    original problem.
Required tests      system-alerts/system-alert.service.spec.ts (fan-out,
                    insert-loser sends no email, SMTP_FAILURE never emails,
                    never throws); test/integration/system-alert-dedupe
                    .integration.spec.ts against a real PostgreSQL (concurrent
                    same-key raises produce one row per admin; the partial-index
                    ON CONFLICT target is accepted by the real planner, which a
                    mocked query cannot prove).
Status              enforced
```

### INV-NOTIFY-001 -- one producer door and shared restore bounds

```text
Statement           Producers write through NotificationService.create. Restore
                    owns its archive IDs, timestamps and conflict handling, but
                    applies the same title, dedupe-key and target length bounds.
Source of truth     src/notification-center/notification-bounds.ts
Enforcement         notification-write-door.spec.ts scans tracked backend source
                    for raw table writes and Notification repository writes,
                    excluding the producer door, delete-my-data and restore.
                    Its comment stripper and allowlist are checked both ways.
                    The restore's dynamic table INSERT cannot be resolved by
                    that scan. It calls boundRestoredNotification instead;
                    notification-restore-bounds.spec.ts exercises the INSERT
                    parameters through BackupRestoreDatabaseService.insertRows.
                    Malformed field types are rejected by preflight validation
                    before authentication, staging and destructive SQL.
                    Targets are length-bounded here and validated for same-origin
                    navigation again by consumers in the app and service worker.
Concurrency scope   n/a -- deterministic field normalization
Retry semantics     Bounds are deterministic and idempotent. Restore keeps its
                    existing ON CONFLICT DO NOTHING policy.
Crash semantics     Restore SQL remains inside its existing transaction.
Failure response    Overlong titles/keys are truncated with a log; overlong
                    targets become null. Invalid field types produce HTTP 400
                    before destructive SQL or consuming an OIDC artifact.
Required tests      notification-write-door.spec.ts (producer writer scan);
                    notification.service.spec.ts (producer bounds/conflicts);
                    notification-restore-bounds.spec.ts (dynamic restore insert);
                    backup.service.spec.ts (preflight rejection ordering).
Why it exists       Separate producers previously applied different rules, and
                    the generic restore bypassed every producer-side bound.
Status              enforced -- producer and restore use shared field bounds;
                    the dynamic insert is checked behaviorally, not inferred
                    from a literal-table source scan.
```

### INV-PUSH-007 -- UnifiedPush rides the one Web Push sender

```text
Statement           A UnifiedPush subscription is a Web Push subscription (an
                    endpoint at a distributor plus the RFC 8291 keys, signed
                    under this instance's VAPID pair), so it is delivered by
                    WebPushSender and nothing else; no second transport importer
                    exists in src/.
Source of truth     src/push/web-push-sender.service.ts (the only importer of
                    `web-push`); docs/specs/notification-preferences.md §15.
Enforcement         push-secret.guard.spec.ts scans src/ for a second `web-push`
                    importer or `sendNotification` caller and fails on one.
Concurrency scope   n/a -- a static property of the source
Failure response    n/a
Required tests      push-secret.guard.spec.ts
Why it exists       Delivery isolation (discussion #1291): a business feature asks
                    for a notification and never imports a transport, so a new
                    wire arrives without any producer changing -- and a second
                    sender would be a second place the private key is handed to.
Status              enforced
```

### INV-PUSH-008 -- a transport gates its own wire's devices

```text
Statement           The per-category `push` toggle reaches web-push devices only
                    and `unifiedpush` reaches UnifiedPush devices only. A user
                    with `push` on and `unifiedpush` off is never delivered to
                    on a distributor endpoint, and the reverse.
Source of truth     push_subscriptions.transport (migration 184), read by
                    PushSubscriptionService.sendToUser's transport filter;
                    NotificationDispatchService.fanOut builds the set from
                    resolveNotificationDelivery.
Enforcement         Two halves, each tested: the dispatch passes exactly the
                    enabled set (notification-dispatch.service.spec.ts, the
                    four-combination matrix) and the service applies it as
                    `transport IN (...)` on the device query, with an empty set
                    reaching no database at all
                    (push-subscription.service.spec.ts). `sendTest` deliberately
                    passes no filter: a test send asks whether ANY device works.
Concurrency scope   per user, per notification
Failure response    A device on a wire the user gated off is never queried, so
                    there is nothing to fail.
Required tests      notification-dispatch.service.spec.ts (the set);
                    push-subscription.service.spec.ts (the filter, the empty set,
                    the stored transport on subscribe).
Why it exists       The two channels ride one encrypted wire and differ only by
                    which devices they reach -- so the FILTER is the consent
                    boundary. Without a service-layer test the first revision of
                    §15 shipped with the filter undetected by any mutation.
Status              enforced
```

### INV-PUSH-009 -- an unsupported channel is forced off at resolution

```text
Statement           A channel a matrix category does not expose
                    (NOTIFICATION_CATEGORY_CHANNELS) resolves to OFF in
                    resolveNotificationDelivery whatever the stored row holds,
                    so a value written to an unsupported cell can never become a
                    delivery nobody asked for.
Source of truth     NOTIFICATION_CATEGORY_CHANNELS in
                    notification-preference.service.ts, mirrored on the client
                    and returned per row as `supportedChannels`.
Enforcement         resolveNotificationDelivery ANDs every channel with its
                    support flag; notification-preference.service.spec.ts proves
                    SYSTEM's email stays off with the master switch on and a
                    stored `true`; notification-preferences.contract.test.ts
                    holds the client mirror equal, reading every channel the
                    backend declares rather than a fixed list.
Concurrency scope   n/a
Failure response    n/a
Required tests      notification-preference.service.spec.ts;
                    notification-preferences.contract.test.ts.
Why it exists       SYSTEM exposes push only -- its email is the admin fan-out's
                    own severity-driven path -- and a cell that renders "not
                    applicable" must also be one whose stored value is inert.
Status              enforced
```

### INV-PUSH-010 -- a UnifiedPush endpoint is a server-outbound URL, bounded to one transport list

```text
Statement           A distributor endpoint is validated exactly as a browser
                    endpoint is (IsPushEndpoint: https floor + SSRF resolve
                    bounded inside the check), and `transport` is bounded to
                    PUSH_TRANSPORTS -- one list held equal across the DTO, the
                    CHECK constraint and the client union.
Source of truth     src/push/dto/create-push-subscription.dto.ts (`@IsIn`);
                    push_subscriptions_transport_check in database/schema.sql
                    and migration 184; PUSH_TRANSPORTS in the entity and in
                    frontend/src/lib/push.ts.
Enforcement         The one controller line that registers a subscription passes
                    the validated DTO; push-transport.contract.spec.ts holds the
                    constant equal to the CHECK's literal set and the default,
                    and push-transport.contract.test.ts (frontend) holds the
                    client array equal to the entity's.
Concurrency scope   n/a
Failure response    A transport outside the list is refused by the DTO before
                    any write; a drift between the copies fails the contract
                    tests rather than surfacing as a 23514 the subscriber sees
                    as a generic 500.
Required tests      push-endpoint validator specs (unchanged);
                    push-transport.contract.spec.ts;
                    push-transport.contract.test.ts.
Why it exists       An endpoint is a URL the server will POST to (CWE-918), and
                    a list that means something is written once in the place
                    that can check it.
Status              enforced
```

### INV-PUSH-011 -- a held device receives nothing until its own account resumes it

```text
Statement           A device whose account signed out of its browser from the
                    header is HELD: no push is sent to it, and none is queued,
                    until the same account signs in on that browser again. Only
                    that account can lift the hold.
Source of truth     push_subscriptions.held_at (NULL = deliverable)
Enforcement         Delivery: sendToUser and sendTest select
                    `held_at IS NULL` beside `disabled_at IS NULL`, so a held
                    row is never attempted (and so never counted as failing,
                    INV-PUSH-004). Hold: PushSubscriptionService.hold is one
                    UPDATE bound to `id AND user_id AND disabled_at IS NULL`,
                    404 on no row. Resume: only the subscribe upsert clears
                    held_at, on its DO UPDATE arm, whose
                    `WHERE push_subscriptions.user_id = EXCLUDED.user_id` is the
                    INV-PUSH-001 guard -- another account's subscribe on the
                    endpoint is a 409 that leaves the hold in place. Client:
                    holdPushForSignOut keeps the browser subscription only when
                    the hold request resolved; any refusal, a missing row, an
                    older backend's 404, a delegate's 403 or an elapsed bound
                    releases the subscription instead, so a signed-out browser
                    never keeps one whose row still delivers.
                    resumePushAfterSignIn acts only on a marker flagged held
                    that names the signed-in user.
Concurrency scope   per row. A fan-out that read the row before the hold
                    committed still delivers that one push: the same window as
                    the delete the hold replaced.
Retry semantics     Safe: holding a held row only moves held_at; resuming is a
                    re-registration and idempotent.
Failure response    Hold: 404 on a foreign, missing or retired row, and the
                    client releases. Resume: a server refusal releases the
                    browser subscription; no answer leaves the hold for the next
                    page load. A hold nobody resumes is deleted by
                    purgeRetiredDevices after HELD_DEVICE_RETENTION_DAYS (15).
Required tests      push-subscription.service.spec.ts (hold binds id and
                    user_id and 404s; the upsert clears held_at on its guarded
                    arm; both fan-outs query heldAt IsNull; sendTest over held
                    devices alone is noDevices; the sweep's cutoff);
                    push-hold.integration.spec.ts (under RLS enforcement:
                    another account cannot hold or lift the hold, the owner's
                    subscribe resumes it, the fan-out skips it, the sweep
                    removes a backdated hold); push.test.ts (the
                    holdPushForSignOut and resumePushAfterSignIn truth tables).
Why it exists       Signing out used to throw the subscription away, so push
                    stayed off on that browser after the same person signed back
                    in. The bell already holds every notification, so a skipped
                    push loses nothing the reader cannot see on return.
Status              enforced
```

### INV-DISPATCH-001 -- the dispatch seam never writes a row

```text
Statement           NotificationDispatchService.notify writes nothing itself; it
                    calls NotificationService.create and fans out from what the
                    door returned.
Source of truth     src/notifications/notification-dispatch.service.ts
Enforcement         notification-write-door.spec.ts (the scan admits no writer
                    but the door); notification-dispatch.service.spec.ts asserts
                    `create` is what is called with the producer's input.
Concurrency scope   n/a
Failure response    n/a
Required tests      notification-write-door.spec.ts;
                    notification-dispatch.service.spec.ts.
Status              enforced
```

### INV-DISPATCH-002 -- the in-app row is always written

```text
Statement           Every `notify` writes the bell row regardless of the matrix
                    or the throttle: a category with push and email both off
                    still bells, and a throttled fan-out still leaves the row.
Source of truth     notify: `create` runs before, and independently of, fanOut.
Enforcement         notification-dispatch.service.spec.ts ("always writes the
                    in-app row even with push and email both off").
Concurrency scope   per notification
Failure response    The row stands; only the fan-out is skipped.
Required tests      notification-dispatch.service.spec.ts.
Why it exists       The maintainer's ruling (spec §3/§4): the bell is the record;
                    a first throttle draft dropped the row and was reverted.
Status              enforced
```

### INV-DISPATCH-003 -- the throttle gates the fan-out only, and never an escalation

```text
Statement           A per-category cooldown suppresses only notification-mode
                    push/email; never the in-app row, never a report email, and
                    never a notification whose severity strictly exceeds every
                    prior in the window.
Source of truth     NotificationDispatchService.notify: when the throttle is
                    active, pg_advisory_xact_lock(notif-fanout:<user>:<category>)
                    is taken BEFORE the row is written, and priorInWindow decides
                    on the same manager, in the same transaction.
Enforcement         The lock is held across the write and the decision, so the
                    later of two same-category deciders on different replicas
                    blocks until the earlier row is committed and then sees it
                    (D7). Taken after the commit -- the first version -- it
                    serialised nothing: B could commit and decide before A's row
                    was visible, and A then decided against B's later created_at.
                    "Prior" is every other live same-category row in the
                    window, excluded by id -- never by created_at ordering,
                    which is the transaction's BEGIN time and can put the later
                    lock-holder's row first. The decision precedes the caller's
                    onWritten follow-up. A reminder's re-emit (data.reminderId)
                    sits outside the cooldown on both sides: it takes no lock and
                    no decision, and it is never a prior for anything else --
                    the cooldown governs producers, not the user's own schedule.
                    The EXISTS query carries severitiesAtOrAbove so an
                    escalation never matches.
                    notification-dispatch.service.spec.ts holds the lock -> write
                    -> decide -> hook order, the id exclusion, the lock on both
                    the push and the email path, the window-0 short-circuit, and
                    the escalation set.
Concurrency scope   per (user, category), across replicas
Failure response    A suppressed fan-out is a skipped send; the row is already
                    committed.
Required tests      notification-dispatch.service.spec.ts;
                    test/integration/notification-dispatch-throttle-race.integration.spec.ts
                    (two same-category events on two connections: both rows,
                    one send).
Status              enforced
```

### INV-DISPATCH-004 -- a delivery failure never reaches the producer

```text
Statement           A failed push or email neither rolls back nor surfaces
                    through the notification it is about: `notify` resolves with
                    the committed row and logs the failure, whether the caller
                    awaited the fan-out or detached it.
Source of truth     notify's `.catch` on the fan-out promise;
                    PushSubscriptionService.sendToUser is non-throwing.
Enforcement         notification-dispatch.service.spec.ts ("never lets a fan-out
                    failure escape", and the detached-mode failure case).
                    The row is committed by `create` before any fan-out runs, so
                    there is nothing a rollback could reach.
Concurrency scope   per notification
Failure response    Logged once with the row id; the bell row stands.
Required tests      notification-dispatch.service.spec.ts.
Why it exists       A read-path producer (bill reminders on GET /notifications)
                    detaches the fan-out so a stalled push endpoint cannot hold
                    the reader; the guarantee has to hold on that path exactly
                    as on the awaited one.
Status              enforced
```

### INV-PORTMOVE-007 -- a flow is worth its own day's rate

```text
Statement           The external cash flow subtracted from a portfolio movement
                    is converted per (date, currency) at the rate of the date the
                    cash crossed the boundary, never at the rate of the day the
                    producer happens to run. A pair with no rate on its own date
                    makes the flow unknown, which withholds the movement.
Source of truth     transactions (the dated subtotals) and exchange_rates.
Enforcement         loadExternalFlowSubtotals({ perDay: true }) supplies the date;
                    foldExternalFlow takes rateFor(currency, date) and both
                    callers -- PortfolioMovementAlertService.externalFlow and
                    DailyMovementService.flowOn -- resolve that date's rate
                    through the one FX door (ExchangeRateService.getRateForDate /
                    convertAtDate, INV-FX-001). The fold accumulates integer
                    1/10000 units, so a many-day window does not drift. There is
                    no window to convert without a baseline date, so
                    decideMovement's baselineDateKnown arm replaces an undated
                    baseline instead of measuring a period against it.
Concurrency scope   per user, per run
Retry semantics     Read-only and idempotent: a re-run resolves the same dates.
Crash semantics     No write precedes the decision; a crash leaves the baseline.
Failure response    complete: false, missingPairs naming the pair AND the day;
                    the producer withholds and does not advance the baseline.
Required tests      notification-center/portfolio-flow.util.spec.ts (the fold),
                    notification-center/portfolio-movement-alert.service.spec.ts
                    (the dates the resolver is asked for),
                    test/integration/portfolio-movement-flow.integration.spec.ts
                    (the same rows through real SQL).
Why it exists       The producer converted a whole window at the run day's rate,
                    so a Monday run priced Friday's and Saturday's deposits at
                    Monday's close and reported the weekend's FX move as a market
                    return (kenlasko/monize#1391).
Status              enforced
```

### INV-PORTMOVE-008 -- a late close restates the baseline, never the period's move

```text
Statement           Every stored movement baseline records, per security held in
                    a non-zero quantity, the close that valued it and that
                    close's date. A baseline position whose close was more than
                    LATE_PRICE_TOLERANCE_DAYS (4) older than the baseline date,
                    and whose latest observation is now a different one, is a
                    late close: baselineQuantity x (newClose - oldClose) at
                    today's rate is added to the baseline, the movement is
                    measured against the restated baseline, and the restatement
                    is named in the alert. A carried close that is still the
                    latest neither restates nor withholds; the baseline advances
                    on every complete run.
Source of truth     security_prices (the observation that priced the position);
                    notification_portfolio_state.baseline_positions (the
                    observation that priced it at the baseline).
Enforcement         PortfolioService.getLatestPriceObservations returns the dated
                    form of the query getLatestPrices already ran, so the
                    snapshot and the comparison read the very rows that produced
                    the value; snapshotPositions and latePriceAdjustment
                    (notification-center/portfolio-price-freshness.util.ts) are
                    the policy and decideMovement applies the restatement before
                    the arithmetic. A baseline with no capture date or no closes
                    is replaced (baselineDateKnown / baselinePositionsKnown
                    arms) rather than compared.
Concurrency scope   per user, per run
Retry semantics     Idempotent: a second run the same day recomputes the same
                    figures from the same rows; the dedupe key holds one alert.
Crash semantics     The baseline and its closes are one INSERT ... ON CONFLICT
                    statement, so they cannot disagree.
Failure response    A late close that cannot be valued: no notification, and the
                    baseline moves to today's complete value (keeping the closes
                    that made it unknown would stall every later run); the
                    producer logs the securities it could not value.
Required tests      notification-center/portfolio-price-freshness.util.spec.ts,
                    notification-center/portfolio-movement.util.spec.ts (the
                    arm's position in the order),
                    notification-center/portfolio-movement-alert.service.spec.ts,
                    test/integration/portfolio-movement-flow.integration.spec.ts
                    (the closes round-trip through the JSONB column).
Why it exists       A carried close contributes the same figure to both ends of
                    the comparison only until its replacement arrives; the run it
                    changes on books the whole catch-up as one day's market move
                    -- the 94% "movement" in kenlasko/monize#1391. The first fix
                    withheld the run and kept the baseline while any held close
                    predated the baseline date, so one holding priced by hand
                    silenced the alert for good (kenlasko/monize#1435).
                    Restating the baseline removes the catch-up without refusing
                    the period.
Status              enforced
```

### INV-RLS-001 -- enforced mode refuses a privileged role

```text
Statement           Under RLS_MODE=enforce the application refuses to serve
                    traffic on a role that can bypass row-level security --
                    including membership reachable via SET ROLE, not only the
                    role's own attributes.
Enforcement         A single classifier refuses a privileged role at startup.
                    common/db/runtime-role-check.ts (assertRuntimeRoleSafe) reads
                    pg_roles for rolsuper/rolbypassrls/rolreplication/rolcreaterole/
                    rolcreatedb, database ownership, owned policied tables,
                    SET ROLE-reachable exempt contexts, inherited owner roles and
                    forbidden predefined-role memberships (pg_has_role, transitive).
                    Wired at both call sites: main.ts about its own connection
                    (process exit on violation -- "refuse to boot") and db-init.ts
                    about the configured role by name (assertRuntimeRoleSafeByName).
Concurrency scope   global, at startup
Failure response    Refuse to boot.
Required tests      Present: runtime-role-check.spec.ts (unit, incl. superuser,
                    BYPASSRLS and inherited-membership cases) and a live-catalog
                    integration spec.
Status              enforced
```

This is the backstop for the entire RLS design: if enforced mode is switched on
with a misconfigured role, startup now refuses rather than serving silently. Two
adjacent items are their own concerns, not this invariant's: delegation's
cross-user lookups (a candidate below) and whether `db-init` / `db-migrate` are
serialized across replicas -- `common/db/advisory-locks.ts` now exists and that
sub-point warrants its own re-check.

A refusing role is only half the containment; the policies have to refuse too.
The `account_delegates` and `account_delegate_grants` `WITH CHECK` repeated
their `USING` read arms until migration `20261022142820`, so a delegate-side
session could issue itself a delegation from any owner and read that owner's
ledger through the joint read arms (A26-M06). They now admit a write only from
the owner's own session and a grant only over the owner's own account
(`docs/row-level-security-contract.md` section 5). The status above stays
`enforced`: it covers the role check, which this did not change. The joint
read arms still trust any active delegation whose delegate is the real user
while that user acts for a different owner (D-S04-01, not closed here).

### INV-CACHE-001 -- a money-moving write invalidates its caches

```text
Statement           A write that changes money invalidates every client cache
                    family derived from transactions, and so does a write that
                    changes what those figures are derived from without being a
                    ledger row: a recategorisation (category reassign, payee
                    category backfill), a stored price, a security's currency,
                    an exchange rate, the reporting currency or timezone, an
                    import. A read in flight across the write never writes its
                    pre-write answer back.
Enforcement         invalidateBalanceCaches (frontend lib/apiCache.ts) drops the
                    accounts:, investments: AND budgets: prefixes -- every
                    transaction-derived family. The valuation-input and
                    recategorising writes call it too; a reporting-currency or
                    timezone change and every import call clearAllCache. Every
                    cached read goes through dedupe, whose per-key generation
                    refuses a result that raced an invalidation; getCached and
                    setCache are for tests, and patchCached is the one in-place
                    rewrite. The cache layer is mostly
                    frontend, which is why the function name does not appear in
                    backend/src. The server holds one derived cache of its own,
                    the portfolio-summary memo
                    (backend/src/securities/portfolio-summary-memo.ts), and it
                    joins the same rule: invalidatePortfolioSummary(userId) runs
                    on NetWorthService.triggerDebouncedRecalc and
                    recalculateAccount -- the post-commit seam every
                    money-moving write already passes through, immediately
                    rather than on the debounce timer -- and on each price write
                    seam, a restore, a demo reset and an undo or redo. The
                    entries are process memory, but the invalidation is not: it
                    is announced on the EVENT_BUS
                    (PORTFOLIO_SUMMARY_INVALIDATION_CHANNEL, wired by
                    PortfolioSummaryInvalidationBridge) and every replica drops
                    the user's entries, so a read round-robined to a replica
                    that did not serve the write no longer answers from a
                    valuation taken before it. NOTIFY can be lost, so the 60 s
                    TTL remains the bound rather than the mechanism;
                    docs/backend/securities-and-providers.md states which one
                    covers what.
                    An undo or redo is a money-moving write like the one it
                    reverses: every ActionHistoryService handler that moves a
                    balance or a holding returns the accounts it moved (a
                    transaction create's, edit's and delete's; a transfer's
                    legs; an investment row's brokerage and cash accounts; a
                    bulk change's rows; an account edit that restores the
                    opening balance or the acquisition date; an account a
                    delete's undo restores, whose snapshots the delete took
                    with it; a rule run's and
                    a scheduled posting's removed rows), and undo and redo
                    dispatch NetWorthService.triggerDebouncedRecalc for each
                    after the commit, never inside it
                    (recomputeMovedAccounts), the dispatch the forward write
                    makes. Holdings are rebuilt inside the undo's transaction,
                    as the forward write rebuilds them, and the client clears
                    every cache family on an undo or redo
                    (frontend lib/action-history.ts, clearAllCache).
Concurrency scope   per browser tab; per pod for the server-side memo's
                    entries, deployment-wide for its invalidation
Failure response    a saved transaction drops the budget cache, so the progress
                    bar reflects the write.
Required tests      Present: frontend cache-prefix-classification.guard.test.ts
                    requires every cache prefix to declare itself transaction-
                    derived (and be dropped) or reference-data (and be kept), so a
                    new family cannot default to stale; balance-cache.guard.test.ts
                    parses every apiClient.post|put|patch|delete call in src/,
                    works out its route, and fails one whose API method does
                    not invalidate unless the route, and where another verb on
                    it moves money the verb, is classified with its reason as
                    moving no money (MOVES_NO_MONEY), so a new write is held
                    from its first commit unless it lands on a route already
                    classified for its verb; it requires
                    clearAllCache() on the routes that change what every
                    figure is derived from (CLEARS_EVERYTHING: the reporting
                    currency and timezone save, data deletion, imports, a
                    restore, undo and redo, an assistant action, a review
                    approval) and fails a classification no write uses; the
                    same classification guard fails
                    a getCached or setCache call outside apiCache.ts; one lib
                    case per channel (categories, payees, tags, investments,
                    exchange-rates, user-settings, import, import-mny) and a
                    race case in investments and budgets;
                    backend portfolio-summary-memo.spec.ts and the memo cases in
                    portfolio.service.spec.ts require an invalidated user to
                    recompute while another user's entry survives;
                    portfolio-summary-invalidation.bridge.spec.ts requires the
                    drop to be announced, an announcement to be applied without
                    answering it, and a refused announcement to leave the local
                    drop standing. The cross-replica hop itself is proved by the
                    CLUSTER_MODE=multi E2E shard, where the write and the read
                    land on different replicas. The "net-worth recompute after
                    an undo or redo (INV-CACHE-001)" block of
                    action-history.service.spec.ts requires each balance-moving
                    undo and redo handler to dispatch the recompute for exactly
                    the accounts it moved, after the commit, and none for a
                    refused undo or an account edit that moves no figure;
                    action-history.rule-run.spec.ts and
                    action-history.scheduled-posting.spec.ts hold the same for
                    a rule run and for a posted transaction, transfer and trade.
                    A new handler cannot skip it: movedAccountIds is a required
                    field of MovedAccountId (action-history/moved-account.ts),
                    the brand recalculateBalance and rebuildHoldings return, so
                    every executeUndo case states it or tsc fails, and
                    moved-account.guard.spec.ts fails a method that drops a
                    recompute's accounts or runs one without returning them.
                    Which fields of a preference save clear the cache is a
                    branch a scan cannot evaluate; user-settings.test.ts holds
                    it.
Status              enforced
```

### INV-DAYNOTE-001 -- one note per day, written without reading first

```text
Statement           A calendar date is covered by at most one of a user's notes,
                    and a save neither loses a concurrent save nor fails on a
                    constraint it did not expect.
Enforcement         A note covers note_date through end_date inclusive, so the
                    rule is about ranges rather than rows. The mechanism is the
                    exclusion constraint ex_calendar_day_notes_user_span --
                    EXCLUDE USING gist (user_id WITH =, daterange(note_date,
                    end_date, '[]') WITH &&), which needs btree_gist for the
                    equality half. CalendarDayNotesService.upsert is how it is
                    used: ONE statement inside withScopedDb whose CTEs resolve
                    the row covering the anchor day, update it if there is one
                    and insert if there is not. There is no read before the
                    decision, so there is no window between them. The anchor is
                    the day the panel was showing rather than the span's first
                    day, which is what lets one request move either end of a
                    span instead of a delete and a create with a gap between
                    them. The row is RETURNINGed rather than echoed from the
                    request, so a client adopts what was actually stored.
Concurrency scope   per (user, daterange) -- the constraint's own scope, which is
                    wider than a row: two saves that touch no common row still
                    serialize when their spans meet.
Failure response    two saves of the same day serialize; the later body wins and
                    carries the later updated_at. Two concurrent CREATES for one
                    day both find no target and both insert, and the constraint
                    refuses the second with SQLSTATE 23P01, which the service
                    reports as 409 rather than 500. A span that runs over another
                    of the caller's notes is the same 409. A DELETE of a day
                    holding no note succeeds -- idempotent, because the caller
                    asked for a state it already has; a DELETE of a day a span
                    covers removes the whole span.
Required tests      Present: calendar-day-notes.service.spec.ts asserts the write
                    is one statement resolving by BETWEEN, and that 23P01 becomes
                    a 409 while any other database error passes through;
                    day-note-span.spec.ts holds the three span rules the route
                    parameter takes part in; calendar-day-note.contract.spec.ts
                    holds the length limit and the span bound across the
                    constants, the DTO and the column CHECKs, and the exclusion
                    constraint across schema.sql and its migration. All are
                    supporting -- a unit spec sees the SQL, never the race.
                    Missing: the PG integration test that the constraint exists
                    and the upsert round-trips, and the two-connection test that
                    two concurrent upserts of one day leave one row. Task Q2 of
                    the calendar plan owes both.
Status              enforced
```

### INV-RELEASE-001 -- one revision

```text
Statement           The tested commit, the published image's revision, the pushed
                    release commit and the release tag identify one source
                    revision, or a later full gate verifies the final revision.
Source of truth     the git commit SHA
Enforcement         Partial. The image half is right: prepare-release resolves
                    the SHA once in a job that creates no commit and threads it
                    into the build arg and the OCI revision annotation, and
                    cosign, the SBOM attestation and the Trivy gate all target
                    the digest. The git half is not: the release job pushes a
                    "[skip ci]" version-bump commit to protected main with an
                    admin PAT, nothing re-runs the gate on it, and gh release
                    create with no --target tags the branch tip.
Concurrency scope   global -- one release at a time, not currently enforced
Retry semantics     A re-run after a partial release may bump the version twice;
                    nothing detects an already-published version.
Crash semantics     A failure between the image push and the version-bump commit
                    leaves a published image no tag refers to.
Failure response    Refuse to tag rather than tag an unverified revision.
Required tests      A workflow self-test asserting the bump commit's parent is the
                    tested SHA and its diff touches only version manifests.
Status              partial
```

`docs/release-integrity.md` has the full rules and gap register, including
REL-001's blanket pass-with-no-tests rule and what still remains unenforced
under REL-002.

### INV-MIGRATION-001 -- numeric prefix order, and a prefix that cannot collide

```text
Statement           Every place that orders database/migrations/*.sql orders
                    them by the NUMERIC value of the filename prefix, then by
                    the full filename; and a migration added after 2026-09-05
                    carries a YYYYMMDDHHMMSS_ prefix (the UTC second of
                    authoring), so two authors working in parallel cannot
                    produce the same prefix. The NNN_ files are historical:
                    never renumbered, never added to.
Source of truth     The filename. schema_migrations keys on it, so a rename is
                    a migration no database has recorded.
Enforcement         backend/src/common/db/migration-filename.ts is the one
                    definition of the prefix grammar and the comparator; the
                    runner (db-migrate.ts), the integration harnesses
                    (rls-setup.ts, migration-path.integration.spec.ts,
                    migration-table-renames.spec.ts), the migration lint and
                    scripts/check-migration-prefixes.mjs import it (the two
                    .mjs scripts through Node type stripping);
                    scripts/verify-schema.sh reproduces it with `sort -n` and
                    migration-filename.spec.ts runs that pipeline against the
                    comparator. The same spec fails a bare .sort() over a
                    migrations listing anywhere under backend/ or scripts/, and
                    holds LEGACY_PREFIX_CEILING equal to the directory's real
                    maximum in both directions. check-migration-prefixes.mjs
                    (Documentation vs Manifests job) refuses a duplicate prefix
                    outside the six grandfathered pairs, a new NNN_ file (by
                    ceiling with no git, by base comparison with it), a
                    timestamp that is not a real UTC instant between adoption
                    and now, and a base-branch migration gone missing.
Concurrency scope   global (one directory, every branch)
Retry semantics     n/a
Crash semantics     n/a
Failure response    db-migrate refuses to start on a filename it cannot order;
                    CI fails on any of the check's findings.
Required tests      migration-filename.spec.ts (unit, fixture the string sort
                    gets wrong, shell equivalence, directory, source scan);
                    db-migrate.spec.ts (runner applies the mixed-width fixture
                    in numeric order and refuses an unparseable name).
Why it exists       Prefixes collided eight times under the counter (022, 068,
                    075, 116, 117, 124, then 165 and 166 within nine hours)
                    because two branches read the same maximum; and the
                    runner's readdirSync(...).sort() was a string sort, correct
                    only by the coincidence that every historical prefix begins
                    with 0 or 1 and every timestamp with 2 (issue #1277).
Status              enforced
```

What this does NOT claim: that apply order equals merge order. Prefixes are
assigned at authoring time under both schemes, so a migration merged later can
carry an earlier prefix and replay first on a fresh install. A migration must
not depend on the ordering of another in-flight migration; nothing checks that
beyond review.


Adjacent, and not claimed by this entry: expand before contract. A migration
that drops, renames or retypes a column, or adds `SET NOT NULL`, breaks the
previous release's pods for the length of a rolling update unless that release
no longer uses the old shape (`20260908120000_remove_notification_browser.sql`
did not wait, A26-L09). The migration lint now refuses such a statement
(`contract-without-expand`) unless its file carries `-- contract-after: X.Y.Z`;
the files before the rule are frozen by name in
`GRANDFATHERED_CONTRACT_MIGRATIONS`. The marker is a claim, not a proof: only
running the previous release against the new schema proves it, and no CI job
does (`docs/database-migrations.md`).
### INV-HA-001 -- a replica serves only while what it shares is reachable

```text
Statement           A process running under CLUSTER_MODE=multi serves traffic
                    only while every replica-shared dependency it needs is
                    reachable: it refuses to boot without them, and it leaves
                    the load balancer when its wake-up channel is gone for good.
Source of truth     The environment, read by checkClusterBoot, and the state of
                    this replica's own LISTEN session.
Enforcement         backend/src/common/cluster/cluster-mode.ts checkClusterBoot is the
                    boot matrix as a pure function of the environment: in
                    every mode it refuses a JWT_SECRET that
                    jwtSecretFatalProblem refuses (missing or too short; every
                    replica derives the CSRF and OAuth cookie keys and the
                    restore upload ticket from it; a long-enough but weak one
                    boots and is reported instead) and a missing ENCRYPTION_KEY;
                    in multi also the per-pod `local` attachment
                    provider and the automatic backup directory unless the
                    operator asserts a shared volume, and it reports every
                    refusal at once so one restart is enough. backend/src/main.ts logs
                    them and exits 1 before app.listen. What needs a round trip
                    is checked after: the listener connects and verifyDelivery
                    sends and receives one notification, so a transaction-mode
                    pooler that cannot hold LISTEN refuses the boot rather than
                    running deaf. Thereafter /health/ready reads the session:
                    down for longer than EVENT_BUS_READINESS_GRACE_MS is not
                    ready. Below that it stays in service deliberately -- every
                    replica's session dies at the same instant on a failover, so
                    a zero-grace probe would empty the Service to save one poll
                    interval on one feature.
Concurrency scope   per replica
Retry semantics     n/a: the matrix is a boot precondition and the probe is an
                    idempotent read of local state.
Crash semantics     A replica that loses the channel keeps answering every
                    request correctly; what it loses is the wake-up shortcut,
                    and event-bus.interface.ts makes every waiter poll as well.
Failure response    exit(1) at boot, with every reason logged; 503 from
                    /health/ready once the grace has run out.
Required tests      Unit: backend/src/common/cluster/cluster-mode.spec.ts drives the matrix
                    row by row; backend/src/health/health.controller.spec.ts covers the
                    grace, the missing-listener wiring defect and the ordering
                    against the database check; backend/src/common/cluster/cluster.module.spec.ts
                    covers what is bound per mode. E2E: e2e/tests/cluster.spec.ts,
                    on the two-replica shard, asserts that /health answers
                    eventBus healthy from each of the two replicas in turn, and
                    that /health/ready answers 200 -- the latter through the
                    frontend's own route (frontend/src/app/api/v1/health/ready/route.ts
                    serves it rather than proxying), so it proves one replica
                    ready and names none. That is the positive half. Still owed:
                    the flip, an E2E that takes a live replica's channel away
                    and watches readiness go 503. Nothing in the E2E stack can
                    sever one replica's LISTEN without taking the database from
                    both.
Status              partial
```

`partial` for two named reasons, not for an unfinished mechanism. The E2E above
does not exist yet. And one shared dependency is deliberately outside the rule:
`PostgresThrottlerStorage` fails **open** when its table or grant is missing, so
a broken rate limiter does not refuse readiness. That is a chosen trade -- an
outage of the limiter must not become an outage of the product -- and it is paid
for twice: `/health` reports `rateLimiting: disabled` the moment it happens, and
every authentication route carries INV-HA-002's logged counter beneath the
throttler, so the budget that matters survives the limiter.

### INV-HA-002 -- an attempt budget is one number per deployment

```text
Statement           An authentication attempt budget -- 2FA verification, 2FA
                    per-user, step-up, forgot-password and verification-email
                    sends, password lockout -- counts one number for the whole
                    deployment, whatever the replica count.
Source of truth     auth_attempt_counters (scope, key), and users.failed_login_attempts
                    for the password lockout that already had a row.
Enforcement         backend/src/auth/auth-attempt-counter.service.ts is the one door: a
                    single INSERT ... ON CONFLICT (scope, key) DO UPDATE whose
                    SET clause both restarts an expired window and increments a
                    live one, RETURNING the count the caller then compares. The
                    arithmetic is the database's, so two replicas racing cannot
                    read the same number twice. `scope` keeps unrelated budgets
                    off one key, and a window is fixed or sliding per scope.
                    The statement runs on its own connection
                    (runOutsideActiveScopedManager) so a refused request's
                    count is durable even when the caller's transaction rolls
                    back. The former Maps in two-factor.service.ts,
                    step-up.service.ts and auth-email.service.ts are gone;
                    backend/src/common/process-local-state.guard.spec.ts fails a new one.
                    backend/src/auth/auth-state-sweeper.service.ts prunes expired rows;
                    nothing reads a pruned row, because an expired window is
                    reported as zero whether or not the sweep has run.
                    The AI and MCP daily write caps
                    (backend/src/common/daily-write-limiter.ts) count on the
                    same table under scopes ai-write and mcp-write, in a fixed
                    window ending at the next UTC midnight -- a soft guardrail
                    rather than an attempt budget, since the cap is read before
                    the write and counted after it.
Concurrency scope   per (scope, key) -- a user, an email address or an IP,
                    globally across replicas
Retry semantics     Every attempt counts exactly once: the increment is the
                    statement, not a read-modify-write, so a retried request
                    that reaches the database twice spends two attempts, which
                    is the correct reading of two attempts.
Crash semantics     The row survives a restart, so a lockout is no longer
                    cleared by redeploying. A crash between the increment and
                    the response leaves the attempt counted, which is the safe
                    direction.
Failure response    The caller's existing refusal: 429 or the locked-account
                    error, unchanged from the in-memory era.
Required tests      Two connections: backend/test/integration/auth-attempt-counter.integration.spec.ts
                    (two concurrent increments serialize, a window restarts
                    without deleting the row, a fixed window's end does not
                    move while a sliding one does, one connection reads and
                    clears what another wrote, an expired window reads as zero
                    with no sweep). Unit: backend/src/auth/auth-attempt-counter.service.spec.ts
                    and the callers' own specs.
Status              enforced
```

### INV-HA-003 -- a single-use artifact is spent once, deployment-wide

```text
Statement           A single-use artifact -- a TOTP code inside its reuse
                    window, a confirmed AI action descriptor, an OIDC step-up
                    jti -- is consumed at most once across every replica.
Source of truth     single_use_tokens (purpose, token_hash) for the first two;
                    oidc_step_up_claims (jti) for the third.
Enforcement         The claim IS the INSERT. backend/src/auth/single-use-token.service.ts
                    runs INSERT ... ON CONFLICT (purpose, token_hash) DO
                    NOTHING RETURNING token_hash, so exactly one caller sees a
                    row and every later one sees none; the primary key is the
                    arbiter, and only a hash is stored, so the table is not a
                    list of live codes. `purpose` keeps two unrelated one-shots
                    from colliding on one hash. TOTP keys on `userId:code`,
                    because two users may hold the same six digits at the same
                    moment and a key of the code alone would let either lock the
                    other out. The AI action path claims the descriptor before
                    executing and releases it when the write throws, so a
                    transient failure leaves the action confirmable and a
                    committed one does not; that claim is taken in
                    backend/src/ai/actions/ai-actions.service.ts, which is the single door the
                    HTTP and MCP confirmations both come through. The step-up
                    jti kept its own table and the same mechanism
                    (backend/src/auth/oidc/oidc-reauth.service.ts). An expired row is
                    treated as spent rather than free until the sweeper removes
                    it.
Concurrency scope   per (purpose, artifact), globally across replicas
Retry semantics     A retry loses. That is the invariant, not a limitation: the
                    caller distinguishes "already spent" from "failed" by the
                    RETURNING row, never by a preceding SELECT.
Crash semantics     A crash after the claim and before the effect leaves the
                    artifact spent. Deliberate for a TOTP code (the user enters
                    the next one) and repaired for an AI action by the explicit
                    release on the throw path.
Failure response    The 2FA refusal, or 400 for an AI action that cannot be
                    confirmed.
Required tests      Two connections: backend/test/integration/single-use-token.integration.spec.ts
                    (one winner of two concurrent claims, a spent code refused
                    later, only the hash stored, two purposes kept apart, an
                    expired row treated as spent) and
                    backend/test/integration/ai-action-replay.integration.spec.ts (one of two
                    concurrent confirmations proceeds, the loser stays refused,
                    a released claim is confirmable again, an AI action's claim
                    never collides with a TOTP code's).
Status              enforced
```

### INV-HA-004 -- one deployment, one OIDC signing key set

```text
Statement           Every replica of a deployment signs ID tokens with the same
                    key set, and that set survives a restart.
Source of truth     oauth_instance_config, one row.
Enforcement         backend/src/oauth/oauth-signing-keys.service.ts generates a key set,
                    encrypts the private halves and offers the row with INSERT
                    ... ON CONFLICT (id) DO NOTHING; the insert is the arbiter
                    and every process then re-reads the row it lost to, so the
                    loser adopts the winner's keys rather than keeping the pair
                    it generated. The keys are passed to oidc-provider as
                    `jwks`, replacing the development key it used to invent per
                    process -- which made /oauth/jwks differ per replica and per
                    restart. With no encryption key configured nothing is
                    stored, and a row that does not decrypt is fallen back on
                    rather than thrown over, so a deployment that loses its
                    encryption key degrades to the old per-process behaviour
                    instead of failing to start.
Concurrency scope   global (one deployment, one row)
Retry semantics     Safe: a second start inserts nothing and reads the winner.
Crash semantics     A crash before the insert leaves no row and the next start
                    offers its own set; after it, every process adopts it.
Failure response    None visible: the loser's own key set is discarded silently,
                    which is the correct outcome.
Required tests      Two instances: backend/test/integration/oauth-signing-keys.integration.spec.ts
                    (two replicas racing on first start end with one set, a
                    later process serves the same kids, the private halves
                    round-trip through real encryption, nothing is stored
                    without an encryption key, a mismatched key falls back).
                    Unit: backend/src/oauth/oauth-signing-keys.service.spec.ts.
Status              enforced
```

### INV-HA-005 -- a relay turn has one claimant and one answer

```text
Statement           A queued AI-relay prompt is claimed by exactly one agent
                    poll, answered at most once, and handed to the browser at
                    most once. Only the one credential serving the user's chat
                    claims, and only the credential that claimed a turn may
                    answer it or adopt it from a reconnected session (#2176).
Source of truth     ai_relay_prompts.status, with claimed_by, claimed_credential
                    and the deadlines beside it; ai_relay_agents.agent_credential
                    and agent_seen_at for the credential serving the chat.
Enforcement         backend/src/ai/relay/ai-relay.service.ts. The claim is a CTE selecting
                    the oldest pending, unexpired row FOR UPDATE SKIP LOCKED
                    and an UPDATE that re-checks status = 'pending', so a second
                    poll skips the locked row instead of queueing behind it and
                    cannot take a row the first has claimed. The answer is a
                    conditional UPDATE ... WHERE status = 'claimed' RETURNING
                    id, so a second post_response for the same turn writes
                    nothing and is refused. The handover is the same shape
                    (status = 'answered' -> 'expired' RETURNING answer), so a
                    reconnecting browser cannot be shown one answer twice. The
                    claim and the agent's inactivity clock commit together, so a
                    failed clock write rolls the claim back and the next poll
                    takes it. Before the claim, the same transaction upserts
                    ai_relay_agents (holdChat): the caller keeps or takes the
                    chat only when no credential holds it, it is the holder, or
                    the holder has been quiet past CONNECTED_WINDOW_MS with no
                    turn in flight or just answered; the upsert's row lock
                    serialises a takeover against the holder's claim. A holder
                    whose agent_seen_at is younger than HOLD_REFRESH_MS (a third
                    of the window) keeps the chat without writing, which no
                    takeover can contest, since one needs the full window of
                    quiet. The answer
                    and the report_progress adoption add claimed_credential =
                    the caller's credential, so another credential of the same
                    user holding the promptId writes nothing. Buffered
                    confirmation cards use ON CONFLICT
                    (user_id, id) DO NOTHING RETURNING to tell a duplicate from
                    an insert. The one part that stays in memory is
                    backend/src/ai/relay/relay-stream.registry.ts, the open SSE sockets this
                    process holds; it decides delivery, never the turn's state.
Concurrency scope   per prompt, and per user for the agent liveness row
Retry semantics     An agent that re-polls after a lost response claims the next
                    prompt, not the one it already holds; an answer replayed
                    after the deadline is refused rather than applied late.
Crash semantics     A claimed turn whose agent dies expires on its deadline and
                    the sweeper deletes it after the grace; an answered turn
                    whose browser never returns is deleted the same way, so no
                    row leaks and no answer is shown out of time.
Failure response    The poll returns nothing; a duplicate answer is refused.
Required tests      Two connections and two instances:
                    backend/test/integration/ai-relay-claim.integration.spec.ts (one queued
                    prompt to exactly one of two concurrent polls, a locked row
                    skipped rather than queued, a second post_response refused,
                    an answer for an unclaimed turn refused, a late answer handed
                    over exactly once, an expired prompt never claimed, one
                    user's prompt never handed to another's agent, another
                    credential's poll and answer refused while the holder holds
                    the chat, one holder out of two concurrent credentials, a
                    takeover only from a quiet holder with no turn in flight,
                    the buffered
                    cards drained oldest-first and only once, and an idempotent
                    sweep). backend/test/integration/postgres-event-bus.integration.spec.ts
                    proves the wake-up crosses two instances, including after
                    both connections are dropped.
Status              enforced
```

## Categories

Design: `docs/specs/transfer-categories.md` (discussion #2387). A category gains
a type, `income`, `expense` or `transfer`; the four entries below are what the
type must not break. All four are `unenforced` until the pull request that
builds each mechanism (the specification's section 2) moves it.

### INV-CATEGORY-001 -- a Transfer category is held only by a transfer row

```text
Statement           No category row holds a category whose type is transfer.
                    A category row is an ordinary transaction, a split's
                    category line, a scheduled ordinary transaction, a
                    scheduled split's category line, or an override line of
                    one. A transfer row (a transfer leg, a split's transfer
                    line and the row it links, and their scheduled forms)
                    accepts a category of any type. A payee's default
                    category, an asset account's asset category, a payroll
                    deduction rule's category and a loan's interest and fee
                    categories are never a Transfer category, and are refused
                    from the release that can first create one (PR 2).
Source of truth     The category's type (categories.category_type, added in
                    PR 2) against the row's own kind: transactions.is_transfer,
                    transaction_splits.transfer_account_id, their scheduled
                    counterparts, and for an override its schedule's
                    is_transfer.
Enforcement         The fit helper (fitCategory, fitCategories in
                    backend/src/categories/category-fit.ts), asked by every
                    path that writes a category onto a row inside its write
                    transaction and before the first write, with the row's
                    holder; a command over many rows (bulk update, a rule run,
                    an import) skips the rows a category does not fit, with a
                    reason. A source scan
                    (backend/src/categories/category-fit.guard.spec.ts) fails
                    a category write on a row entity or row table that does
                    not ask the helper. The BEFORE row trigger under an
                    advisory lock per category owner on transactions,
                    transaction_splits, scheduled_transactions and
                    scheduled_transaction_splits, and an override's
                    category_id checked against its schedule, shipped with
                    the type in PR 2 (specification sections 11 and 13); the
                    override's split JSON is held by the service, and a line
                    that does not fit refuses the post.
Concurrency scope   category owner: every category write takes the owner's
                    advisory lock shared and a type change takes it
                    exclusive (specification section 12; the mechanism the
                    maintainer approved on issue #2452).
Retry semantics     A refused write wrote nothing, and a retry is refused
                    again.
Crash semantics     -- (the check and the write share one transaction)
Failure response    400 from the service; from the backstop, SQLSTATE 23514
                    with constraint name category_fits_row, which alone is
                    answered as 400 (every other 23514 stays a 500).
Required tests      The entry-point integration matrix of specification
                    section 4 (backend/test/integration/category-fit-*.spec.ts);
                    the backstop on each table; a two-connection race of a
                    type change against a row write.
Status              enforced
```

Every path the specification's section 4 lists asks the helper, and the
matrix holds each with a Transfer, an Income or Expense, and no category. A
stored setting a previous release wrote (a payee default, an asset category) is
skipped where it is applied, the row written uncategorized. A Money import that
merges a file category into an existing Transfer category of the same name
writes no category row with it (`fitMnyCategory`).

### INV-CATEGORY-002 -- one category per transfer

```text
Statement           A category write on a transfer sets both of its legs to
                    that category in one transaction, and a split's transfer
                    line together with the row it links. Across two owners it
                    sets the writer's leg only: a category belongs to one
                    person. A request whose category both legs already hold is
                    not a write; one that differs from either leg's is. Legs that differ before this work keep their
                    values until the next category write.
Source of truth     transactions.category_id on both legs (linked by
                    linked_transaction_id); transaction_splits.category_id and
                    the linked row's category_id.
Enforcement         Every category write on a transfer sets its other side in
                    the same transaction: transferLegColumns (create),
                    updateTransfer and the conversions write both legs; the
                    plain patch, bulk update, a rule's set_category and the
                    assistant's categorize action reach the other leg, or a
                    split transfer line together with its linked row, through
                    backend/src/transactions/transfer-category-partner.ts,
                    locked with the row and recorded for undo; a split's
                    transfer line writes its linked row; the scheduled post
                    passes one category to both; a Money import gives both
                    legs the outgoing leg's category. Across two owners there
                    is no partner and the writer's leg alone is written.
Concurrency scope   transfer: both legs locked in ascending id
                    (lockTransactionRows), a split parent before the row its
                    transfer line links, transactions before splits
                    (docs/concurrency-and-idempotency.md section 5).
Retry semantics     Idempotent: a repeated write sets the same values.
Crash semantics     -- (both legs in one transaction)
Failure response    -- (a write either sets both legs or refuses)
Required tests      The entry-point integration matrix of specification
                    section 4, each row checking both legs.
Status              enforced
```

Each of the one-legged paths the specification's section 4 cited (the plain
`PATCH /transactions/:id`, bulk update, `updateSplitTransferLeg`, a rule's
`convert_to_transfer` with `clearCategory: false`, the QIF payee default, the
Money importer, the removal of a split line collapsing into a transfer) now
writes both sides or none, and the matrix checks both. Legs that already
differed keep their values until the next category write; nothing rewrites
them.

### INV-CATEGORY-003 -- a category's type is its parent's

```text
Statement           A category's type is income, expense or transfer and
                    equals its parent's type, for every category written from
                    PR 2 on. categories.category_type is the only statement of
                    it: the legacy is_income flag and its mirror were dropped
                    (#2478, 20261127205950_categories_drop_is_income.sql), and
                    the API neither accepts nor returns isIncome.
Source of truth     categories.category_type (PR 2), categories.parent_id.
Enforcement         backend/src/categories/categories.service.ts gives a new
                    child its parent's type and refuses a type change or a
                    move while a holder would no longer fit (INV-CATEGORY-001).
                    In the database the categories triggers
                    trg_categories_sync_type (gives a child its parent's type
                    on every insert and move) and trg_categories_cascade_type
                    (a re-type reaches the subtree) hold it for a write that
                    bypasses the service. A backup or an undo snapshot taken
                    before 1.22.0 carries only is_income; the restore and the
                    undo give it the type the flag named
                    (backend/src/categories/legacy-income-flag.util.ts). Rows
                    that existed before the type keep their own type, so a
                    child may still differ from its parent until the category
                    or an ancestor is next moved or re-typed; that is why the
                    status is partial.
Concurrency scope   category
Retry semantics     --
Crash semantics     -- (one transaction)
Failure response    400 on a type change or a move that a holder refuses, and
                    on a request that sends isIncome (forbidNonWhitelisted).
Required tests      Integration: a child takes its parent's type on insert and
                    on a move, and a re-type reaches the subtree
                    (category-type-schema.integration.spec.ts); the migrations
                    replayed onto a baseline that has is_income drop it and
                    the trigger still types a child
                    (migration-path.integration.spec.ts). Unit: schema.sql has
                    no is_income (legacy-category-type-restore.spec.ts, which
                    parses it); a pre-1.22.0 backup row and undo snapshot take
                    the type their flag named (legacy-income-flag.util.spec.ts,
                    legacy-category-type-restore.spec.ts,
                    action-history.service.spec.ts).
Status              partial
```

The violation exists in today's data: a moved category was re-typed alone and
its children kept their flag (`CategoriesService.update` before PR 2), and the
Money importer stored each category's own flag. The backfill kept each child's
own type, because re-typing it would move figures (no migration, decision 3),
and the migration counted the mismatches (specification section 11). A mismatch
lasts until the category or an ancestor is next moved or re-typed.

### INV-CATEGORY-004 -- an expense is a category of type expense

```text
Statement           A reader that means "expense" tests the type for expense,
                    through one typed helper per layer, and never reads "not
                    income" as expense. A Transfer category is never counted
                    as spending or as income.
Source of truth     categories.category_type (PR 2).
Enforcement         One typed helper per layer: backend/src/categories/
                    category-type.util.ts (categoryTypeOf, isIncomeCategory,
                    isExpenseCategory, categoryTypeIs for SQL) and
                    frontend/src/lib/category-type.ts. A source scan per
                    layer (backend/src/common/category-type.guard.spec.ts,
                    frontend/src/lib/category-type.guard.test.ts) fails a new
                    raw isIncome or is_income read; a budget line's own
                    column carries the income-flag-ok marker.
Concurrency scope   -- (read path)
Retry semantics     -- (read path)
Crash semantics     -- (read path)
Failure response    --
Required tests      Unit tests of the helpers; the source scan.
Status              enforced
```

The violation was latent: while no Transfer category exists, "not income" and
"expense" pick the same categories. From the first Transfer category on, every
reader the sweep missed would count it as spending; the sweep and the two scans
close that.

### INV-CATEGORY-005 -- a category's mark and tax treatment fit its type

```text
Statement           A category's budget mark and tax treatment are values its type takes (plan section 6). Income takes REGULAR_INCOME or IRREGULAR_INCOME and TAXABLE_INCOME, NON_TAXABLE_INCOME or INFORMATIONAL; expense takes NEED, WANT or SAVING and DEDUCTIBLE, CREDIT, TAX_PAID or INFORMATIONAL; transfer takes NEED, WANT or SAVING and DEDUCTIBLE, CREDIT or INFORMATIONAL.
Source of truth     categories.category_type, categories.budget_mark, categories.tax_treatment,
                    category_tax_lines.tax_treatment (a line's own treatment, issue #3047;
                    assertLinkTreatmentValid on write, clearUnfitLinkTreatments on a re-type).
Enforcement         Service validation, no database constraint (the CHECKs
                    chk_categories_budget_mark and chk_categories_tax_treatment only bound the
                    value set, not the pairing with the type). assertBudgetMarkFits and
                    assertTaxTreatmentFits in backend/src/categories/category-classification.ts
                    refuse a misfit write with 400. A move or type change re-types the subtree
                    and then clearUnfitBudgetMarks and clearUnfitTaxTreatments clear, in the same
                    transaction, the marks and treatments that no longer fit on the root and its
                    descendants; the response lists what was cleared and the undo snapshot
                    restores it (category-undo-snapshot.ts). The Money import and QIF import
                    drop a misfit mark (warning categoryMarkDropped) and fall back to the type's
                    default treatment (write-category-attributes.ts, qif-category-tax.ts).
Concurrency scope   per user (the category rows are locked FOR UPDATE before the clear)
Retry semantics     A repeated write is idempotent.
Crash semantics     The clear and the re-type share one transaction; nothing half-applied.
Failure response    400 for a misfit write; a move succeeds and lists the cleared values
Required tests      Integration: test/integration/category-groups.integration.spec.ts
                    ("budget marks (CT-1)"), tax-forms.integration.spec.ts ("a move to an income
                    parent clears the treatments that no longer fit and lists them"). Unit:
                    categories.service.classification.spec.ts, categories.service.tax.spec.ts.
                    Source scan: src/common/category-classification.guard.spec.ts names every
                    writer of budget_mark or tax_treatment (the service, the helpers, the undo
                    snapshot, the Money writer, the QIF writer) with the fit check it calls, and
                    fails a new writer or a writer that loses its check.
Status              enforced
```

The database refuses an unknown value but not a pairing with the wrong type;
the source scan is what fails a write that skips the helpers (a new importer,
a raw query). Plan: docs/specs/category-tax-groups.md section 7, CT-1.

### INV-CATEGORY-006 -- a category's tax lines each belong to their tax form

```text
Statement           Each tax form line a category is reported on names a tax form, optionally one of that form's lines, and optionally a copy, all of the category's owner; one form, line and copy appears once per category.
Source of truth     category_tax_lines (category_id, tax_form_id, tax_form_line_id, tax_form_copy), tax_form_lines.tax_form_id.
Enforcement         database/migrations/20261213151046_category_tax_lines.sql (issue #3016).
                    The composite foreign key fk_category_tax_lines_line
                    (tax_form_line_id, tax_form_id) -> tax_form_lines(id, tax_form_id) refuses a
                    line of another form; tax_form_id is NOT NULL, so a line never stands without
                    its form. fk_category_tax_lines_category_owner and
                    fk_category_tax_lines_form_owner carry user_id, so a link cannot cross
                    owners. uq_category_tax_lines_link (UNIQUE NULLS NOT DISTINCT on category,
                    form, line and copy) refuses a repeated link. Every key cascades, so deleting
                    the category, the form or the line deletes the links naming it. The service
                    pre-checks with assertTaxLinesValid (404 for another owner's form or line,
                    400 for a line of another form or a repeated link) and writes through
                    replaceCategoryTaxLines (src/categories/category-tax-lines.ts), which locks
                    the category row first, so two replaces of one category's list never merge.
                    The tags a link requires (category_tax_line_tags, migration 20261213174131,
                    issue #3021) are same-owner by construction too:
                    fk_category_tax_line_tags_link_owner and fk_category_tax_line_tags_tag_owner
                    carry user_id, both cascade, and the replace writes them with the links it
                    inserts; assertTaxLinesValid refuses another owner's tag (404) and locks the
                    tags it checks (FOR KEY SHARE), so a concurrent tag delete waits.
                    The payees a link counts (category_tax_line_payees, migration
                    20261214201024, issue #3044) are the same: fk_category_tax_line_payees_link_owner
                    and fk_category_tax_line_payees_payee_owner carry user_id (payees gains
                    uq_payees_id_user for the second), both cascade, assertTaxLinesValid refuses
                    another owner's payee (404) and locks the payees it checks (FOR KEY SHARE).
                    The superseded columns categories.tax_form_id, tax_form_line_id and
                    tax_form_copy keep their old constraints until a later release drops them;
                    nothing reads them, and the replace mirrors the first link into them for the
                    previous release.
Concurrency scope   per category row (the replace's FOR UPDATE)
Retry semantics     A repeated write is idempotent: the same list replaces the same list.
Crash semantics     The replace's delete and insert share the caller's transaction; nothing partial.
Failure response    400 or 404 from the service; 23503 or 23505 from a write that skips it
Required tests      Integration: test/integration/category-tax-schema.integration.spec.ts
                    ("refuses a line from a different form (CT-2)", "refuses one form, line and
                    copy twice on a category", the delete-a-form, delete-a-line and
                    delete-a-category cases), tax-forms.integration.spec.ts ("refuses a line of
                    another form and a link named twice, writing nothing").
Status              enforced
```

Deleting a line deletes only the links naming it; deleting a form deletes the
links to it and to its lines; a category keeps its other links. Plan: CT-2.

### INV-CATEGORY-007 -- a percentage exists only on a deductible or credit treatment

```text
Statement           A category's tax_percentage is set only when its tax_treatment is DEDUCTIBLE or CREDIT, and lies in (0, 100].
Source of truth     categories.tax_percentage, categories.tax_treatment; the same pair on
                    category_tax_lines (issue #3047), held by chk_category_tax_lines_tax_percentage
                    and chk_category_tax_lines_tax_percentage_treatment.
Enforcement         CHECK chk_categories_tax_percentage_treatment
                    (tax_percentage IS NULL OR tax_treatment IN ('DEDUCTIBLE','CREDIT')) and
                    chk_categories_tax_percentage (0 < tax_percentage <= 100). The service
                    (resolveCategoryTaxFields in category-classification.ts) clears the percentage
                    when the treatment changes to one that takes none, so a normal edit never
                    meets the CHECK. The Money and QIF imports never set a percentage.
Concurrency scope   per category row
Retry semantics     A repeated write is idempotent.
Crash semantics     Atomic in the statement.
Failure response    400 from the service; 23514 from a write that skips it
Required tests      Integration: category-tax-schema.integration.spec.ts ("refuses a percentage
                    on TAXABLE_INCOME and accepts one on DEDUCTIBLE (CT-3)", "refuses a percentage
                    outside (0, 100]"); tax-forms.integration.spec.ts ("clears the percentage when
                    the treatment changes away").
Status              enforced
```

Plan: CT-3.

### INV-CATEGORY-008 -- unticking Include on Tax Reports keeps the tax settings

```text
Statement           Clearing tax_include does not change tax_treatment, tax_percentage, the form, the line or the copy. Only the Tax Summary reads tax_include.
Source of truth     categories.tax_include and the five tax columns.
Enforcement         None structural: no code path clears the tax fields on untick, and
                    getTaxSummary is the only reader of tax_include. The Money and QIF imports
                    rely on it (7 categories in the maintainer's file and all 41 in the German
                    file carry a line with fTax off).
Concurrency scope   per category row
Retry semantics     A repeated write is idempotent.
Crash semantics     --
Failure response    --
Required tests      Integration: tax-forms.integration.spec.ts ("defaults the treatment, keeps
                    every field when unticked, ..."); mny-import-category-attributes.integration.spec.ts
                    ("... with tax_include off on all 41 linked categories"). Source scan:
                    src/common/category-classification.guard.spec.ts (the only SQL that nulls a
                    tax column is the fit clear, resolveCategoryTaxFields reads taxInclude only
                    to set or tick it, nothing else branches on it being false).
Status              enforced
```

Held by the absence of a clearing path, by the two specs and by the source
scan, not by a constraint. Plan: CT-4.

### INV-CATEGORY-009 -- an abbreviation names one category of its owner

```text
Statement           Two categories of one owner never share an abbreviation, compared case-insensitively.
Source of truth     categories.abbreviation.
Enforcement         Partial unique index uq_categories_user_abbreviation on
                    (user_id, lower(abbreviation)) WHERE abbreviation IS NOT NULL. The service
                    pre-checks with assertAbbreviationFree and translates the unique violation
                    (isUniqueViolationOf, ABBREVIATION_UNIQUE_INDEX) into 409. The Money import
                    keeps the lowest hcat's abbreviation and warns (duplicateCategoryAbbreviation).
Concurrency scope   per user
Retry semantics     A repeated write with its own value is accepted.
Crash semantics     Atomic in the statement.
Failure response    409 Conflict
Required tests      Integration: category-groups.integration.spec.ts ("abbreviations (CT-5)"),
                    category-tax-schema.integration.spec.ts ("refuses a duplicate abbreviation per
                    owner, case-insensitively (CT-5)").
Status              enforced
```

Plan: CT-5.

### INV-CATEGORY-010 -- a budget line's effective group is computed in one place

```text
Statement           A budget line's group is its own category_group when set, else the group named by its category's effective budget mark (NEED, WANT or SAVING), else none; the 50/30/20 summary, the Health Score, the budget reports and the wizard read it the same way.
Source of truth     budget_categories.category_group, categories.budget_mark and its ancestors.
Enforcement         backend/src/budgets/effective-budget-group.util.ts (effectiveBudgetGroup,
                    loadEffectiveBudgetMarks) over backend/src/categories/category-effective.util.ts
                    (resolveEffectiveCategoryValues, the nearest-ancestor rule). Readers call the
                    helper; no database rule. The income marks never name a group.
Concurrency scope   per budget
Retry semantics     A read; safe.
Crash semantics     --
Failure response    --
Required tests      Unit: effective-budget-group.util.spec.ts, category-effective.util.spec.ts;
                    integration: category-groups.integration.spec.ts ("reads the effective mark and
                    group through two ancestors"). Source scan:
                    src/common/category-classification.guard.spec.ts (no raw budget_mark or
                    category_group read, no second mark-to-group map, no comparison of a raw
                    group outside the helper).
Status              enforced
```

Held by the helper's unit specs and the source scan. Plan: CT-6.

### INV-CATEGORY-011 -- groups, forms and lines are the ledger owner's reference data, read by a joint grantee

```text
Statement           category_groups, tax_forms and tax_form_lines belong to the ledger owner; a joint-account grantee reads them as it reads the owner's categories and never writes them in its own name.
Source of truth     the three tables' user_id.
Enforcement         Row-level security. The policies category_groups_isolation,
                    tax_forms_isolation and tax_form_lines_isolation in
                    20261211195328_category_tax_groups.sql allow the owner, the RLS bypass, and an
                    active account_delegates grant (the delegation read arm, the same shape as
                    categories); WITH CHECK is owner-only, and a RESTRICTIVE
                    <table>_owner_delete policy (20261212144756_delegate_delete_owner_only.sql)
                    keeps DELETE owner-only. A grantee's create goes through
                    backend/src/categories/joint-categories.service.ts, which writes as the owner
                    after assertCategoryCreateGranted.
Concurrency scope   per owner
Retry semantics     A repeated create is a 409 on the name.
Crash semantics     --
Failure response    404 or an empty read for a stranger; a refusal for an ungranted create
Required tests      Integration: joint-accounts.integration.spec.ts ("creates the category AS THE OWNER")
                    covers the grantee's category create path, and tax-forms.integration.spec.ts and
                    category-groups.integration.spec.ts cover owner isolation ("does not show
                    another owner's forms", "lets another user have a group of the same name").
                    category-tax-delegate-read.integration.spec.ts (a grantee reads the owner's
                    groups, forms and lines under enforced RLS, a stranger and a revoked
                    delegate read none, a create in the owner's name is refused, an edit is not
                    applied, a delete removes nothing while the owner's own delete still
                    works). rls-delegate-delete.guard.spec.ts fails a table given the delegation
                    read arm without its owner-only delete policy.
Status              enforced
```

The policy is present and shaped like the categories policy, and the read,
write and delete refusals are proved under enforced row-level security. Plan: CT-9.

### INV-TAXSUM-001 -- the Tax Summary counts a transfer once, on its outgoing leg, and only under a tax-included category; a deductible or credit one only into a tax-advantaged account

```text
Statement           A transfer enters the Tax Summary only as its outgoing (negative) leg, whole or as a split's transfer line, and only when that leg's category has tax_include = true. The incoming leg is never counted. Under a DEDUCTIBLE or CREDIT category the leg counts only when its own account is not tax-advantaged and its other account is one of the owner's that is; a leg leaving a tax-advantaged account (a withdrawal, or a move between two of them) never counts, and one into an unflagged account or into another person's account is left out of every figure and counted in uncountedTransferCount. One exception: a transfer a retirement plan's kind with a tax treatment counts leaves both rules and is reported by the plan, on the plan account's leg (a transfer out as a negative amount) and in the plan's year (INV-RETIRE-005).
Source of truth     transactions.is_transfer, transactions.amount, transactions.linked_transaction_id, transaction_splits.transfer_account_id, categories.tax_include, categories.tax_treatment, accounts.is_tax_advantaged.
Enforcement         getTaxSummary in backend/src/built-in-reports/tax-recurring-reports.service.ts
                    (rows in tax-summary-query.ts). Two UNION arms add the transfer rows: a
                    whole transfer row (t.is_transfer = true AND t.amount < 0, joined to a
                    category with tax_include = true) and a split line with a transfer
                    (ts.transfer_account_id IS NOT NULL AND ts.amount < 0, same join), each
                    flagged transfer_leg so it never reads as income or an expense
                    (INV-REPORT-003). The ordinary arm keeps t.is_transfer = false. Each
                    transfer arm returns the tax-advantaged flag of the leg's own account
                    (from_tax_advantaged) and of its other account (to_tax_advantaged: the
                    linked row's account for a whole row, the line's transfer_account_id for
                    a split line, joined only on the same ledger, da.user_id = $1).
                    transferRefusal (tax-summary-sections.ts) applies the rule under each tax
                    form line's own treatment, and summarizeTaxRows leaves a row no line
                    counts out of every figure and counts the refused transfers. Before that,
                    applyRetirementPlans (tax-summary-plans.ts) drops the rows a retirement
                    plan's treated kind counts.
Concurrency scope   per request
Retry semantics     A read; safe.
Crash semantics     --
Failure response    --
Required tests      Integration: backend/test/integration/tax-summary-v2.integration.spec.ts
                    ("counts a transfer once, on its outgoing leg, whole or as a split line
                    (CT-7)", "counts a deductible transfer only into a tax-advantaged
                    account, whole or as a split line (CT-7, issue #3002)"); for the
                    exception, tax-summary-retirement-plans.integration.spec.ts beside it.
Status              enforced
```

A cross-owner transfer is not counted under a DEDUCTIBLE or CREDIT category
and is counted in uncountedTransferCount: the owner's ledger cannot see
whether the other person's account is tax-advantaged
(docs/specs/category-tax-groups.md section 15).

## Investment charges

Design: `docs/specs/investment-charges.md` (issue #2481, specification issue
#2655). An investment transaction gains charge lines and a distribution an
income category. The six entries below are what that must not break. All six
are `unenforced`: nothing is built, and each entry says what the system does
today in the place of the claim. The pull request that builds a mechanism
moves its entry.

### INV-CHARGE-001 -- `commission` is the sum of the row's charge lines

```text
Statement           For an action that takes charge lines (BUY, SELL,
                    DIVIDEND, INTEREST, CAPITAL_GAIN, REINVEST,
                    RETURN_OF_CAPITAL and their refinements),
                    investment_transactions.commission equals the sum of the
                    row's investment_transaction_charges amounts at money
                    precision. A row of any other action owns no line. One
                    figure is outside the equality: a negative commission,
                    a rebate a file import recorded, which no line can state
                    (a line's amount is never negative) and which owns none.
                    Cost basis, proceeds and realized gains read commission
                    and total_amount exactly as before, so the lines are a
                    breakdown of one figure and never a second figure.
Source of truth     investment_transaction_charges; commission is a stored
                    sum written in the same transaction.
Enforcement         In the service, writeInvestmentCharges
                    (securities/investment-charge-lines.ts) writes the lines
                    and commission together, from one plan
                    (resolveChargePlan), and investment-charges.guard.spec.ts
                    fails any other file that inserts or updates the lines
                    table. The backfill gives every commission written before
                    the table its line, and a restore of an artifact without
                    the table runs the same SQL function
                    (backfill_investment_charge_lines). The database holds
                    it at commit: migration 20261201213205_investment_charges
                    .sql defines the function of a DEFERRABLE INITIALLY
                    DEFERRED constraint check (constraint name
                    investment_commission_is_charge_sum), which refuses a
                    commission that is not the sum of the lines, admits a
                    negative commission only with no line, and refuses a
                    line on an action that takes none; it reads the action
                    list from the SQL function investment_action_takes
                    _charges, which the guard spec compares with
                    actionTakesChargeLines in both directions. Migration
                    20261208033446_investment_commission_check_triggers.sql
                    (the release after the one that shipped the lines,
                    marked contract-after 1.22.0) settles what a pod of the
                    release before the lines wrote during its rollout,
                    through the SQL function settle_investment_charge_lines
                    (a commission with no line gets its line by the
                    backfill's investment-row step,
                    backfill_investment_row_charge_lines, never its
                    scheduled-line step, which would clear the commission a
                    scheduled split distribution holds as the sum of its
                    template lines; a line on an action that takes none is
                    removed; a commission its lines do not come to keeps its
                    figure and the lines are brought to it: none for zero or
                    a rebate, the first line resized when there is one line
                    or the lines come to more, one uncategorized FEE line of
                    the difference added when they come to less, or the
                    difference on the last line of a row at the limit of
                    20), and installs the two triggers, as
                    database/schema.sql does. A restore of a backup whose
                    rows show it was taken before the check runs the same
                    function for the rows it inserts
                    (restore-legacy-normalizations.ts). The check takes
                    effect in the first release after v1.22.0, the release
                    that ships the lines: merged before that tag, a 1.21.x
                    pod still serving during a rolling update would have its
                    investment writes refused at commit. A legacy
                    commission on an action that takes no lines owns no line
                    and is outside the equality.
Concurrency scope   holding: the write holds lockHoldingScope and the row
                    lock it already takes.
Retry semantics     A replace of the same set of lines is idempotent.
Crash semantics     One withScopedDb transaction: lines, commission, total,
                    cash row and holdings commit together or not at all.
Failure response    400 from the service for a line on an action that takes
                    none. 23514 from the check (a 500: it is a defect in a
                    writer, never a user error).
Required tests      Unit for the action list and for the plan over a row a
                    previous-release pod wrote; PG integration for the sum
                    after create, update, replace, undo and restore, for the
                    check refusing a direct write and admitting a negative
                    commission only with no line, for the migration settling
                    each previous-release shape and installing the check
                    (a scalar-only write refused after it, a replacement of
                    the lines judged at commit, a mismatched sum and a line
                    on an ineligible action refused, a re-apply a no-op,
                    and a scheduled split distribution's commission and an
                    override's left as they are, by the migration and by
                    the restore's per-user call);
                    the source scan of the SQL function against the
                    constant; the restore normalization's evidence and
                    call. (investment-charges.util.spec.ts,
                    restore-legacy-normalizations.spec.ts,
                    investment-charge-plan.spec.ts,
                    investment-charges.guard.spec.ts,
                    investment-charges.integration.spec.ts,
                    investment-commission-check-migration.integration
                    .spec.ts, migration-path.integration.spec.ts,
                    backup-restore.integration.spec.ts)
Status              enforced
```

A legacy non-zero `commission` on SPLIT, ADD_SHARES, REMOVE_SHARES or a
transfer leg is left as stored by the migration and is outside the equality
(specification section 11.2); no write can change it to another non-zero
value.

### INV-CHARGE-002 -- a cash distribution deposits its gross less its charges, and reports the gross

```text
Statement           For DIVIDEND, INTEREST, CAPITAL_GAIN (and its
                    refinements) and RETURN_OF_CAPITAL, total_amount and the
                    linked cash row are the gross less the charges. The
                    income a DIVIDEND, INTEREST or CAPITAL_GAIN reports is
                    the gross, total_amount + commission, on every surface
                    that reports income; a figure that measures a gain or a
                    return counts the net, total_amount. A return of capital
                    reduces the basis by the net. A REINVEST is unchanged:
                    its charges are in its basis and in its income.
Source of truth     investment_transactions.total_amount and commission. The
                    gross is derived from the two and stored nowhere.
Enforcement         investment-amount.util.ts and cash-impact.util.ts hold the
                    cash distributions in the disposal branch, so every path
                    that derives a total or a cash amount through them (the
                    API and the form, bulk create, an embedded split line,
                    a scheduled posting, the assistant, MCP, an email
                    receipt) stores the net; an update that changes only
                    the charges holds the principal
                    (totalWithChargesChanged), decided by
                    resolveEditedInvestmentAmounts, which update() and the
                    edit preview both call, so the card a person confirms
                    shows the total the commit writes; charges above the
                    gross are refused before the write
                    (assertChargesWithinGross). investmentIncomeAmount
                    answers the gross and investmentIncomeReceived the net,
                    and the readers of specification 5.3 go through one of
                    the two; the client's copies (investmentIncomeAmount,
                    computeInvestmentCashImpact, the form's total) match.
                    A scheduled trade's total is the deposit: its posting
                    states the template's lines and that total, so the
                    posted price is the gross, and the projection
                    (ScheduledEffectiveAmountService) reads the same
                    deposit; a scheduled split's investment line posts its
                    template's lines through createEmbeddedForSplit, its
                    cash the gross less them. The backfill cleared a
                    commission left on a scheduled split line that is a
                    cash distribution, so no schedule posts a smaller
                    deposit than it did. The file importers compute their
                    own totals by the same rule. A row that states an
                    amount keeps it as the net the file says arrived (QIF
                    `T`, a CSV amount, a Money row's amount); the CSV tax
                    column and the commission add to it to give the gross.
                    A row that states none is derived as gross less
                    charges (deriveInvestmentTotal for QIF and CSV,
                    totalAmountOf for Money, the income splits less the fee
                    splits for KMyMoney, beside its net cash row), and one
                    whose derived net would be negative is refused before
                    it writes (QIF and CSV, assertChargesWithinGross in the
                    row's savepoint) or skipped and named (Money,
                    chargesExceedGross). A Money row in another currency
                    than its account converts its net and its charges at
                    the file's own rate.
Concurrency scope   -- (arithmetic; the write's own locks)
Retry semantics     --
Crash semantics     --
Failure response    400 when the charges exceed the gross.
Required tests      Unit for the three amount functions per base action; PG
                    integration through the real writer for the dividend of
                    specification 6.3 (deposit 7.50, income 10.00, return on
                    7.50) and the cross-currency case at the row's own rate
                    (INV-FX-002); each importer's explicit and derived
                    amounts where its format has both.
                    (investment-charges.util.spec.ts,
                    investment-charges.integration.spec.ts,
                    scheduled-investment-charges.integration.spec.ts,
                    import-qif-investment-charges.integration.spec.ts for
                    QIF's stated and derived 7.50 and the refused negative
                    deposit, import-investment-processor.service.spec.ts
                    and csv-parser.spec.ts for CSV, map-investments.spec.ts
                    for Money's stated and derived 7.50, its skipped
                    negative deposit and its cross-currency dividend at the
                    file's rate, kmy-import-investments.integration.spec.ts
                    and write-investments.spec.ts for KMyMoney)
Status              enforced
```

### INV-CHARGE-003 -- charge lines and the income category are accepted or refused per action on every entry point, and a legacy `commission` never guesses between lines

```text
Statement           Whether an action takes charge lines and whether it
                    takes an income category are two predicates, asked by
                    every path that writes an investment transaction: the
                    API and the form, an embedded split line, a schedule and
                    its posting, every importer, the assistant, MCP and an
                    email receipt. A refusal on one path is the same refusal
                    on all. A request that states only commission is a no-op
                    when the value equals the stored one (at the four places
                    a request can state: a stored figure of more places
                    resent rounded is the stored one), resizes or creates
                    the single line when the row has at most one, and is
                    refused when the value changed and the row has more than
                    one. Every refusal is raised before the first write.
Source of truth     actionTakesChargeLines and actionTakesIncomeCategory
                    (incomeKind is non-null) beside the replay helpers, with
                    the frontend mirror in investment-actions.ts.
Enforcement         The two predicates and one resolver of the legacy scalar
                    (resolveChargePlan, resolveIncomeCategoryId in
                    securities/investment-charges.util.ts), called by
                    InvestmentTransactionsService.create, update, the
                    transfer edit, createEmbeddedForSplit and both previews,
                    before the first write. Every path that writes through
                    those methods (bulk create, a scheduled posting, the
                    assistant, MCP, an email receipt) gets the same
                    refusals. A schedule's template lines and income
                    category are resolved by the same two functions inside
                    the schedule write's transaction
                    (resolveScheduledInvestmentCharges, and
                    resolveScheduledSplitCharges for a scheduled split's
                    line), and its posting hands them to create; an
                    occurrence's split line states a commission that
                    occurrenceChargesToPost judges against its template, at
                    the override's write and at the posting. The split
                    line's DTO (TransactionInvestmentSplitDto) carries the
                    lines and the income category. The assistant's and
                    MCP's manage_investment_transactions carry them,
                    resolving each category among the caller's own
                    (resolveToolInvestmentCharges) and committing what the
                    card signed (investment-commit-args.ts); an email trade
                    card states the profile's one commission, which the
                    resolver makes one FEE line. The file importers, which
                    never refuse a row they can import for its lines or its
                    category (specification 7.4), ask the same two
                    predicates through resolveImportedCharges: the lines
                    the file states on an action that takes them (a CSV's
                    commission and tax columns, KMyMoney's fee splits), the
                    legacy single FEE line of one stated commission (QIF
                    `O`, Money), none on an action that takes none, whose
                    stated commission is kept as the legacy figure of
                    specification 11.2 and whose stated lines and income
                    category are left off and reported. Undo and redo
                    restore through restoreInvestmentCharges and
                    restorableIncomeCategoryId, the demo seed through
                    writeInvestmentCharges.
                    investment-writers.guard.spec.ts finds every file that
                    inserts or saves an investment row and fails one not
                    listed with the functions it must call, or one that
                    stops calling them.
Concurrency scope   -- (the write's own locks)
Retry semantics     A refused write wrote nothing; a retry is refused again.
Crash semantics     -- (the check and the write share one transaction)
Failure response    400, with the keys of specification section 7.3. The
                    ambiguous commission names the lines it could not choose
                    between.
Required tests      Unit for the predicates over every InvestmentAction
                    member; a PG integration matrix of every refusal on
                    every entry point, each asserted to have written
                    nothing; the source scan. (investment-charges.util
                    .spec.ts, investment-charge-plan.spec.ts,
                    investment-charges.integration.spec.ts for the API and
                    the ambiguous commission,
                    investment-charges-split.integration.spec.ts,
                    investment-charges-tools.integration.spec.ts,
                    scheduled-investment-charges.integration.spec.ts;
                    imported-charges.spec.ts for the importers' rules over
                    every action, import-qif-investment-charges
                    .integration.spec.ts for a QIF commission on a split
                    kept with no line and a refused row writing nothing,
                    write-investments.spec.ts for an income category left
                    off a non-income action; investment-writers.guard
                    .spec.ts)
Status              enforced
```

### INV-CHARGE-004 -- a charge line holds an expense category and a distribution an income category

```text
Statement           investment_transaction_charges.category_id, when set,
                    names the owner's own category of type expense.
                    investment_transactions.income_category_id, when set,
                    names the owner's own category of type income. The same
                    holds for a schedule's template lines and income
                    category. A category held by either cannot change to a
                    type its holder does not take.
Source of truth     categories.category_type against the holder.
Enforcement         assert_category_has_type, called by BEFORE row triggers
                    on investment_transaction_charges.category_id and
                    investment_transactions.income_category_id under the
                    category owner's shared advisory lock (constraint name
                    category_type_fits_investment);
                    category_held_as_investment_charge and
                    category_held_as_investment_income consulted by
                    categories_sync_type on a type change, under the
                    owner's exclusive lock; the fit helper
                    (categories/category-fit.ts) asked first by the service,
                    its holder-to-type constant checked against the triggers
                    in database/schema.sql in both directions
                    (investment-charges.guard.spec.ts). The schedule
                    holders take the same assertion from their own triggers:
                    scheduled_investment_charges.category_id (expense), and
                    investment_income_category_id on scheduled_transactions
                    and scheduled_transaction_splits (income), and both
                    held_as functions read them
                    (scheduled-investment-charges.integration.spec.ts,
                    with the two-connection races of a template line's
                    category in both orders and of a schedule's and a split
                    line's income category). A type a category takes from
                    its parent is held the same way: categories_cascade_type
                    re-types the subtree through each descendant's
                    categories_sync_type, so a parent's type change and a
                    move under a parent of the other type are refused while
                    any descendant is held.
Concurrency scope   category owner: a line or income-category write takes
                    the owner's advisory lock shared, a type change takes it
                    exclusive.
Retry semantics     A refused write wrote nothing.
Crash semantics     -- (the check and the write share one transaction)
Failure response    400 naming the category from the service; from the
                    backstop, SQLSTATE 23514 with the constraint name above,
                    answered as 400; 404 for a category that is not the
                    caller's.
Required tests      Unit for the fit helper; PG integration for each trigger
                    and for a type change refused while held, through a
                    parent too; a two-connection race of a type change
                    against a line write; the source scan of the constant.
                    (investment-charges.integration.spec.ts, the races
                    included, for a line and for a distribution, in both
                    orders; scheduled-investment-charges.integration.spec.ts
                    for a template line in both orders;
                    investment-category-type-holders.integration.spec.ts for
                    each of the five holders refusing a direct type change,
                    its parent's type change and a move under a parent of
                    the other type, a schedule's and a scheduled split
                    line's Expense income category refused, and the
                    remaining order of each scheduled income race;
                    category-fit.spec.ts; investment-charges.guard.spec.ts)
Status              enforced
```

### INV-CHARGE-005 -- an investment row's categories reach a category figure through one query, and its cash row never does

```text
Statement           A categorized charge line and a categorized distribution
                    count in category reports and budgets, each once,
                    through one shared query of postings. The linked cash
                    row and the embedded split line of an investment
                    transaction count in no category figure, whatever
                    category they store. An uncategorized charge or
                    distribution counts in none and is not an Uncategorized
                    bucket. A VOID row emits no posting. A posting is
                    converted at its row's own rate (INV-FX-002). The
                    accrued interest of a redemption posts as the
                    redemption: in its cash row's account, at its rate and
                    under its id.
Source of truth     investment_transaction_charges.category_id and
                    investment_transactions.income_category_id for what
                    counts; investment_transactions.transaction_id and
                    transaction_split_id for what does not (INV-REPORT-001).
Enforcement         investmentCategoryPostingsSql
                    (backend/src/common/investment-category-postings.ts),
                    one derived table of postings, unioned beside the
                    linkage-excluded ledger by every consumer of the
                    specification's section 9.4: the built-in category
                    reports, budget actuals and the budget generator, the
                    category page, the custom report engine, grouped totals
                    and the assistant's breakdown and period comparison, and
                    insights. The consumers that selected by category id
                    gained the linkage exclusion. The migration
                    20261202054350_investment_income_category_from_cash_row
                    .sql moves an Income category an import left on a
                    distribution's cash row to income_category_id, through a
                    function the Money and KMyMoney writer and the restore
                    of an older backup also call. The source scan
                    backend/src/common/investment-category-postings.guard
                    .spec.ts fails a per-category ledger read that carries
                    the exclusion or the postings without the other.
                    A cross-currency row that stores no positive rate
                    posts in the security's currency, which each consumer
                    converts on the row's date or withholds as incomplete
                    with the pair named (specification section 12). The
                    category page's per-account breakdown, the one figure in
                    an account's own currency, reads such a posting (a
                    reinvestment's, in its security's currency) in that
                    currency at the rate on the posting's own day, and
                    answers the account's total as null when there is none
                    (readAccountTotalsInReportingCurrency,
                    backend/src/built-in-reports/account-breakdown-fx.ts);
                    its reporting-currency figure converts the posting from
                    its own currency, never through the account's. The
                    panel leaves an unknown account out of its bars and
                    marks the total partial.
Concurrency scope   -- (read path)
Retry semantics     -- (read path)
Crash semantics     -- (read path)
Failure response    -- a report answers; a posting whose rate is unusable
                    makes its figure incomplete, with the repair named.
Required tests      Present: backend/test/integration/investment-category
                    -postings.integration.spec.ts (the sign, the row's own
                    rate, VOID, a reinvestment's currency, the 11.4 move, a
                    redemption's accrued interest at the redemption's rate, and
                    one fixture answering the same category totals from ten
                    consumers with a categorized imported cash row counting
                    in none and a budget's excluded account honoured);
                    backend/test/integration/investment-category-account
                    -breakdown.integration.spec.ts (a reinvestment's posting
                    in the account's currency at the rate on its day, the
                    account's total null without one, and a categorized cash
                    row adding nothing to its account); the unit cases in
                    category-detail.service.spec.ts and the category page's
                    component test of the partial panel; the source scan.
Status              enforced
```

### INV-CHARGE-006 -- a trading charge is in its category and inside the gain, a category changes no investment figure, and both sides say so

```text
Statement           A categorized charge on a BUY, SELL, REINVEST or
                    RETURN_OF_CAPITAL is reported as an expense of its
                    category and is also inside the cost basis or the
                    realized gain. No figure counts it twice: the Rolling
                    Annual Forecast, the one report that adds an operating
                    result to realized gains it says are after fees, adds
                    the finished months' tradingCharges back on a line of
                    its own. Giving a line a
                    category, a kind or a memo, or taking one away, moves no
                    basis, no proceeds, no gain and no balance. Every
                    surface that shows either side discloses the other: the
                    gain surfaces with a fixed note, the category surfaces
                    with tradingCharges, the part of the figure that is
                    also inside a basis or a gain.
Source of truth     The posting's basis_charge flag, derived from the
                    owning row's action.
Enforcement         The replays read commission and total_amount and never
                    a line. The posting query carries basis_charge, and
                    every category surface of specification section 10
                    answers tradingCharges: Spending by Category (per
                    category and overall), the Monthly Category Breakdown
                    (per row and overall), Income vs Expenses, Cash Flow,
                    the category page's summary and each budget line, with
                    the assistant's and MCP's generate_report summary and
                    get_budget_status naming it, and the MCP
                    generate_report description saying it. The report
                    components and pages disclose it through one component
                    (TradingChargesNote, frontend/src/components/reports
                    /TradingChargesNote.tsx): Spending by Category, the
                    Monthly Category Breakdown, Income vs Expenses, Cash
                    Flow, the Cash Flow Sankey, the category page's summary
                    and each budget line in all three list styles; the gain
                    surfaces of specification section 10 (Realized Gains,
                    the Dividend Income report's capital gains, the security
                    detail's position card with its Fees and taxes row, the
                    investment report, the investment transaction
                    history report and a custom report's pivot table with
                    realized gains) carry its fixed note
                    (InvestmentGainNote, same file). The Rolling Annual
                    Forecast works the part out in backend/src
                    /built-in-reports/annual-forecast.service.ts
                    (tradingChargeMonths, realizedOf);
                    RollingForecastReport.tsx (frontend/src/components
                    /reports/RollingForecastReport.tsx) discloses it with
                    TradingChargesNote, and in its exports' notes, while the
                    realized figures are off, and shows it as its added-back
                    line while they are on
                    (docs/specs/rolling-annual-forecast.md).
Concurrency scope   -- (read path)
Retry semantics     -- (read path)
Crash semantics     -- (read path)
Failure response    -- tradingCharges is null when its figure is null.
Required tests      PG integration: the BUY and SELL of specification 6.1
                    and 6.2 report a realized gain of 174.75 with no line
                    categorized and with every line categorized, and
                    category expenses of 25.25 with tradingCharges of
                    25.25; component tests that each surface renders its
                    disclosure. (investment-charge-double-view.integration
                    .spec.ts holds the first, with the stored totals and the
                    cash balance unmoved; investment-category-postings
                    .integration.spec.ts the same 25.25 across the category
                    consumers; annual-forecast.integration.spec.ts the
                    forecast's total with the charge counted once;
                    TradingChargesNote.test.tsx and the test of
                    each surface named above the second.)
Status              enforced
```

## Transaction rules

Design: `docs/future-plans/transaction-rules.md` (invariants I1 and I2 there).

### INV-RULE-001 -- a rule never changes the matched row's amount, account, date or status; it moves only a structural action's counterpart

```text
Statement           Running a rule never changes the matched row's amount,
                    account, date or status, and never deletes or relinks a row
                    that exists, so the matched row's own account balance never
                    moves. The only balance a rule moves is the one a structural
                    action creates: the counterpart leg of convert_to_transfer,
                    the counterpart legs of the transfer parts of split, and
                    the counterpart legs settle_loan_installment plans as a
                    split (the loan's principal, its extra principal, and the
                    interest expense), each by exactly the counterpart's
                    amount, written in the transaction that inserts the row or
                    commits the run. Every
                    other action changes only a row's category, payee (with its
                    payee_name), description and tags, or queues a request for a
                    human-approved AI review that does not touch the row. A
                    structural action never runs on a row a joint-account member
                    creates in the owner's account (it would move a balance, and
                    show an account, the member cannot read). Whatever a create
                    or a run wrote in another account is removed with its
                    balance by the undo that removes what wrote it, and an undo
                    that can no longer do so exactly refuses before any write.
Source of truth     the transactions row, its counterpart legs and split lines,
                    and transaction_tags; the rule's stored action list in
                    transaction_rules.actions
Enforcement         The action list is a closed union: RULE_ACTION_TYPES and
                    RuleAction in backend/src/transaction-rules/rule-action.types.ts
                    (add_tags, remove_tags, set_category, set_payee,
                    set_payee_from_text, set_description, request_ai_review,
                    convert_to_transfer, split, settle_loan_installment), so
                    an action that writes
                    anything else is not representable, and rule-validation.ts
                    refuses a stored or submitted action outside it. The pure
                    planner (planRuleEffects) decides every structural refusal
                    before any write. The applier
                    (TransactionRulesApplierService.writeEffects) writes one
                    UPDATE limited to categoryId, payeeId, payeeName and
                    description, tag rows through TagsService, its own trace rows
                    in transaction_rule_applications, and then the structure on
                    the caller's EntityManager: convertRowToTransfer
                    (backend/src/transactions/convert-to-transfer.ts) for a
                    conversion, TransactionSplitService.validateSplits and
                    createSplits for a split or for the split
                    settle_loan_installment plans, followed in the same
                    EntityManager transaction by its occurrence claim and
                    cursor advance (INV-LOAN-008). The only columns it sets on the
                    matched row besides the patch are isTransfer,
                    linkedTransactionId, isSplit and categoryId; it never
                    assigns amount, account, date or status. The target
                    account's balance moves through AccountsService.updateBalance
                    (recalculateCurrentBalance for a future-dated row), by the
                    counterpart's amount, never by a hand-rolled sum;
                    convertRowToTransfer reads the target under that
                    balance-write lock and refuses a closed one for every date
                    (recalculateCurrentBalance does not check it), and a split's
                    transfer line is refused by the split service's open check.
                    The write
                    returns the accounts it moved (affectedAccountIds) and the
                    callers dispatch the net-worth recompute after the commit
                    (INV-CACHE-001). The run takes the row-lock of every target
                    account of its plan in one ascending-id statement
                    (lockRuleTargetsFindUnavailable, which takes
                    lockAccountsForBalanceWrite) before its first write and
                    reads them again under it; a target closed or deleted since
                    the plan refuses the run with 409 PREVIEW_CHANGED before any
                    write, carrying the fingerprint a preview now returns (in
                    which the action is skipped as transfer_account_unavailable).
                    The run is not re-planned into that skip: it commits only
                    the plan that was previewed (INV-RULE-003). A
                    create or an import (applyToNew) plans from target accounts
                    read without a lock; the first time a row's plan has a
                    structure, before that row's first rule write, every target
                    the rules name is row-locked in one ascending statement with
                    the same balance-write lock and read again
                    (openRuleTargetsPlanner, lockRuleTargetsFindUnavailable); a
                    target closed or deleted since is dropped and the row planned
                    once more, so the action is skipped as
                    transfer_account_unavailable, exactly as for an account
                    closed before the plan, and the create commits. Undo of
                    a manual run removes the counterpart legs with
                    deletionBalanceEffect and restores the row from its snapshot
                    (backend/src/action-history/rule-run-undo.ts); before any
                    write it refuses with RULE_RUN_UNDO_STRUCTURE_CHANGED when a
                    row now carries a split line, or a link to a leg, that the
                    run did not write (the snapshot records the written line and
                    leg ids), so a leg of a line a person added since is never
                    orphaned with its balance. Undo of the "Created transaction"
                    entry of a row a rule restructured
                    (ActionHistoryService.undoTransactionCreate) locks the row
                    with its transfer counterpart, then the legs of its split
                    lines, checks the reconciled lock on all of them, and removes
                    each leg through removeLockedTransactionLeg
                    (deletionBalanceEffect); redo of such a create is refused
                    (REDO_CREATE_WITH_LEGS) because the legs cannot be replayed.
                    Both undos report the accounts they moved (undoRuleRun's
                    affectedAccountIds; undoTransactionCreate returns the row's
                    own account and each removed leg's, also when a scheduled
                    posting's undo removes a posted transaction; a posted
                    transfer or investment row, which no structural action
                    restructures, reports none), and
                    ActionHistoryService.undo and redo dispatch
                    NetWorthService.triggerDebouncedRecalc for each one after
                    the commit, never inside it (recomputeMovedAccounts,
                    INV-CACHE-001).
                    A create by an actor who is not the owner
                    (JointRegisterService.create, the acting
                    POST /transactions and the acting scheduled post pass
                    actorIsNotOwner, set from the joint grant or
                    req.user.isActing and never from the request) plans with
                    RulePlanContext.structuralNotAllowed, so convert_to_transfer
                    and split are skipped with
                    structural_not_allowed_for_actor while category, payee,
                    description and tag actions still apply. The auto-post
                    cron has no actor of its own, so its posting is the write
                    of whoever last changed what it posts: a schedule and an
                    occurrence override carry written_by_delegate (migration
                    20261207044438_scheduled_written_by_delegate.sql), set
                    from req.user.isActing on a create, and on an edit only
                    when the edit changes what the row posts (true for an
                    acting delegate, false for the owner). The edit compares
                    readSchedulePostingContent / readOverridePostingContent
                    (schedule-posting-content.ts) before and after its write,
                    inside its transaction; a pause, a date move, an auto-post
                    toggle or an unchanged resend of the form leaves the
                    marker, and so does an internal write. post() under the
                    schedule and override row locks passes actorIsNotOwner on
                    an automatic post when either is set. Which occurrences the
                    cron posts is unchanged (occurrenceAutoPosts, the undo's
                    wouldAutoPost); only how its row is written.
Concurrency scope   per transaction row, inside the transaction that already
                    holds the row's write; the target account's balance is an
                    atomic SQL delta
Retry semantics     Re-running a rule re-derives the same category, payee and tag
                    set; a row that has already become a transfer or a split is
                    refused (row_is_transfer_leg, row_has_splits), so a second run
                    adds no second counterpart. Redo of a run that restructured
                    rows is refused (RULE_RUN_REDO_STRUCTURAL), and so is redo of
                    a create that wrote a leg in another account
                    (REDO_CREATE_WITH_LEGS).
Crash semantics     Before commit, no rule effect exists; the rule step shares the
                    insert's (or the run's) transaction, so a rollback drops the
                    row, the counterpart and the balance change together.
Failure response    A submitted action outside the union is refused by
                    rule-validation.ts before any write. loadRulesFor drops a
                    stored rule whose view is invalid, so it is never applied. A
                    refused structural action is a skipped action with a reason
                    and never throws on a create or import path, including a
                    target account closed between the plan and the write (it is
                    re-read under the target's row lock, which the close holds
                    until it commits). A manual run is not re-planned (it commits
                    only the plan previewed, INV-RULE-003): a target closed
                    between its plan and its account locks, whatever the row's
                    date, refuses the run with 409 PREVIEW_CHANGED
                    (errors.transactionRules.targetAccountChanged) before any
                    write, and the client previews again. A schedule or override
                    written before the migration is not known to be a
                    delegate's and reads false (the gap under Status).
Required tests      Present: rule-effects.spec.ts ("changes only category, payee
                    and tags: never amount, account, date, status or a link (I1)")
                    and transaction-rules-applier.service.spec.ts ("never updates
                    amount, account, date, status or links" and "writes only
                    category, payee, payee name and description for every ledger
                    action, never amount, account, date, status or links") assert
                    the columns written by the non-structural actions;
                    rule-validation.actions.spec.ts, rule-validation.spec.ts and
                    rule-validation.structural.spec.ts assert the union and the
                    combination rules; rule-effects.structural.spec.ts and
                    rule-effects.structural.acceptance.spec.ts assert the
                    planner's refusals and the worked example;
                    convert-to-transfer.spec.ts ("moves only the target's balance,
                    by the counterpart's amount (expense)", "recalculates the
                    target for a future-dated row, with no delta") and
                    transaction-rules-applier.structure-write.spec.ts ("creates
                    the counterpart, moves only the target, and reports it")
                    assert the write; transaction-rules-run.structure-commit.spec.ts
                    asserts the recompute after the write and the undo record;
                    backend/test/integration/transaction-rules-structural.integration.spec.ts
                    runs the acceptance case on real PostgreSQL ("books each
                    instalment as the rules say, and moves the loan balance by
                    the principal only", "a rolled-back create leaves no
                    counterpart and no balance movement", and the manual run with
                    undo; "undo of the create that a rule restructured" removes
                    the conversion's counterpart and a split's legs and puts the
                    loan balance back, and refuses redo; "a split run undone
                    after the lines were replaced" refuses with
                    RULE_RUN_UNDO_STRUCTURE_CHANGED and changes nothing; "a
                    target account closed while the create waits on it" races a
                    real close, on its own connection, against a converting and
                    a splitting create: each create commits as a plain row, with
                    no counterpart and no loan movement);
                    transaction-rules-applier.structure-write.spec.ts ("a target
                    account closed between the plan and the write",
                    "openRuleTargetsPlanner") asserts the lock before the row's
                    first rule write, once per call, the skip with
                    transfer_account_unavailable, and the single re-plan;
                    action-history.service.spec.ts ("a create that wrote legs in
                    other accounts", "redo of a create that wrote legs in other
                    accounts") and rule-run-undo.spec.ts ("when the row's
                    structure is no longer the run's", "a transfer whose link
                    changed since the run") assert the undo of the create and of
                    the run; action-history.rule-run.spec.ts ("recomputes the
                    net worth of every account the undo moved, after the
                    commit", and none for a refused undo), the "a create that
                    wrote legs in other accounts" block of
                    action-history.service.spec.ts and
                    action-history.scheduled-posting.spec.ts ("a posted
                    transaction's moved accounts are recomputed after the
                    commit") assert the after-commit net-worth dispatch of both
                    undos; rule-effects.structural.spec.ts
                    ("structuralNotAllowed") and the "the owner's structural
                    rules on a grantee's create" block of
                    backend/test/integration/joint-accounts.integration.spec.ts
                    assert that a member's create gets no counterpart, no owner
                    balance change and no owner account in the response.
                    backend/test/integration/transaction-rules-run-target-lock.integration.spec.ts
                    races a real close, on its own connection, against a
                    manual run waiting on the target's lock: a past-dated and a
                    future-dated conversion and a split are each refused with
                    PREVIEW_CHANGED, carrying a fresh preview's fingerprint, and
                    write no counterpart, line or balance; and two runs
                    splitting into the same two accounts in opposite part
                    orders, held at each one's first balance write, both commit
                    (with the run's up-front account locks removed, one
                    deadlocks). transaction-rules-run.structure-commit.spec.ts
                    ("a target account closed between the preview and the
                    run's locks") asserts the refusal before any write and the
                    after-commit dispatch withheld; convert-to-transfer.spec.ts
                    ("bound for a closed target", "future-dated and bound for a
                    closed target", "reads the target under its balance-write
                    lock") asserts the conversion's own refusal.
                    backend/test/integration/scheduled-auto-post-delegate-rules.integration.spec.ts
                    drives the real hourly cron: a schedule a delegate created,
                    or edited last, and an occurrence whose override a delegate
                    created or edited, each auto-post as a plain row with no
                    counterpart; the owner's own schedule, and a delegate's
                    schedule the owner changed since, run the owner's
                    conversion; a delegate's pause, resume, unchanged resend
                    or occurrence auto-post toggle on the owner's schedule
                    keeps the owner's conversion, and the owner's pause and
                    resume of a delegate's schedule keeps it plain.
                    scheduled-transactions.controller.spec.ts asserts the
                    marker comes from req.user.isActing on every create and
                    edit route; schedule-posting-content.spec.ts holds the
                    timing column lists to database/schema.sql.
Status              partial
```

Status is `partial` for one gap the data cannot close: a schedule or an
occurrence override an acting delegate wrote before migration
`20261207044438_scheduled_written_by_delegate.sql` reads `written_by_delegate =
false`, because nothing recorded the actor (`action_history` keeps none), so its
automatic posting still runs the owner's structural rules until a delegate next
changes what it posts. Every write since the migration is covered. The gaps
closed most recently: a manual run now reads its target
accounts again under the locks it takes before its first write and refuses, with
409 `PREVIEW_CHANGED` and nothing written, when one closed since the plan
(rather than rolling back on a generic closed-account error, or, for a
future-dated row, writing a counterpart into the closed account through
`recalculateCurrentBalance`); `convertRowToTransfer` refuses a closed target
under its lock for every date; and the run's account-lock order has its
two-connection test; and the auto-post cron, which used to run the owner's
structural rules on a schedule or override an acting delegate wrote, now posts it
as a non-owner's write, from the `written_by_delegate` marker the schedule and
the override carry (the gap the entry used to list as accepted); the marker
moves only on an edit that changes what the row posts, so a delegate pausing the
owner's schedule does not switch the owner's rules off, and the owner pausing a
delegate's schedule does not switch them on. Earlier: the
undo of a structural run, and of a create a rule restructured, dispatches the
net-worth recompute for every account it moved after the commit; and a target
account closed while a create or an import waits on it skips the action,
recorded as `transfer_account_unavailable`, and the create commits.

Lock order, stated as the code has it: a run takes its transaction-row locks
(`lockTransactionRows`, ascending id), then every target account at once in
ascending id order, before its first write. That is the order the other
transaction writers use (a row, then the account whose balance it moves), and it
is not the "accounts before transactions" of `docs/concurrency-and-idempotency.md`
section 5 rule 1, which no existing writer follows. A create or an import locks
every target account its rules name, in one ascending statement, the first time a
row's plan has a structure (`openRuleTargetsPlanner`): after its own insert and
the loan facts' schedule and account locks, and before the rules' payee
creation, field patch and tags and the source account's delta. That is the
run's order (accounts locked before its payee creation and writes); before this,
the create locked one target as its balance delta ran, after those writes.

### INV-RULE-003 -- the preview, the draft test and the commit of a rule are one planner, and a run commits only the plan that was previewed

```text
Statement           What a rule would do to a row is decided by one pure planner
                    (planRuleEffects). The create path, the import, the
                    confirmation preview, the preview and the draft test of a
                    manual run and the commit of that run all call it, so no
                    surface can show an effect the commit does not write or
                    write one it did not show. A manual run commits only the plan
                    that was previewed: the commit re-plans inside its own
                    transaction, under the rule's share lock and the candidate
                    rows' locks, and refuses with 409 PREVIEW_CHANGED, before any
                    write, when the fingerprint of the new plan differs from the
                    preview's. The structural plan (a split's parts and signed
                    amounts, a conversion's target account, clearCategory and
                    counterpart amount) is part of the planned changes and of
                    the fingerprint.
Source of truth     transaction_rules (the rule and its revision), the matched
                    rows as they are under the commit's locks
Enforcement         planRuleEffects (backend/src/transaction-rules/rule-effects.ts)
                    is the only evaluator; the applier reaches it through
                    planForRow / planResolved / planWithChains (applyToNew,
                    previewForRow) and the run service through the same
                    planWithChains (TransactionRulesRunService.plan, used by
                    previewRun, previewDraft and run). planFingerprint
                    (rule-run-fingerprint.ts) hashes the rule revision and each
                    row's canonical changes including changes.structure, so a
                    changed part, target or counterpart amount changes the
                    digest. convertRowToTransfer additionally refuses, under the
                    row's lock, a row whose amount is no longer the planned
                    counterpart amount (CONVERT_TO_TRANSFER_REFUSED), so the
                    create path, which has no fingerprint, cannot write a sum the
                    plan did not describe.
Concurrency scope   the run: the rule row FOR SHARE, then the candidate rows
                    ascending by id, then the target accounts ascending by id
Retry semantics     A refused commit writes nothing; the client previews again
                    and commits the new fingerprint.
Crash semantics     The re-plan, the comparison and the writes share one
                    transaction.
Failure response    409 PREVIEW_CHANGED with the new fingerprint, also when a
                    target account closed between the plan and the run's account
                    locks; a conversion whose row amount moved since the plan is
                    refused and rolls the transaction back.
Required tests      Present: rule-run-fingerprint.spec.ts;
                    transaction-rules-run.structural.spec.ts (the preview lists
                    the parts and the conversion with its amount, the
                    fingerprint changes with them);
                    transaction-rules-run.structure-commit.spec.ts ("refuses with
                    PREVIEW_CHANGED when a converted row's amount changed since
                    the preview", "dispatches nothing when the write is refused
                    before it (stale preview)"); convert-to-transfer.spec.ts
                    ("writes nothing when the row's amount is no longer the
                    planned one"); backend/test/integration/transaction-rules-structural.integration.spec.ts
                    ("refuses a commit when the row's amount changed since the
                    preview").
                    The target accounts' open state is not in the fingerprint;
                    the run reads it again under the account locks it takes
                    before its first write and refuses with PREVIEW_CHANGED when
                    a target closed since the plan
                    (transaction-rules-run.structure-commit.spec.ts and
                    transaction-rules-run-target-lock.integration.spec.ts, see
                    INV-RULE-001).
                    Missing: no source-scanning guard fails a second evaluator of
                    a rule's condition or actions outside rule-effects.ts.
Status              partial
```

The status is `partial` because "one planner" is held by the call structure and
the tests above, not by a guard that fails on a second evaluator.

### INV-RULE-004 -- a rule is evaluated only for a row dated inside its active window

```text
Statement           A rule with an active window (activeFrom, activeTo, either
                    side optional) is evaluated only for a transaction whose
                    calendar date is known and inside the window, inclusive at
                    both ends. Outside it, or for a row with an unknown date, the
                    rule is traced as skippedRule "outside_active_window" and
                    contributes nothing: no effect, no stop-processing, no AI
                    review request. A manual run's startDate and endDate only
                    narrow what is scanned and never widen the window.
Source of truth     transaction_rules.active_from and active_to (DATE, with a
                    CHECK that active_from <= active_to); the transaction's own
                    calendar date
Enforcement         The pure planner decides it, before the condition
                    (planRuleEffects in
                    backend/src/transaction-rules/rule-effects.ts), so the
                    create path, the import, the preview, the draft test and the
                    manual run give one answer. Dates compare as YYYY-MM-DD
                    strings, never through a Date. The run service intersects its
                    scan filters with the window
                    (TransactionRulesRunService), and the window is part of the
                    rule revision and so of the run fingerprint. The DTOs refuse
                    a non-calendar date and an inverted window, and the database
                    CHECK ck_transaction_rules_active_window (declared on the
                    TransactionRule entity as well as in the migration and
                    schema.sql) refuses an inverted window the DTO missed. The
                    draft test (previewDraft) runs the window it is sent: it
                    takes activeFrom and activeTo from the request body and
                    treats a blank side as open, exactly as a save does, so it is
                    enforced only through the window fields the client sends.
                    The client's Test panel must send them; the guard for that is
                    frontend/src/components/rules/RuleEditor.test.tsx (the case
                    "sends the draft window with the test, and marks the result
                    out of date when the window moves").
                    A client that omitted the fields would test the rule over
                    rows its saved window excludes.
Concurrency scope   per evaluated row; the window is read with the rule
Retry semantics     Idempotent: the same row and the same window give the same
                    skip.
Crash semantics     No state of its own; a skipped rule writes nothing.
Failure response    An inverted or non-calendar window is refused before any
                    write (DTO validation, and for a draft before the scan).
Required tests      Present: rule-effects.active-window.spec.ts (both sides, an
                    open side, an unknown date, decided before the condition, no
                    AI review from an outside rule);
                    transaction-rules-run.active-window.spec.ts (nothing written
                    outside the window, the scan narrowed and never widened, the
                    fingerprint changes with the window, a draft honours it);
                    transaction-rules.service.active-window.spec.ts; and
                    backend/test/integration/transaction-rules-active-window.integration.spec.ts
                    on real PostgreSQL (create outside and inside the window, a
                    manual run, a draft test given a window, an inverted window
                    refused by the service, and by the database CHECK itself).
                    Missing: the server cannot tell a draft test that should
                    have carried the window from one that deliberately has
                    none, so the Test panel's behaviour is held only by the
                    frontend test named above.
Status              partial
```

### INV-RULE-005 -- a pass that settles folds chronologically

```text
Statement           A rule pass (a manual run's preview or commit, or
                    applyToNew over several rows) that contains a
                    settle_loan_installment action plans its rows oldest first,
                    and prices each settlement on the debt the ledger will hold
                    at its slot once every settlement planned earlier in the
                    pass is written: datedLoanDebt at the slot, less the
                    principal and extra principal of the earlier planned,
                    not yet written settlements on the same loan whose rows are
                    dated on or before the slot. A slot planned earlier in the
                    pass is claimed for every later row. The preview and the
                    commit fold through the same code, and the imports insert
                    rows in date order before rules run.
Source of truth     the transactions ledger (datedLoanDebt) and the pass's own
                    plan; docs/specs/loan-installment-settlement.md sections 7.2
                    and 9.4.
Enforcement         Built (B6 of
                    docs/specs/loan-installment-settlement.md):
                    loadCandidateUnits takes direction "ASC" when a rule of
                    the run carries the action and "DESC" otherwise
                    (TransactionRulesRunService.plan, rule-run-candidates.ts),
                    and the preview reports scanOrder; plan() threads
                    priorSettlements, the settlements planned so far in the
                    pass and none of them written, into the pure planner, so
                    each row is priced on datedLoanDebt at its slot less the
                    principal of the earlier planned rows dated on or before
                    it, in the preview and the commit alike; a row the strict
                    reconciled lock keeps is not folded. changes.loanSettlement
                    (with debtBefore) is in canonicalChanges
                    (rule-run-fingerprint.ts), so a commit whose fold differs
                    from its preview refuses with PREVIEW_CHANGED
                    (INV-RULE-003). applyToNew orders its rows by
                    (transaction_date, created_at, id), writes each settlement
                    before the next row plans and drops the loan's cached
                    facts after each write
                    (transaction-rules-applier.service.ts), so the next row
                    reads the claim and the debt the write left and
                    priorSettlements stays empty there: a written settlement
                    is never subtracted twice. Every import path orders its
                    rows by date, stable within a date, through
                    orderByDateStable (backend/src/common/date-order.util.ts):
                    the QIF, OFX and CSV loops of ImportService,
                    eligibleImportRuleIds for a Money file, and the rules
                    batches of BankSyncWriterService, which also returns the
                    accounts a rule moved for the after-commit recompute
                    (INV-CACHE-001). The rules editor's action card and run
                    preview (F1), the rule creation on the mortgage and
                    loan-setup paths (B7), the Loan Details Payment matching
                    panel (F3) and the assistant/MCP name form (B8) are all
                    built, with every locale carrying the action's strings
                    (Q).
Concurrency scope   the run (its locks, INV-RULE-003); per import transaction
Retry semantics     A re-run plans the same fold from the same ledger; rows
                    already settled are splits and are skipped.
Crash semantics     -- (a planning rule; the writes are INV-LOAN-008's)
Failure response    409 PREVIEW_CHANGED when the commit's fold differs from the
                    preview's.
Required tests      transaction-rules-run.loan-settlement.spec.ts (ASC only
                    with the action, DESC without; three rows chained through
                    preview and commit with one fingerprint; a payment landing
                    between two rows after the preview refused);
                    transaction-rules-applier.settlement-write.spec.ts (rows
                    oldest first whatever order they were listed, a written
                    settlement not folded twice); rule-run-candidates.spec.ts;
                    import.service.spec.ts, apply-import-rules.spec.ts,
                    bank-sync-writer.service.spec.ts and
                    bank-sync.service.spec.ts (the stable date sort on each
                    path, the affected accounts dispatched); PostgreSQL:
                    transaction-rules-loan-fold.integration.spec.ts (a file
                    listed newest first settles three months in a chain, and
                    the same rows settled by one run store the same price).
Status              enforced
```

### INV-RULE-002 -- a rule applies inside the inserting transaction, on every creation path

```text
Statement           Every path that creates a transaction the user's rules are
                    meant to see runs them inside the transaction that inserts
                    the row, after the row, its splits and its explicit tags are
                    written and before the commit, so a rollback of the insert
                    rolls back the rule effects and no committed row escapes the
                    rules a path is supposed to apply.
Source of truth     transaction_rules (enabled rules for the trigger, in position
                    order); transaction_rule_applications for the trace
Enforcement         The applier takes the caller's EntityManager
                    (TransactionRulesApplierService.applyToNew,
                    applyToNewTransfer, loadRulesFor), so it cannot open a
                    transaction of its own. Call sites: TransactionsService.create
                    (REST, joint register, scheduled posting, AI, MCP, createBulk);
                    writeTransferLegs in transaction-transfer.service.ts;
                    ImportRegularProcessorService.processTransaction (QIF, OFX,
                    CSV); applyImportRules over the rows writeTransactions
                    inserted, in MnyImportService. The guard
                    backend/src/transaction-rules/rule-application-sites.guard.spec.ts
                    scans the tracked sources for every insert into
                    `transactions` (create(Transaction, ...), new Transaction(),
                    INSERT INTO transactions, insert().into, a held repository's
                    insert/save, and any INSERT INTO "${table}") and fails on a
                    file that is neither in APPLYING_SITES (the spec asserts the
                    owning file still calls the applier, comments stripped) nor in
                    EXEMPT_INSERT_SITES with a reason. Both lists must contain only
                    files that still hold an insert site. Exempt by decision:
                    backup restore, seed and demo data, action-history undo and
                    redo, the cash legs of an investment transaction (REST, QIF,
                    MNY), and the transfer counterpart and split transfer legs
                    created by the import processors and by createSplits /
                    addSplit (open question Q2 of the design).
                    Shared-finance posting rows are also exempt by reviewed
                    decision: their cash, transfer and category rows implement
                    the owner's accepted preview. The rule/booking regression
                    in shared-expenses-booking.integration.spec.ts supplies an
                    active category rule and checks that accepted projection.
Concurrency scope   per inserted row; the rules are read inside the same
                    transaction as the insert
Retry semantics     A retried request that inserts again is a new row and runs the
                    rules again; a retry that is refused before the insert runs
                    none.
Crash semantics     Before commit, neither the row nor a rule effect exists. After
                    commit, both do. There is no state where a row committed and
                    its rule effects did not, because they share the transaction.
Failure response    A stored rule that no longer validates is not loaded
                    (loadRulesFor). A failure after the rule step, or inside it,
                    rolls the insert and the rule effects back together; the
                    integration specs cover a failure after the step.
Required tests      Present: the guard above (including the scanner's own cases
                    in both directions); the integration specs
                    backend/test/integration/transaction-rules-apply.integration.spec.ts,
                    transaction-rules-import.integration.spec.ts and
                    transaction-rules-transfer.integration.spec.ts, on real
                    PostgreSQL, including that a rolled-back insert leaves no
                    rule effect. Missing: the guard's unit is the file, not the
                    statement, so it cannot see that a listed applying file
                    still holds an unevaluated insert (the import processor's
                    transfer legs), and it cannot see a creation path that goes
                    through a helper it does not scan for; the transfer legs are
                    tracked by Q2 rather than by a failing check.
Status              partial
```

Status is `partial` because the guard holds the file, not each insert: the
transfer counterpart and split-transfer legs inside two applying files are
unevaluated by decision (Q2), and the exemption list is a reviewed decision, not
a proof that no exempt path should ever apply rules. It becomes `enforced` when
Q2 is decided and those legs either call the applier or move to a per-site
exemption the guard can check.

## Email receipts

Design: `docs/future-plans/email-receipts.md` (section 7). Arithmetic:
`docs/specs/email-receipt-matching.md`.

### INV-RECEIPT-001 -- a receipt mailbox is read, never written

```text
Statement           Monize never sets a flag on, moves, copies, deletes or appends
                    to a message in a receipt mailbox, whichever way it logged in.
Source of truth     the IMAP server's folder
Enforcement         backend/src/email-receipts/imap/imap-mailbox-client.ts is the
                    only importer of imapflow; it opens the folder with
                    readOnly: true (EXAMINE) and fetches with source: true, which
                    imapflow sends as BODY.PEEK[]; the re-read after approval
                    that attaches a receipt's PDFs (fetchByUids) is the same
                    client with the same options. imap-source-scan.spec.ts fails
                    on a write call anywhere under backend/src/email-receipts/,
                    on an open without readOnly: true, and on a second importer.
Concurrency scope   mailbox
Retry semantics     a read repeated is a read
Crash semantics     nothing on the server to undo
Failure response    --
Required tests      Present: imap-mailbox-client.spec.ts (options, fetchByUids
                    included), imap-source-scan.spec.ts. Missing: a run against a real IMAP
                    server asserting \Seen stays unset (task E1).
Status              enforced
```

### INV-RECEIPT-002 -- a receipt email is stored once, and the cursor moves with the rows

```text
Statement           A message (mailbox, UIDVALIDITY, UID) is one email_receipts
                    row however many polls read it, and the stored UID cursor
                    never passes a message that was not stored.
Source of truth     email_receipts, email_receipt_mailboxes.last_uid
Enforcement         UNIQUE (mailbox_id, uid_validity, uid) with INSERT ... ON
                    CONFLICT DO NOTHING; the cursor is advanced by a conditional
                    UPDATE (it only rises on one UIDVALIDITY) in the transaction
                    that inserts the rows (email-receipt-poll.service.ts). The
                    archive import stores under (mailbox_id, 0, hash uid) with
                    the same ON CONFLICT and never moves the cursor
                    (email-receipt-import.service.ts).
Concurrency scope   mailbox
Retry semantics     a failed poll leaves the cursor where it was; the next poll
                    re-reads and the unique key drops what was stored
Crash semantics     before commit: neither rows nor cursor; after: both
Failure response    the mailbox's last_error, shown on the settings screen
Required tests      Present: email-receipts-pipeline.integration.spec.ts (the
                    same UID twice gives one row), poll service unit spec.
Status              enforced
```

### INV-RECEIPT-003 -- a receipt changes the ledger only through the review card

```text
Statement           Nothing a receipt carries is written to a transaction except
                    by /ai/actions/confirm with the signed card built for it, and
                    the card never carries an amount, a date, an account or a
                    status change. A profile's tag and the categories the AI
                    chose are part of the card (tags are added, never removed;
                    an AI category is display-only and a person approves it).
                    Auto-apply, when the user turned it on, calls the same
                    confirm with the card it built, never for a forward (the
                    sender of a forward is a claim of its text; only the
                    owner's own forward is read as the shop's at all,
                    A26-H02); the daily AI write limit
                    is exempted for a profile's proposal only by the user's own
                    stored mailbox switch, decided on the server.
Source of truth     ai_review_requests (kind email_receipt), transactions
Enforcement         The proposal is AiReviewProposalInput (splits, category,
                    payee, description, tagNames); AiReviewWorkService.submit validates it
                    (exact split sum, owned categories, no transfer) and signs the
                    card; confirm marks the request applied in the write's own
                    transaction (markApplied). The auto-apply gate is a pure
                    function with a table test (email-receipt-pipeline.service.spec.ts);
                    it refuses a reading with an AI-chosen category (aiCategorized).
                    A parser draft (kind email_parser_draft) never reaches a
                    transaction: submit refuses the kind, and the only write is a
                    disabled parser through EmailReceiptParserToolsService.
                    Attaching an approved email's PDFs is not a ledger write:
                    ReceiptPdfAttachService runs only for a request already
                    applied, writes nothing but attachments through
                    AttachmentsService.create, and re-checks under the
                    transaction's row lock (its precondition) that the request
                    is still applied on that transaction.
Concurrency scope   transaction row
Retry semantics     a second confirm of the same card is refused by the
                    single-use claim and by markApplied
Crash semantics     the request stays proposed until the write commits
Failure response    409 when the request is no longer proposed; the proposal
                    stays in the inbox when auto-apply is refused
Required tests      Present: email-receipts-pipeline.integration.spec.ts (a
                    proposal applied end to end), ai-review-requests integration,
                    email-receipts-forwarded-sender.integration.spec.ts (an
                    outside sender's pasted forward block is not the shop's;
                    the owner's forward is never auto-applied),
                    email-receipt-pipeline.profile.spec.ts ("never auto-applies a
                    receipt whose categories the AI chose"),
                    email-receipt-attachments.integration.spec.ts (PDFs attach
                    only after approval; a deleted transaction gets nothing).
Status              enforced
```

### INV-RECEIPT-004 -- a mailbox connection reaches only a public address

```text
Statement           The IMAP socket of a non-admin's mailbox connects to a public
                    address unless the operator listed the host (or host:port)
                    in EMAIL_RECEIPTS_PRIVATE_HOST_ALLOWLIST.
Source of truth     DNS at connect time
Enforcement         mailbox-host-policy.ts: on save, an IP literal, a blocked
                    name and a name that resolves privately are refused; at
                    connect, an IP literal is refused and publicOnlyLookup is the
                    socket's lookup, so the address checked is the address
                    connected to. An OAuth mailbox connects to the provider's
                    fixed host only.
Concurrency scope   connection
Retry semantics     --
Crash semantics     --
Failure response    400 on save; the poll records the refusal as last_error
Required tests      Present: mailbox-host-policy.spec.ts,
                    imap-mailbox-client.spec.ts (lookup passed, literal refused).
Status              enforced
```

### INV-RECEIPT-005 -- a mailbox secret is encrypted and never returned

```text
Statement           The mailbox password and the OAuth refresh token are stored
                    only as EncryptionService ciphertext, an access token only in
                    memory, and none of them is returned by the API, written to a
                    log line or stored in last_error.
Source of truth     email_receipt_mailboxes.password_enc, oauth_refresh_token_enc
Enforcement         the view carries passwordSet / oauthConnected booleans; the
                    entity column is select: false; the table is excluded from
                    backups; mailbox-failure.util.ts redacts the password, the
                    tokens and the SASL PLAIN / XOAUTH2 strings; the OAuth token
                    client redacts every request-body value from a transport
                    error.
Concurrency scope   mailbox
Retry semantics     --
Crash semantics     --
Failure response    --
Required tests      Present: email-receipt-mailbox.integration.spec.ts
                    (ciphertext stored, no secret in any stored error),
                    mailbox-failure.util.spec.ts, oauth-token.client.spec.ts.
Status              enforced
```

### INV-RECEIPT-006 -- one poll per mailbox at a time

```text
Statement           Two replicas, or the cron and "Poll now", never read one
                    mailbox at the same time.
Source of truth     job_claims (email_receipt_poll, user, mailbox)
Enforcement         JobClaimService.claimLease around the whole poll, released by
                    token in finally and renewed while the poll runs
                    (whileLeaseHeld); withUserContext wraps the lease. The TTL
                    (POLL_LEASE_MS) is the 8-minute work budget plus the slowest
                    provider call (PROVIDER_CALL_BUDGET_MS) plus 2 minutes, and no
                    provider call starts past the budget. An automatic parser
                    draft holds its own per-sender claim
                    (email_receipt_parser_draft, user, domain) with a
                    token-fenced save, so a poll that outran a retaken lease does
                    not draft a sender twice (A26-L13).
Concurrency scope   mailbox
Retry semantics     a lost lease expires POLL_LEASE_MS after its last renewal;
                    the poll starts no new work after 8 minutes
Crash semantics     the lease expires; INV-RECEIPT-002 makes a repeated read safe
Failure response    "Poll now" answers busy
Required tests      Present: rls-context-smoke.spec.ts (real lease), poll service
                    unit spec, provider-lease-overrun.integration.spec.ts (a
                    second poll after the first's lease was expired mid-draft:
                    one provider call, one draft). Missing: a two-instance cron
                    test.
Status              enforced
```

### INV-RECEIPT-007 -- an OAuth callback completes only its own flow, once

```text
Statement           A code posted to oauth/complete is exchanged only for the user
                    who started the flow, within 10 minutes, and only once.
Source of truth     the encrypted state envelope, single_use_tokens
Enforcement         oauth-state.ts: the state is EncryptionService ciphertext of
                    the user id, provider, PKCE verifier, nonce and expiry; the
                    user id is compared with the JWT's before the nonce is claimed
                    with SingleUseTokenService.
Concurrency scope   OAuth flow
Retry semantics     a failed exchange spends the state; the user starts again
Crash semantics     --
Failure response    400
Required tests      Present: oauth-state.spec.ts, email-receipt-mailbox
                    integration (replay and foreign user against the real table).
Status              enforced
```

### INV-RECEIPT-008 -- a trade confirmation creates a transaction only through the review card

```text
Statement           A brokerage trade-confirmation email (a profile with a
                    `trade` section, or an agent's answer to "Recognize as a
                    trade") creates an investment transaction only by
                    /ai/actions/confirm with the signed create_investment_transaction
                    card built for it. This is the one way a receipt moves money
                    (INV-RECEIPT-003 excludes it), and it is bounded the same way:
                    the card is signed, single-use and expires, and the
                    email_trade request is marked applied in the write's own
                    transaction. The executed total is the fact and is signed on
                    the card and stored as given (INV-TRADE-001); the security is
                    the user's own and active, found by ticker without guessing
                    (an exact symbol beside a listing in another currency is
                    decided by the one the account already trades, else refused),
                    and an email whose amounts name another currency than the
                    security's is refused. A trade the ledger already holds is
                    not booked again: a matching row no other email accounts for
                    (email_receipts.investment_transaction_id) makes the email
                    `trade_exists`, refuses an agent's or the inbox's card, and
                    refuses the confirm itself; a matching row another email
                    accounts for is a second identical fill, proposed but never
                    auto-applied. Auto-apply, when the user turned it on, calls the
                    same confirm and only for an approved profile, a complete
                    reading whose price agrees with its shares and total, no
                    matching row at all, a card that built, and an email that
                    is no forward. A forwarded header block re-identifies an
                    email (and so chooses the profile) only when the outer
                    From is the owner's own address (the mailbox login or the
                    verified account email); anybody else's pasted block is
                    text (A26-H02). No automatic pass
                    (the poll's rematch, a bulk run) replaces a trade proposal:
                    one waiting for approval, or dismissed, stays as it is. A
                    trade that pays a scheduled bill or deposit posts that
                    occurrence instead of creating a second row (the due date is
                    signed, the occurrence is the schedule's next one within less
                    than half its cycle of the trade's day, and the card is
                    previewed with the schedule's funding account); a card whose
                    occurrence was posted or moved since it was proposed is not
                    approvable. Linking a trade email to a transaction already in
                    the ledger records that row on the email, once, and marks the
                    schedule paid with no money written.
Source of truth     ai_review_requests (kind email_trade), investment_transactions,
                    email_receipts.investment_transaction_id
Enforcement         EmailReceiptTradeService queues the request claimed by the
                    receipts key and AiReviewWorkService.submitTrade builds and
                    stores the card (AiReviewRequestsService.enqueueTrade, one open
                    request per email by uq_ai_review_requests_trade_open); an
                    agent's answer goes through the same buildTradeCard. Every
                    "already booked" question is findTradeInLedger
                    (ai-review/trade-ledger.ts). Confirm passes create() (or the
                    schedule's post()) a beforeWrite hook that runs
                    AiReviewRequestsService.markTradeApplied and findTradeInLedger
                    under the holdings lock, before any row is written, and an
                    afterWrite hook that records the row on the email in the same
                    transaction. The pipeline returns unchanged under
                    onlyWhenStatusIn for an email whose request is an open or
                    dismissed email_trade one, and selectRematch never selects one.
                    resolveForwardedIdentity (imap/forwarded-receipt.ts) honours
                    a forwarded block only for an outer From in loadOwnAddresses
                    (poll/own-addresses.ts), at ingestion and in the pipeline's
                    heal; both auto-apply gates read isForwardedReceipt.
                    An account rule chooses between accounts the profile already
                    names, never the sender: `forwardedBy` matches the address
                    in email_receipts.auto_forwarded_by (the X-Forwarded-For
                    header whose last address is the mailbox's login; a
                    login with no `@` is compared with the part before the `@`.
                    An email with more than one such header, or a header that
                    lists more than two addresses, records no forwarder,
                    autoForwarderOf), and resolveTradeAccount never uses the
                    default account once any rule names a forwarder. An `ignore`
                    rule (which must name its forwarder) makes the email
                    `ignored` with the reason trade_rule_ignored, queues no
                    request and sets no auto-apply
                    (docs/specs/email-receipt-trade-forwarder.md).
Concurrency scope   email_receipts row (pipeline, link), holdings scope (confirm)
Retry semantics     a second confirm of the same card is refused by the
                    single-use claim and by markTradeApplied; a person's reprocess
                    closes the email's open request and queues a new one; an
                    email that accounts for a row is not reprocessed or relinked
Crash semantics     the request stays proposed until the write commits
Failure response    409 when the request is no longer proposed or has expired, or
                    the trade is already booked; the proposal stays in the inbox
                    when auto-apply is refused
Required tests      Present: email-receipt-trade.service.spec.ts,
                    ai-review-work.service.spec.ts, ai-actions.service.spec.ts,
                    investment-transactions.service.spec.ts,
                    email-receipt-trade-link.service.spec.ts,
                    email-receipt-pipeline.service.spec.ts,
                    email-receipts-forwarded-sender.integration.spec.ts (real
                    PostgreSQL under RLS: the poll, the card and confirm; an
                    outside sender's forward books nothing, the cash stays
                    10 000.00; the owner's forward waits for a person),
                    email-receipts-trade-forwarder.integration.spec.ts (real
                    PostgreSQL under RLS: the poll, the pipeline and the card
                    with two people's accounts told apart by forwarder; the
                    ignore outcome and Restore ignored before and after a rule
                    changes; no default account once a rule names a forwarder;
                    an automatic post only with the mailbox switch on),
                    parse-trade.spec.ts and trade-reading.spec.ts (the account
                    choice).
                    Absent: the two-connection race of two confirms, or of a
                    link and a confirm, against real PostgreSQL.
Status              enforced
```

## Deliveries

Design: `docs/specs/delivery-tracking.md` (section 7). A delivery is a record
beside a transaction; it never moves money, so no FX or rounding invariant
applies.

### INV-DELIVERY-001 -- a delivery's status is its events' furthest

```text
Statement           A delivery's status is the furthest of what its events
                    count as, and its status_at the earliest occurred_at among
                    the events that count as it. There are eight statuses;
                    ready_for_pickup ranks above delivered on purpose, because
                    a parcel delivered to a counter still waits there. Once
                    the order was ready for pickup, a picked_up event dated at
                    or after the earliest ready_for_pickup, or a delivered one
                    at least DROP_OFF_REPORT_MS after it, counts as collected;
                    any other event counts as its own status. Finished means delivered or collected. A late
                    "shipped" after "delivered" leaves the status; removing
                    the furthest event (or the ready_for_pickup event) moves
                    it back. A delivery whose last event is gone is deleted,
                    so none exists without an event.
                    (docs/specs/pickup-orders.md sections 2, 3 and 7)
Source of truth     delivery_events (the rows); deliveries.status and
                    status_at are derived from them
Enforcement         recomputeDelivery (backend/src/deliveries/delivery-recorder.ts)
                    locks the delivery row (pessimistic_write), reads its
                    events, applies the pure computeDeliveryState, which
                    reads countedStatuses
                    (backend/src/deliveries/delivery-status.ts) and writes the
                    result or deletes the emptied delivery. It runs in the
                    transaction of every event write (place, link, move,
                    remove, stop tracking, carry-over). lockDeliveries takes
                    the target transaction FOR KEY SHARE, then every delivery
                    a write needs in one statement ORDER BY id FOR UPDATE;
                    the email and event locks come after (lock order in the
                    header of delivery-recorder.ts). The register computes the
                    least advanced status of a transaction's deliveries in
                    SQL, not from this state.
Concurrency scope   delivery
Retry semantics     a recompute is idempotent: it writes nothing when the state
                    is unchanged
Crash semantics     the event write and the recompute share one transaction:
                    before commit neither happened, after commit both did
Failure response    a lost placement race re-chooses the delivery (up to
                    MAX_PLACE_ATTEMPTS), then 409
Required tests      Present: delivery-status.spec.ts (the pure state and the
                    counted statuses, each case in both orders of arrival),
                    delivery-recorder.spec.ts (lock before read, furthest wins
                    at the earliest time, move back, delete on empty, no write
                    when unchanged, collected stored after a ready order), delivery-carry-over.spec.ts (merge by
                    tracking number), delivery-overrides.spec.ts, and the
                    integration spec's "moves the status back when an event is
                    removed" case, its pickup cases (ready then picked up ends
                    collected whichever email is read first; both CHECKs
                    admit the two new statuses and refuse an unknown one) plus the bank-sync and import-duplicates
                    carry-over cases against real PostgreSQL.
                    Missing: a two-connection race of two event writers to one
                    delivery; the only two-connection case is a transaction
                    delete against a scan (INV-DELIVERY-002), and the delivery
                    lock itself is asserted by the unit spec.
Status              enforced
```

### INV-DELIVERY-002 -- one email yields at most one event

```text
Statement           A stored email has at most one delivery event, however
                    often the delivery pass reads it.
Source of truth     delivery_events.email_receipt_id
Enforcement         the partial unique index uq_delivery_events_email_receipt
                    (WHERE email_receipt_id IS NOT NULL) in database/schema.sql;
                    insertEmailEvent (delivery-recorder.ts) inserts
                    ON CONFLICT DO NOTHING under the email's row lock and
                    answers null when the event exists. The scan reads and
                    matches the email unlocked, takes the transaction and
                    delivery locks, then locks the email and re-checks
                    delivery_scanned_at and the receipt link
                    (DeliveriesService.recordEmailEvent). A gone or unlinkable
                    target leaves the event unmatched, never a failure.
                    A backup restore keeps an event's email only for the
                    first event naming an email the restoring user still has
                    (relinkRestoredDeliveryEvents), and marks unread only the
                    emails left with no event (settleRestoredDeliveries); the
                    three email-delete paths delete the emails' unmatched
                    events (deleteUnmatchedEventsOfEmails).
Concurrency scope   email
Retry semantics     a second pass over the same email is a no-op
Crash semantics     the event and email_receipts.delivery_scanned_at are written
                    in one transaction, so a crash leaves the email unscanned
                    and the next poll reads it again
Failure response    null from the insert (no second row)
Required tests      Present: delivery-recorder.spec.ts (insertEmailEvent),
                    delivery-email-disposal.spec.ts,
                    deliveries.integration.spec.ts (a second recording is a
                    no-op; the index refuses a second row for one email; a
                    transaction delete and a scan of its receipt-linked email,
                    on two connections, both complete; a VOID target leaves the
                    event unmatched; single, bulk and mailbox delete remove
                    the unmatched events), delivery-restore.spec.ts,
                    backup-restore.integration.spec.ts (a restore brings
                    deliveries back, relinks the user's own emails and reads
                    only the unlinked ones again).
Status              enforced
```

### INV-DELIVERY-003 -- delivery tracking writes no ledger row

```text
Statement           Delivery tracking writes only deliveries, delivery_events
                    and email_receipts.delivery_scanned_at. It never writes a
                    transaction, a balance or any transaction column.
Source of truth     the module's own source
Enforcement         backend/src/deliveries/deliveries.guard.spec.ts reads
                    every non-spec file under backend/src/deliveries/ and fails
                    on a SQL or repository write to any other table, or to
                    another column of email_receipts. The rematch that follows
                    a transaction write is scheduled after its commit, not
                    awaited, and never writes the transaction
                    (DeliveryRematchScheduler;
                    rematchDeliveriesAfterCommit in
                    backend/src/transactions/transactions.service.ts). The
                    carry-over (delivery-carry-over.ts) and the restore wipe
                    write only the delivery tables and delivery_scanned_at.
Concurrency scope   --
Retry semantics     --
Crash semantics     --
Failure response    the guard fails the build
Required tests      Present: deliveries.guard.spec.ts. The guard is textual: it
                    scans the deliveries directory only, so a write added in
                    another module's file is outside it (the email deletes and
                    the restore wipe call into delivery-email-disposal.ts, which
                    is inside it).
Status              enforced
```

### INV-DELIVERY-004 -- an event links only to a transaction its owner owns

```text
Statement           An event is placed on, linked to or moved to a transaction
                    only if the caller owns it (and it is a transaction a
                    delivery may sit on: not a transfer). A refused link has
                    written nothing.
Source of truth     transactions.user_id
Enforcement         loadLinkableTransaction
                    (backend/src/email-receipts/pipeline/linkable-transaction.ts)
                    is read in the same withScopedDb transaction as the link,
                    before any lock or write (delivery-overrides.ts); RLS on
                    deliveries and delivery_events (Direct bucket) is the
                    second wall. A joint-account move refuses a transaction that
                    has deliveries (joint-move.util.ts).
Concurrency scope   user
Retry semantics     a refused call is safe to repeat
Crash semantics     the check and the write share one transaction
Failure response    404 for another user's transaction or event, 409 for a
                    transfer or a changed event
Required tests      Present: delivery-overrides.spec.ts (another user's
                    transaction refused before any lock or write, for start and
                    link), deliveries.integration.spec.ts (a link to another
                    user's transaction leaves nothing written; RLS enforcing).
Status              enforced
```

### INV-DELIVERY-005 -- a dismissed event is never matched again

```text
Statement           An unmatched event a person dismissed, and an email event
                    removed from a delivery or set aside by "Stop tracking", is
                    not matched again by the poll, a rematch or a transaction
                    write, and its email is not read into a second event.
                    The one exception is a person's own "Reprocess" of that
                    email (single or bulk): reopenEmailForRescan
                    (delivery-rescan.ts) deletes the event and clears
                    delivery_scanned_at under the email's row lock, and the
                    email is read again (docs/specs/delivery-tracking.md
                    section 13).
Source of truth     delivery_events.dismissed_at
Enforcement         dismissEmailEvent (delivery-recorder.ts) and dismissEvent
                    (delivery-overrides.ts) set dismissed_at in the removing
                    transaction; every automatic selection filters on it
                    (rematchUnmatched and its per-event read in
                    deliveries.service.ts; the report's unmatched list in
                    deliveries-read.ts), and the row stays so INV-DELIVERY-002
                    stops the email from yielding a new event.
Concurrency scope   event
Retry semantics     dismissing a dismissed event is a no-op
Crash semantics     the dismissal and the status recompute share one
                    transaction
Failure response    an event dismissed while a rematch was matching it is not
                    attached (409 on a manual link)
Required tests      Present: deliveries.service.spec.ts (the selection asserts
                    "e.dismissed_at IS NULL"; an event dismissed mid-match is
                    not attached), delivery-overrides.spec.ts (removeEvent,
                    dismissEvent).
                    Missing: an integration case that runs a rematch over a
                    dismissed row against real PostgreSQL (the integration
                    rematch cases cover the date window and the owner's
                    identity); the filter is asserted on the SQL text and on
                    the mocked row.
Status              enforced
```

## Transaction search

Design: `docs/specs/advanced-search.md` (sections 4 and 5). The
syntax is one string read the same way by the register, its totals, bulk
update and the AI tools.

### INV-SEARCH-001 -- a search string has one door

```text
Statement           Every surface that takes a transaction search string reads
                    it through one parser and one clause builder, and escapes it
                    exactly once, inside the builder.
Source of truth     backend/src/transactions/apply-transaction-search.ts
                    (applyTransactionSearch, or resolveTransactionSearch plus
                    applyParsedSearch where one parse feeds several queries;
                    applyInvestmentSearch for the investment register, the
                    same parser with the investment vocabulary,
                    docs/specs/advanced-search.md section 15).
Enforcement         transaction-search.guard.spec.ts fails an import of the
                    parser or the builder (either vocabulary's) outside the
                    door's three files, and a `%` wrapped around any value
                    outside them in the transactions and reports modules: a
                    `%` that opens or closes a template beside an
                    interpolation (`%${v}`, `${v}%`), `'%' + v` or `v + '%'`
                    with any operand but a plain literal (a concatenation
                    the formatter wrapped is read as one line), `.concat`
                    or SQL `CONCAT` with `'%'` (one level of nested
                    parentheses), an array holding `'%'` and joined, a join
                    on `'%'`, and `'%' ||` or `|| '%'` in SQL. The scan is
                    lexical and per line pair: a pattern assembled over
                    several statements is left to review. In those two
                    modules a contains pattern is built once, by
                    containsLikePattern in transaction-search.util.ts, which
                    the builder's contains arms and the tag-key filter bind.
                    The tag-key filter never binds an empty term (`%%`, which
                    matches every row carrying the key): parseTagKeyFilter
                    reads a contains / notContains with a blank term as no
                    condition (the register sends one before the term is
                    typed), and buildTagKeyFilterClause throws on one
                    (tag-key-filter.util.spec.ts). Both ordinary and
                    report-scoped bulk selections use the same parser and
                    clause as the register. The custom report's text
                    filters (the legacy searchText and the filter-group `text`
                    condition) go through the door at split grain (audit
                    A26-L12); before, they were a second LIKE door with `%` and
                    `_` unescaped.
                    The controller reads `search` through one searchParam
                    (string check, cut at MAX_SEARCH_LENGTH) on every endpoint.
Concurrency scope   --
Retry semantics     --
Crash semantics     --
Failure response    A non-string `search` is a 400; more than 12 terms is a 400
                    (errors.transactions.searchTooManyTerms).
Required tests      Source scan: transaction-search.guard.spec.ts, with a
                    planted case per hand-built spelling and the
                    non-patterns it must pass; unit cases for
                    containsLikePattern and the controller cap.
Status              enforced
```

### INV-SEARCH-002 -- a single bare term finds what it always found

```text
Statement           A search of one bare word, with no qualifier, quote or
                    operator, matches exactly the rows the single-term search
                    matched before the syntax existed, on every surface.
Source of truth     The `any` arm of buildTransactionSearchWhere, which is the
                    former single-term clause's arms, moved.
Enforcement         test/integration/transaction-search.integration.spec.ts:
                    sixteen terms (LIKE metacharacters, signed and locale
                    amounts, a date) with their match sets recorded on
                    2026-10-12 against the former clause while both existed.
Concurrency scope   --
Retry semantics     --
Crash semantics     --
Failure response    --
Required tests      PG integration.
Status              enforced
```

### INV-SEARCH-003 -- a term is evaluated against the row the query counts

```text
Statement           Every term of a search must hold on the same row the query
                    counts. Every call site searches at split grain: a split
                    transaction matches line by line, the register draws only
                    the matching lines with a filtered total, and a negated term
                    drops only the lines it matches. Bulk update selects the
                    transactions the register lists; which lines of a selected
                    split a category change rewrites is decided by the category
                    filter (resolveCategoryRestriction), not by the search.
Source of truth     The `grain` each call passes to the builder, correlated to
                    the split alias that call site already joins.
Enforcement         SearchClauseOptions.grain is required, so no call site can
                    omit it; the integration spec runs both truth tables of the
                    plan at both grains and the register, analytics and
                    bulk-update call sites at split grain.
Concurrency scope   --
Retry semantics     --
Crash semantics     --
Failure response    --
Required tests      PG integration.
Status              enforced
```

### INV-SEARCH-004 -- search never inflates an aggregate

```text
Statement           Matching a search never multiplies a counted row: a
                    transaction with two matching tags, categories or payee
                    names is counted once.
Source of truth     The builder: every relational arm is an EXISTS subquery and
                    every split condition of a term is one correlated subquery,
                    never a join.
Enforcement         Integration case: a transaction carrying two tags that both
                    match is one row in the register and one transaction, at its
                    own amount, in the assistant's totals.
Concurrency scope   --
Retry semantics     --
Crash semantics     --
Failure response    --
Required tests      PG integration.
Status              enforced
```

### INV-SEARCH-005 -- the assistant's totals and rows read the search alike

```text
Statement           The AI and MCP list and query tools compute their totals
                    and their rows from the same reading of the search string,
                    including one holding `%`, `_` or `\`.
Source of truth     INV-SEARCH-001's door: the totals path (getSummary through
                    createFilteredAnalyticsQuery, and getLlmGroupedBreakdown)
                    and the rows path (findAll) both pass the raw string.
Enforcement         The pre-escaping sanitizeLikePattern was deleted and the
                    guard bans a hand-built pattern; integration case: a search
                    for `50%` gives a total equal to its single matching row.
Concurrency scope   --
Retry semantics     --
Crash semantics     --
Failure response    --
Required tests      Source scan; PG integration.
Status              enforced
```

## Warranties

Specification: `docs/specs/warranty-tracker.md` (section 5), where these seven
are WTY-001 to WTY-007. The code, its specs and the other contract documents
cite that short form, which is the tail of each ID here, so a search for either
finds both.

### INV-WTY-001 -- a warranty never moves money

```text
Statement           A warranty never writes a ledger row, a balance or a
                    holding. Its purchase price is for reference: nothing sums
                    it, and the module reads a transaction and a payee only to
                    link them.
Source of truth     warranties, warranty_claims; transactions, accounts and
                    holdings are never written from backend/src/warranties/
Enforcement         warranties.guard.spec.ts walks every non-spec source under
                    backend/src/warranties/, subdirectories included, and
                    fails an import of TransactionsService or its module, of
                    a transaction writer (split, transfer, bulk create, bulk
                    update, reconciliation, remove-transaction-leg,
                    convert-to-transfer), of AccountsService or its module,
                    HoldingsService, InvestmentTransactionsService or
                    SecuritiesModule, and any mention of those four service
                    names. Its ledgerEntityWriteOffences fails the same
                    offence through an entity the module may import
                    (Transaction, TransactionSplit, Account, Holding,
                    InvestmentTransaction, or an import alias of one): a
                    write call (save, insert, update, upsert, delete, remove,
                    softDelete, softRemove, restore, recover, increment,
                    decrement, clear) on a getRepository of one (as argument
                    or generic) or a createQueryBuilder over one, directly,
                    through a name whose nearest binding is one, or through
                    a parameter typed Repository or a query builder of one;
                    such a repository handed to another call or returned;
                    an EntityManager or query-builder write naming one or its
                    quoted table, public. prefix or not (update(X),
                    insert().into(X), delete(), softDelete() or restore()
                    then from(X)); create, preload or merge of one, or new
                    of one; and raw SQL INSERT INTO, DELETE FROM, MERGE INTO,
                    TRUNCATE or UPDATE ... SET on transactions,
                    transaction_splits, accounts, holdings or
                    investment_transactions, in any case, double-quoted or
                    public-qualified. The scan reads the module's own source;
                    a ledger repository bound to a name and passed to a
                    helper outside the module is not followed (the import
                    ban and review hold that). Warranty surfaces outside the
                    module (the MCP and assistant warranty tools) read
                    through WarrantiesService.
                    The failure message names WTY-001. The service
                    reaches a purchase and a payee through their entities, by
                    read only (assertOwnedTransaction in
                    warranties.service.ts, loadLinkedTransactions in
                    warranty-linked-transaction.ts).
Concurrency scope   --
Retry semantics     --
Crash semantics     --
Failure response    --
Required tests      Source scan: warranties.guard.spec.ts, with planted
                    offences as its negative control (each import, each
                    spelling of an entity write, each SQL write) and the
                    module's own reads and its own-table writes as the
                    positive control.
Status              enforced
```

### INV-WTY-002 -- every warranty status is the server's

```text
Statement           The status and days left a surface prints for a warranty
                    (the list and its summary strip, the detail page, the
                    dashboard widget, the reminder, the AI tool) are the
                    server's, from one function.
Source of truth     warrantyStatus(expiresOn, isLifetime, today, windowDays)
                    in backend/src/warranties/warranty-status.util.ts, with
                    today the user's date: todayYMD inside a request, the
                    user's timezone in the reminder cron
Enforcement         On the server, warrantyStatus holds the only date
                    comparison. The list's status filter and the summary's
                    counts select rows through warrantyStatusBounds in the same
                    file, which warranty-status.util.spec.ts holds equal to
                    warrantyStatus on every day either side of each boundary;
                    the reminder cron takes days left from warrantyStatus;
                    getLlmWarranties reads through findAll. Every view carries
                    today, status and daysLeft. On the client,
                    WarrantyStatusBadge, WarrantyList, WarrantyDetailCard and
                    WarrantiesExpiringWidget print status and daysLeft, and
                    their unit tests pin that.
                    frontend/src/components/warranties/warranty-status.guard.test.ts
                    scans every warranty surface, comments blanked: every
                    non-test source under frontend/src/components/warranties/
                    and frontend/src/app/warranties/, and every component
                    file named for a warranty (WarrantiesExpiringWidget,
                    TransactionWarrantiesLine, TransactionLinkWarrantyDialog,
                    WarrantyBadge, SharedWarrantyPicker). It fails a
                    relational or equality comparison with expiresOn or any
                    `today` on either side, the operands read out to the
                    expression boundary through brackets, `??` and `?.` (an
                    equality against null, undefined or an empty string, or a
                    typeof check, is presence and passes); localeCompare on
                    expiresOn; new Date, Date(), Date.now, Date.parse,
                    Date.UTC or Temporal.Now; a read of today
                    (useFinancialToday, financialTodayYmd,
                    getLocalDateString, getDateStringInTimezone); an import of
                    date-fns, dayjs, moment or luxon; and a call of a named
                    date comparison or clock helper (isBefore, isAfter,
                    differenceInDays, startOfToday, formatDistanceToNow and
                    the rest of its list). The scan is lexical: an alias of
                    expiresOn is caught when it meets a today, not when it
                    meets another local name. A date a surface starts from
                    is Warranty.today, the server's. The form's helpers in
                    frontend/src/lib/warranties.ts (warrantyTermEndDate,
                    expiresBeforePurchase) work on two input dates and decide
                    no status; they are outside the scan.
Concurrency scope   --
Retry semantics     --
Crash semantics     --
Failure response    A dated warranty without expires_on (which
                    chk_warranty_expiry makes impossible) throws rather than
                    being given a status.
Required tests      warranty-status.util.spec.ts (truth table A, example 1,
                    the bounds agreement), WarrantyStatusBadge.test.tsx,
                    WarrantiesExpiringWidget.test.tsx, and the source scan
                    warranty-status.guard.test.ts with a planted fixture per
                    banned name and per comparison spelling, and the
                    surfaces' own presence checks, JSX and generics as its
                    positive control.
Status              enforced
```

### INV-WTY-003 -- an attachment has exactly one parent

```text
Statement           Every transaction_attachments row belongs to exactly one
                    transaction, warranty, shared-group, shared-entry, account
                    or account-statement parent; a transaction's
                    attachments are its own rows plus the documents of every
                    warranty linked to it, archived or not, reached through
                    warranties.transaction_id by one fragment; and, to its
                    owner, a warranty's documents are its own rows plus its
                    linked purchase's own attachments, reached the same way
                    and never copied (issue 2818).
Source of truth     transaction_attachments.transaction_id, warranty_id,
                    shared_group_id, shared_entry_id, account_id and
                    account_statement_id
Enforcement         chk_attachment_one_parent requires num_nonnulls of the six
                    parent columns to equal 1, extended by
                    20261025192210_shared_expense_documents.sql and again for
                    the account and account-statement columns by
                    20261218162002_account_documents_and_statements.sql,
                    and declared in database/schema.sql (in SQL only; the
                    entity does not carry it).
                    AttachmentsService.create and findAllFor take
                    an AttachmentParent union (attachment-parent.ts; kinds
                    transaction, warranty, shared-group, shared-entry, account
                    and account-statement, every switch ending in
                    unreachableParent), never two ids, and the controller has
                    one route per parent; both halves of a scan pair carry the
                    parent, and the cap (ten per transaction, warranty and
                    statement, fifty per account and shared group) is counted
                    on primaries per parent under lockAttachmentParent:
                    lockTransactionRow, lockWarrantyRow, lockAccountRow or
                    lockAccountStatementRow, each owner-scoped FOR UPDATE that
                    answers a missing or foreign parent 404 before any write
                    (shared parents use lockSharedGroup).
                    The private transaction/warranty reach is written once,
                    attachmentReachableFromTransactionSql and
                    reachedTransactionIdSql in attachment-parent.ts, used by
                    the transaction's attachment list (each row carrying
                    warrantyName), the register's paperclip count and
                    hasAttachments filter, has:attachment and the rule
                    engine's attachment fact; attachment-parent.guard.spec.ts
                    fails a transaction_attachments query in
                    transactions.service.ts, transaction-search.util.ts or
                    rule-facts.ts that does not call one of them, so a count
                    of own rows alone, or a reach into warranty_id that skips
                    warranties.transaction_id, cannot come back; its failure
                    message names WTY-003 and the maintainer's ruling.
                    The warranty-side reach is written once too,
                    attachmentReachableFromWarrantySql and
                    warrantyReachesAttachmentJoinSql, used by the warranty's
                    document list (owner only: a delegate's list is the own
                    rows, since a transaction's attachment keeps its
                    owner-only download), the warranty's documentCount, the
                    Add Existing candidates read and the copy's "already on
                    this warranty" refusal. A purchase attachment whose file
                    the warranty already holds as its own document (a copy
                    made before the reach) is reached once, as the own row.
Concurrency scope   the parent row (the cap)
Retry semantics     --
Crash semantics     --
Failure response    the CHECK refuses the INSERT or UPDATE; an eleventh
                    document on one parent is a 400
Required tests      Present: warranty-attachments.integration.spec.ts (no
                    parent and two parents refused, a second parent added
                    later refused, a scan pair stored under the warranty
                    alone and listed on the transaction with its warranty's
                    name, its presence in attachmentCount, has:attachment
                    and the rule facts whether or not the warranty is
                    archived, an unlinked warranty's document in none of them,
                    the warranty's delete cascading its documents, tombstoning
                    their bytes and dropping the transaction's count, a kind
                    change reaching both halves of a scan pair),
                    attachments.service.spec.ts (both parents, the cap per
                    parent, the list's reach and order, the kind change),
                    the guard; for the warranty side,
                    warranty-attachments.integration.spec.ts (the purchase's
                    attachment listed and counted for the owner and not the
                    delegate, gone on unlink, never offered or copied by Add
                    Existing); for the account parents,
                    account-attachments.integration.spec.ts (a scan pair under
                    each, another user's 404 with nothing written, a row
                    naming both refused by the six-column check, a deleted
                    statement's files tombstoned),
                    attachments.account-parents.spec.ts and locks.spec.ts.
Status              enforced
```

### INV-WTY-004 -- one reminder per threshold, across replicas

```text
Statement           Each reminder threshold (30, 7 and 0 days before
                    expires_on) notifies a warranty's owner at most once per
                    (warranty, expires_on, threshold), however many replicas
                    run the tick; a missed day never fires a burst, and
                    nothing fires after the day of expiry.
Source of truth     notifications.dedupe_key
Enforcement         warrantyExpiryDedupeKey (warranty-notifications.ts) builds
                    "wty:exp:<warrantyId>:<expiresOn>:<threshold>" and the row
                    is written through NotificationDispatchService.notify into
                    NotificationService.create (INV-NOTIFY-001), an INSERT ...
                    ON CONFLICT DO NOTHING RETURNING over
                    idx_notifications_dedupe: the insert winner fans the row
                    out, the loser gets null and sends nothing.
                    warrantyReminderThreshold picks the smallest mark at or
                    above days left, so a missed run moves to a smaller mark
                    and never fires the skipped ones. The date is part of the
                    key, so a changed expires_on fires again.
Concurrency scope   (warranty, expires_on, threshold)
Retry semantics     a re-run of the tick, on any replica, finds the key taken
Crash semantics     the row and its key commit together; a crash before the
                    commit leaves nothing and the next tick writes it
Failure response    one warranty's or one user's failure is logged and the
                    loop continues
Required tests      Present: warranty-notifications.spec.ts and
                    warranty-expiry-reminder.service.spec.ts (truth table B,
                    examples 3 and 4); warranty-expiry-reminders.integration.spec.ts
                    (two evaluations at the same instant, every day from 45
                    days out to the day after expiry, write exactly three
                    rows with three winners; a changed expires_on re-fires;
                    archived and lifetime warranties are not candidates; days
                    counted in the user's timezone).
Status              enforced
```

### INV-WTY-005 -- a refusal happens before the write

```text
Statement           A warranty or claim write that names a transaction, a
                    payee, a currency or a parent warranty the caller does not
                    own (or that does not exist) is refused before anything is
                    written.
Source of truth     transactions, payees, currencies, warranties, read by
                    (id, user_id)
Enforcement         WarrantiesService.createRow (behind create) and update
                    read the named transaction and payee by (id, userId), and
                    the currency by code, inside the withScopedDb transaction
                    that writes (assertOwnedTransaction, assertOwnedPayee,
                    assertKnownCurrency), and a miss is a NotFoundException
                    before the INSERT or UPDATE. Every claim write reads its
                    warranty by (id, userId) under lockWarrantyRow in the same
                    transaction (warranty-claims.service.ts). The CSV import
                    writes each row through WarrantiesService.createRow on the
                    manager of its one transaction, so a refused row writes
                    nothing.
Concurrency scope   the write's own transaction
Retry semantics     a refused write wrote nothing, so a retry starts clean
Crash semantics     --
Failure response    404
Required tests      Present: warranties.integration.spec.ts (another user's or
                    an unknown transaction or payee: a 404 and no row, with
                    the positive control; another user's warranty neither
                    readable nor writable), rls-context-smoke.spec.ts (the
                    refusal reads share the write's transaction).
Status              enforced
```

### INV-WTY-006 -- an import's preview and commit are one computation

```text
Statement           The preview of a warranty CSV and its commit read the file
                    through the same code, so the commit creates exactly the
                    rows the preview called valid, and nothing at all while a
                    row is invalid unless the caller chose to skip it.
Source of truth     WarrantyImportService.run(userId, content, { dryRun,
                    skipInvalid })
Enforcement         Both paths parse with parseCsvRows and map and validate
                    every row with mapWarrantyCsv inside one withScopedDb
                    transaction; dryRun returns before any write, and the
                    commit refuses a file with an invalid row unless
                    skipInvalid is set. The import dialog sends the file it
                    previewed. The file is refused above 1 MiB or 1000 data
                    rows, before it is read.
Concurrency scope   the import's own transaction
Retry semantics     a commit that failed wrote nothing; a second commit of the
                    same file creates its rows again (there is no import key)
Crash semantics     before commit nothing is written; after it, every row
Failure response    400 naming the invalid-row count, a missing column or the
                    row limit; 413 for a file over 1 MiB
Required tests      Present: warranty-import.service.spec.ts (writes exactly
                    what the dry run previewed), warranty-csv.spec.ts (the
                    Warracker column map and the invalid-row cases),
                    warranties.integration.spec.ts (a clean file's commit
                    creates the preview's valid rows; one invalid row writes
                    nothing unless skipped).
Status              enforced
```

### INV-WTY-007 -- a delegate learns no transaction through a warranty

```text
Statement           A delegate with the warranties section sees every
                    warranty, its documents and its claims, and the linked
                    purchase only when its account is one they may read;
                    otherwise linkedTransaction is null, transactionId is
                    omitted, and nothing in the response identifies the
                    purchase.
Source of truth     account_delegates.warranties_can_read and the delegation's
                    per-account READ grants
Enforcement         The read routes carry @AllowDelegate() and
                    @DelegateRequiresSection("warranties"); every write route
                    is owner-only. WarrantiesController resolves
                    delegateReadableAccountScope once per request and passes
                    it as accountScope; loadLinkedTransactions
                    (warranty-linked-transaction.ts) is the one read of a warranty's purchase and narrows it
                    with restrictToAccountScope (an empty scope reads nothing).
                    transactionId is set only for the owner or with the
                    purchase itself; linkedTransactionHidden says only that a
                    hidden purchase exists. getLlmWarranties reads through
                    findAll, so linkedTransactionId is null under the same
                    rule. The list's transactionId filter
                    (GET /warranties?transactionId=) is narrowed by the same
                    scope: for a delegate, WarrantiesService.findAll first
                    checks the purchase's account through
                    restrictToAccountScope, and an id outside the scope
                    answers the empty page an unknown id answers.
Concurrency scope   --
Retry semantics     --
Crash semantics     --
Failure response    403 for a delegate without the section, or on a write
Required tests      Present: warranties.integration.spec.ts (truth table C,
                    one case per row; every write route refused to a delegate
                    with the section; and "delegate filtering the list by a
                    purchase id: matches only a purchase in a granted
                    account", where the ungranted purchase's id answers the
                    same empty page as an unknown id and the granted one finds
                    its row), warranties.service.spec.ts (the transactionId
                    filter for a delegate), warranties.controller.spec.ts,
                    rls-context-smoke.spec.ts.
Status              enforced
```

## Account statements

Design: `docs/future-plans/account-documents.md` (D1, D4, D5, D6, D11).

### INV-STATEMENT-001 -- one statement per account and date, recorded with the reconcile

```text
Statement           An account has at most one account_statements row per
                    statement date. Finishing a reconciliation
                    (bulkReconcile) records the statement for its reconciled
                    date in the same transaction as its status writes: a
                    refused reconcile leaves no statement row, a repeated one
                    leaves one row, and a repeat without a balance keeps the
                    stored balance.
Source of truth     account_statements (account_id, statement_date,
                    statement_balance)
Enforcement         The unique index uq_account_statements_account_date
                    (ACCOUNT_STATEMENT_DATE_INDEX on the entity, and
                    database/schema.sql). One writer for (account, date):
                    upsertAccountStatement (accounts/account-statement-write.ts),
                    an INSERT ... ON CONFLICT (account_id, statement_date) DO
                    UPDATE arbitrated by that index, which writes a given
                    balance only when it IS DISTINCT FROM the stored one, so
                    an unchanged repeat writes nothing; a balance with more
                    places than the account currency's money precision is
                    refused first (assertAmountPrecision, INV-MONEY-001),
                    never rounded.
                    Both POST /accounts/:accountId/statements
                    (AccountStatementsService.ensure) and
                    TransactionReconciliationService.bulkReconcile call it
                    under lockStatementAccount, owner-scoped. The statement
                    routes (POST, PATCH, DELETE) take the account FOR UPDATE
                    (lockAccountRow); bulkReconcile takes it FOR KEY SHARE
                    (lockAccountRowKeyShare) as the first statement of its
                    transaction, before its transaction rows (accounts before
                    transactions, docs/concurrency-and-idempotency.md
                    section 5). KEY SHARE conflicts with FOR UPDATE, so every
                    statement writer still serializes on the account; it does
                    not conflict with the FOR NO KEY UPDATE of a transaction
                    edit's plain balance UPDATE, taken after the edit has
                    row-locked the transaction, so an edit holding a row
                    bulkReconcile waits for never waits on bulkReconcile (no
                    40P01). A bank sync, an import or a recalculation
                    (lockAccountsForBalanceWrite, FOR UPDATE, account first)
                    serializes with it on the account. The statement INSERT's
                    foreign-key check takes the KEY SHARE already held.
                    bulkReconcile calls the upsert inside its existing
                    withScopedDb transaction after every refusal (not found,
                    the reconciled lock, a closed account, a VOID row, a
                    statement balance with too many places, which is asked
                    right after the account lock) and
                    after the status UPDATE, so a refusal is a throw that
                    rolls the transaction back before or with the statement.
                    A PATCH to another date is refused 409 by a read under
                    the account's FOR UPDATE: every statement writer locks the
                    account in a conflicting mode before the statement row
                    (lockStatementAccount, then lockAccountStatementRow), so
                    no row can land on the date between the read and the
                    commit.
                    A statement balance is in the account's currency, so
                    AccountsService.update refuses a currency change (400
                    errors.accounts.changeCurrencyWithStatementBalances) while
                    any statement of the account has a non-null
                    statement_balance, counted inside the update's
                    transaction under its FOR UPDATE on the account, which
                    every statement writer's lock waits for. A statement
                    without a balance, and an account document, do not block
                    it.
Concurrency scope   the account row for every statement write (FOR UPDATE in
                    the statement routes, FOR KEY SHARE in bulkReconcile);
                    the unique index for the (account, date) key
Retry semantics     A repeated POST or reconcile is the same row: the upsert
                    is idempotent on (account, date).
Crash semantics     -- (one PostgreSQL transaction)
Failure response    404 for a missing or foreign account or statement; 409 for
                    a PATCH onto another statement's date; 400 for a currency
                    change while a statement records a balance
Required tests      Present: account-statements.integration.spec.ts (real
                    PostgreSQL under RLS enforcement: a repeated bulkReconcile
                    leaves one row with the last given balance and keeps it
                    when the next call omits it; a refused bulkReconcile
                    leaves no row; another user's statements are invisible and
                    refused; periodStart is the previous date under the date
                    filter; the account's delete cascades its statements and
                    their files with tombstones; "delete my data" removes the
                    statements of kept accounts; a statement with a balance
                    blocks a currency change and one without does not; a
                    two-connection case in which a connection holding a
                    transaction row FOR UPDATE then updates the account
                    balance while bulkReconcile waits on that row, and
                    neither gets 40P01),
                    account-statements.service.spec.ts,
                    account-statement-write.spec.ts,
                    transaction-reconciliation.service.spec.ts (the upsert in
                    bulkReconcile's transaction after the status write, none
                    on a refusal; the account locked in keyShare mode),
                    accounts.service.spec.ts (the currency-change refusal),
                    locks.spec.ts (lockAccountRowKeyShare's SQL).
Status              enforced
```

## Budgets

Specification: `docs/specs/bucket-budget.md` (section 5), where these are
BUDGET-001 to BUDGET-003.

### INV-BUDGET-001 -- one function writes the bucket arithmetic

```text
Statement           Every bucket figure (allocated, carriedIn, planned, spent,
                    available, percentUsed, carryOut, and the totals above
                    them) is produced by computeBudgetBucketFigures. No other
                    code adds, subtracts or divides bucket figures. An unknown
                    allocation is null and so is everything derived from it,
                    never 0; totalAllocated is null when any allocation is
                    unknown, and knownAllocated carries the partial sum.
Source of truth     budget_buckets, the budget's lines as BudgetsService.
                    getSummary reports them, budget_period_buckets.carry_in
Enforcement         computeBudgetBucketFigures in
                    backend/src/budgets/budget-bucket-figures.util.ts is the
                    only place the section 4 arithmetic is written; every sum
                    goes through sumMoney and every derived amount through
                    roundMoney with the currency's decimals, except a
                    bucket's spent, which folds its lines' aggregates and is
                    read once (spentOf, INV-REPORT-005; issue #2925). Its two callers
                    build their input through the one builder beside it,
                    buildBudgetBucketFiguresInput: the live read
                    (BudgetBucketReportsService.getBucketStatus) from the
                    summary's line rows, and the period close
                    (BudgetPeriodService.closePeriod) from the line actuals it
                    freezes, each line's budgeted amount read through the
                    summary's own resolveBudgetLineBudgeted.
Concurrency scope   --
Retry semantics     --
Crash semantics     --
Failure response    --
Required tests      Present: budget-bucket-figures.util.spec.ts (truth tables
                    A, B and C, the section 8 examples, negative spent, the
                    ten-lines-of-0.1 case), budget-bucket-reports.service.spec.ts,
                    budget-period.service.spec.ts (the close's frozen rows).
Status              enforced
```

The assistant and MCP shape (BudgetReportsService.getLlmBudgetStatus) now
reads the same function through the bucket status service and passes its
figures through unchanged. The remaining caller named in the design (the
dashboard card) is a later task; it must call the function and may not
restate the arithmetic. There is no source scan over them yet.

### INV-BUDGET-002 -- a line's bucket is its own budget's

```text
Statement           A budget line's bucket_id names a bucket of the SAME
                    budget, and an income line has none. A bucket of another
                    budget, or another person's, is read as missing.
Source of truth     budget_categories.bucket_id, budget_buckets.budget_id
Enforcement         assertBucketAssignable, or assertBucketsAssignable for
                    the bulk line update (one bucket read for the batch)
                    (backend/src/budgets/budget-bucket-membership.util.ts)
                    runs inside the withScopedDb transaction of every write
                    that sets bucket_id, before the write; the bucket is read
                    by (id, budgetId) under row-level security, so a foreign
                    id is a 404 and an income line with a bucket is a 400.
Concurrency scope   the write's own transaction
Retry semantics     a refused write wrote nothing, so a retry starts clean
Crash semantics     --
Failure response    404 for a bucket not of this budget, 400 for an income line;
                    a restore severs the link instead of refusing the file
Required tests      Present: budget-buckets.service.spec.ts and the budgets
                    service specs (truth table D with typed mocks);
                    backend/test/integration/budget-buckets.integration.spec.ts
                    under enforced row-level security drives a bucket of the
                    same person's other budget and one of another person's
                    budget through addCategory, updateCategory and
                    bulkUpdateCategories, a bucket on an income line through
                    all three and through the wizard apply (as a bucketKey),
                    and re-reads each row to show a refusal wrote nothing
                    (a bulk batch's valid item included); null clears and an
                    own bucket sets.
Status              enforced
```

The backup restore is the one writer that cannot run `assertBucketAssignable`
(it writes rows, not requests). `resolveRestoreReferences`
(`backend/src/backup/restore-references.ts`) requires a line's `bucket_id` to
name a `budget_buckets` row of the same file, and then sets it NULL (counted in
`severed`, the line reads as unassigned) when that bucket belongs to a different
budget than the line or the line is an income line. `restore-references.spec.ts`
holds the three cases.

### INV-BUDGET-003 -- a closed period's buckets are frozen, and carry once

```text
Statement           When a budget period closes, one budget_period_buckets row
                    per bucket the budget has at that moment holds the figures
                    frozen at the close (bucket_name, target_type,
                    target_value, income_basis, allocated_amount,
                    actual_amount, carry_out), and the next period's carry_in
                    for that bucket equals that carry_out. Nothing rewrites
                    the frozen columns of a CLOSED period's rows; deleting a
                    bucket only nulls bucket_id on them.
Source of truth     budget_period_buckets, budget_periods.status
Enforcement         BudgetPeriodService.closePeriod writes both inside its one
                    withScopedDb transaction, under the FOR UPDATE lock on the
                    OPEN period row that already serialises a close (a second
                    close waits on it and then finds no OPEN period). The
                    figures come from computeBudgetBucketFigures over the
                    close's own line actuals (INV-BUDGET-001). The period's
                    rows are read under that lock, then each current bucket's
                    row is updated by id (carry_in kept) or inserted with
                    carry_in 0; a row with a NULL bucket_id (bucket deleted)
                    is left as it is, which is why the write is not an
                    ON CONFLICT on (budget_period_id, bucket_id), where NULLs
                    are distinct. Each nonzero carry_out is handed to
                    createPeriodForBudget, which inserts the next period's
                    carry_in rows only in the branch that won the
                    ON CONFLICT claim on budget_periods. Outside the close and
                    that creation, only the whole-account paths (backup
                    restore, account deletion) write the table, and they
                    replace or remove rows, never edit them.
                    BudgetBucketsService never writes budget_period_buckets,
                    and the FK's ON DELETE SET NULL touches bucket_id alone.
Concurrency scope   the period row (FOR UPDATE), the close's transaction
Retry semantics     a close that rolled back wrote nothing; the next run finds
                    the period still OPEN and closes it whole
Crash semantics     the frozen rows, the CLOSED status and the next period's
                    carry_in rows commit together or not at all
Failure response    a second close is NoOpenPeriodError (a skip for the cron)
Required tests      Present: budget-period.service.spec.ts (truth table C
                    through a mocked close with the section 8 figures; the
                    carry reaching the next period's creation; rows only for a
                    nonzero carry and only when the claim was won; a bucket
                    created mid-period inserted with carry_in 0; a NULL
                    bucket_id row untouched; no bucket read or write for a
                    budget without buckets), budget-period-lifecycle.spec.ts
                    (two consecutive closes over a mocked table);
                    backend/test/integration/budget-buckets.integration.spec.ts
                    on real PostgreSQL: two consecutive closes with the
                    section 8 figures asserting each frozen row as literals
                    and each next period's carry_in equal to the closed
                    carry_out, uncapped (600, then 1250) and capped at 500
                    (from a 250 carry-in); a rename and retarget after a close
                    leaving the CLOSED row byte-for-byte unchanged while the
                    next close freezes the new name and target; a bucket
                    deletion nulling bucket_id on its lines and snapshot rows,
                    which keep bucket_name and their figures, and the next
                    close leaving the orphaned row alone; the live
                    getBucketStatus showing the carried-in 250 and the
                    section 8 figures that the close then freezes.
Status              enforced
```

No two-connection test of two concurrent closes exists; the matrix lists that
kind as supporting only, and the serialising lock is the one the existing
period close already holds.

### INV-BUDGET-004 -- a row counts on one budget line

```text
Statement           A transaction, split line or investment posting with
                    category c counts on at most one line of a budget: c's own
                    line when the budget has one, otherwise the line of the
                    nearest ancestor of c whose include_subcategories is true,
                    otherwise none. The lines' actuals are therefore disjoint,
                    and every total over them counts a row once.
Source of truth     budget_categories.category_id, include_subcategories;
                    categories.parent_id
Enforcement         budgetCategoryOwners
                    (backend/src/budgets/budget-category-rollup.util.ts) maps
                    each covered descendant to its owner; the one actuals read,
                    queryCategorySpendingBuckets
                    (backend/src/budgets/budget-spending.util.ts), widens its
                    category filter to the owned descendants and re-keys every
                    row to its owner before folding. The owners are decided
                    over the budget's whole set of lines, read from the
                    database in the same statement as its currency, never over
                    the subset of lines a caller passes. A budget has one line
                    per category: the partial unique index
                    uq_budget_categories_budget_category (database/schema.sql),
                    refused first by addCategory under the budget row's lock
                    and by the generated budget's apply before any write
                    (issue #2710, M-10).
Concurrency scope   one read
Retry semantics     --
Crash semantics     --
Failure response    --
Required tests      budget-category-rollup.util.spec.ts (the truth table of
                    docs/specs/budget-subcategory-rollup.md section 2, depth,
                    a cycle) and budget-spending.util.spec.ts (re-keyed rows,
                    a caller's subset, an incomplete descendant, a Transfer
                    category's subtree off the per-account lines);
                    backend/test/integration/
                    budget-subcategory-rollup.integration.spec.ts on
                    PostgreSQL (a split, an investment charge posting and a
                    row on a subcategory reach the covering line, a child's
                    own line keeps its rows, the switch is read from the
                    budget's rows, a Transfer subcategory leaves the
                    per-account line); budget-float-line.integration.spec.ts
                    (a second line for one category is refused by the index).
Status              enforced
```

### INV-BUDGET-005 -- the float counts what no line counts

```text
Statement           A budget's float line counts every posting in the budget's
                    scope that no other line of the budget counts and that is
                    spending: an expense-category posting whose category is
                    outside the claimed set, an uncategorized outflow, an
                    investment charge posting in such a category, a transfer
                    leg holding such a category (as a line on it would count
                    it). Uncategorized transfers, income categories and
                    uncategorized inflows are never the float's; the inflows
                    left out are counted. With the float, every expense
                    posting in scope counts on exactly one line, and adding a
                    line moves its category's postings off the float without
                    changing the total.
Source of truth     budget_categories.is_float; the claimed set of
                    INV-BUDGET-004 (every lined category and its owned
                    descendants)
Enforcement         readFloatRows
                    (backend/src/budgets/budget-float-spending.util.ts) reads
                    the complement of the claimed set, taken from the
                    budget's whole set of lines inside
                    queryCategorySpendingBuckets, never from a caller's
                    subset; lineSpendingKey routes every resolver, so the
                    summary, close, health, trend, alerts, emails and the
                    assistant read one figure.
Concurrency scope   one read
Retry semantics     --
Crash semantics     --
Failure response    a missing rate leaves the float incomplete with the pair
                    named, as on any line
Required tests      budget-float-spending.util.spec.ts (the filters and keys)
                    and backend/test/integration/
                    budget-float-line.integration.spec.ts on PostgreSQL (the
                    truth table of docs/specs/budget-float-line.md section 3,
                    and the lines plus the float summing to the scope's one
                    total).
Status              enforced
```

### INV-BUDGET-006 -- one float line, shaped as a float

```text
Statement           A budget has at most one float line; a float line has no
                    category, no transfer account and is neither an income nor
                    a transfer line.
Source of truth     budget_categories.is_float
Enforcement         uq_budget_categories_float (a partial unique index on
                    budget_id WHERE is_float) and chk_budget_categories_float;
                    BudgetsService.addFloatLine refuses a second float under
                    the budget's row lock before it writes, and updateCategory
                    refuses the income flag on a float.
Concurrency scope   the budget row lock; the index under a race
Retry semantics     --
Crash semantics     the line and its open period's snapshot row commit in one
                    withScopedDb transaction
Failure response    400 with errors.budgets.floatAlreadyInBudget or
                    floatCannotBeIncome
Required tests      budgets.service.spec.ts (addFloatLine refusals, nothing
                    written) and budget-float-line.integration.spec.ts (the
                    index and the CHECK reject a direct insert).
Status              enforced
```

### INV-BUDGET-007 -- a line plans its month amount in that month

```text
Statement           A budget line's plan for a calendar month is its month
                    amount when one is stored, else its own amount; an
                    income-linked budget's expense line keeps its percentage.
                    On an annual or pay-period budget the plan is the month's
                    share of that amount (a twelfth; pay periods a year over
                    twelve), monthShareOfBudgetAmount, issue #2710 M-14.
                    Every surface that reads a line's plan for a month reads
                    it so (docs/specs/budget-monthly-plan.md).
Source of truth     budget_category_months (one row per line per month)
Enforcement         lineMonthAmount / linePlanForMonth / linePlanOverWindow
                    (backend/src/budgets/budget-month-plan.util.ts), called by
                    resolveBudgetLineBudgeted and openingLineBudgeted, which
                    take the period, for the Rolling Annual Forecast's budget
                    months too (annual-forecast.service.ts), which writes
                    nothing; budget-month-plan.guard.spec.ts fails a
                    budget read that loads the lines without their month
                    amounts. BudgetPlanService refuses a write to a budget
                    that is not Fixed and monthly or is income-linked, and to
                    a rolling line, before it writes; a write restates an
                    existing period's record of the line and its total.
Concurrency scope   the budget row (FOR NO KEY UPDATE), the OPEN period,
                    the lines, then the month's period rows (FOR UPDATE), the
                    order a close takes the period rows in; turning rollover
                    on locks the line row before it counts the month amounts
Retry semantics     a write is an upsert of the same values: idempotent
Crash semantics     the month rows and the restated period rows commit in one
                    withScopedDb transaction
Failure response    400 with errors.budgets.planNeedsFixedBudget,
                    planRollingLine or planDuplicateCell; 404 for a line of
                    another budget
Required tests      budget-month-plan.util.spec.ts, budget-plan.service.spec.ts
                    (refusals write nothing, period restatement),
                    budget-spending.util.spec.ts (resolveBudgetLineBudgeted),
                    budget-annual-report.service.spec.ts,
                    annual-forecast.service.spec.ts;
                    test/integration/budget-monthly-plan.integration.spec.ts
                    (the upsert, the restated period and total, the cascade,
                    every refusal writing nothing on real PostgreSQL, a save
                    and a close in either order on two connections, a save
                    and a rollover switch on one line, exactly one winning);
                    budget-create-undo.integration.spec.ts (a deleted
                    budget's undo restores the month amounts)
Status              enforced
```

### INV-BUDGET-008 -- one wizard draft creates one budget

```text
Statement           A request that creates a budget and names a wizard draft
                    creates it at most once: a double click, or a retry after
                    the answer was lost, makes no second budget. A request that
                    is refused, or fails, leaves the draft as it was.
Source of truth     budget_wizard_drafts (docs/specs/budget-wizard-draft.md)
Enforcement         consumeBudgetWizardDraft
                    (backend/src/budgets/budget-wizard-draft.util.ts), the first
                    statement of BudgetGeneratorService.apply's transaction:
                    it locks the draft, checks its revision and closes it. The
                    closed row stays until the person's next draft, so a delayed
                    first save does not bring it back. The wizard names the
                    draft the server holds. A request without one (the API) is
                    not covered.
Concurrency scope   the draft's row (FOR UPDATE), before any other lock; the
                    second request waits, then finds it closed
Retry semantics     refused with 409 BUDGET_DRAFT_GONE, nothing written
Crash semantics     the budget, its lines and the draft's closing commit in one
                    withScopedDb transaction
Failure response    409 BUDGET_DRAFT_GONE, or BUDGET_DRAFT_CHANGED when another
                    tab saved the draft since
Required tests      budget-generator.service.spec.ts (a refusal writes nothing);
                    budget-wizard-draft.integration.spec.ts (two requests at
                    once, a retry, a refused budget)
Status              enforced
```

## Shared expenses

The `SE-*` identifiers are retained from the approved
[shared-expense specification](specs/shared-expenses.md). The group journal and
each person's accepted ledger are separate sources of truth. The
[consumer audit](specs/shared-expenses-consumers.md) maps those sources to reports.

### SE-001 — Accepted allocations conserve the total

```text
Statement           Each accepted contribution and share allocation sums to its
                    entry's original and group amount; positions sum to zero.
Source of truth     shared_entries and shared_allocations, including rounding_seed
Enforcement         BigInt fixed units in shared-allocation.ts; deferred
                    shared_validate_entry_allocations constraint triggers;
                    shared-balances.ts derives signed positions from those rows.
Concurrency scope   group advisory transaction lock
Retry semantics     shared_commands UUID and payload hash return the committed result.
Crash semantics     entry, allocations and command receipt share withScopedDb.
Failure response    invalid allocations refused; incomplete FX uses a draft.
Required tests      shared-allocation.spec.ts, shared-balances.spec.ts and the
                    direct-SQL conservation case in shared-expenses.integration.spec.ts
Status              enforced
```

### SE-002 — Joining preserves participant history

```text
Statement           Accepting an invitation binds the existing participant ID;
                    it does not copy or rewrite that participant's allocations.
Source of truth     shared_memberships, shared_invitations, shared_participants
Enforcement         group lock, conditional token consumption, token hash and
                    expiry check, unique active user/participant membership
                    indexes; identity triggers forbid moving the binding.
Concurrency scope   group and invitation token
Retry semantics     the consuming user can revisit; another claim is refused.
Crash semantics     membership and consumption commit in one withScopedDb.
Failure response    unavailable invitation or existing membership, no new rows
Required tests      invitation race and unchanged allocations in
                    shared-expenses.integration.spec.ts
Status              enforced
```

### SE-003 — Membership is separate from private finance access

```text
Statement           A member sees shared entries and published files, not another
                    member's accounts, payees, postings or original documents.
Source of truth     membership policies and owner-scoped private tables
Enforcement         group-role RLS, private user_id = effective AND real user,
                    assertSharedPrincipal, explicit shared response projections
Concurrency scope   current membership; writers recheck under the group lock
Retry semantics     access is rechecked; an old token/ID is not a continuing grant.
Crash semantics     no cached membership replaces the database read.
Failure response    unavailable/read-only; delegated profiles do not read groups
Required tests      enforced-role journal/lifecycle suites, rls-enforcement,
                    shared-review.service.spec.ts delegate projection
Status              enforced
```

### SE-004 — One bank fact has one lasting effect

```text
Statement           Matching an import retains its original transaction ID and
                    debit; replacing a created payment removes that old debit.
Source of truth     transactions, shared_ledger_links, before_shape snapshots
Enforcement         unique transaction_id claim; group lock then sorted account
                    and transaction locks; source fingerprint and split-capacity
                    checks; shared-finance-write.ts restores before replacement.
Concurrency scope   group, own payment accounts and original bank rows
Retry semantics     command receipt and payload hash prevent a second booking.
Crash semantics     original shape, links, balance deltas and posting commit together.
Failure response    stale preview, unavailable source or reconciled row refusal
Required tests      shared-expenses-booking.integration.spec.ts covers concurrent
                    replay, imported IDs, category portions, unlink and replacement.
Status              enforced
```

### SE-005 — Consumption and repayment have different ledger meanings

```text
Statement           A shared receipt books the owner's share as consumption;
                    repayment changes cash and the claim without creating income.
Source of truth     accepted shared_postings and their ordinary ledger rows
Enforcement         shared-projection.ts and shared-finance-plan.ts separate
                    bank transfers, categorized cost and private/FX remainder;
                    existing report transfer filters exclude the transfer legs.
Concurrency scope   own group integration and locked accounts
Retry semantics     one posting per user/entry, with a durable command result
Crash semantics     atomic SQL balance deltas and rows share withScopedDb;
                    affected accounts invalidate derived state after commit.
Failure response    unknown rates and invalid mappings refuse the booking.
Required tests      projection/plan unit cases; booking integration checks spending,
                    income, budget actuals, cash and claim before/after repayment.
Status              enforced
```

### SE-006 — Peer edits await the ledger owner's review

```text
Statement           Editing the group journal leaves another member's accepted
                    ledger intact until that member accepts a new private preview.
Source of truth     personal fingerprint and accepted snapshot in shared_postings
Enforcement         owner-only private command and RLS; sharedReviewState compares
                    the current personal effect, not the metadata revision.
Concurrency scope   group revision and private posting
Retry semantics     a new accepted preview replaces the previous booking once.
Crash semantics     journal changes survive independently of an unaccepted review.
Failure response    pending review count; request failures and revoked groups are
                    disclosed separately, not turned into a zero pending count.
Required tests      shared-review-state/service tests, SharedReviewContent tests,
                    peer-edit and owner-isolation integration cases
Status              enforced
```

### SE-007 — Unknown inputs withhold settlement instructions

```text
Statement           Missing exchange rates do not become 1:1, zero or a full total;
                    a future draft is not a completed expense.
Source of truth     entry currency tuple, state and draft_reason
Enforcement         shared-entry-plan.ts resolves dated FX or retains a draft;
                    shared-balances.ts returns completeness and named missing
                    entries and withholds suggestions; repayment validates it.
Concurrency scope   a repeatable-read journal snapshot; group lock on repayment
Retry semantics     an explicit draft repair resolves the rate again.
Crash semantics     partial rate/allocation writes roll back with the entry.
Failure response    null total plus known subtotal and entry-level repair action
Required tests      entry-plan/balances/summary unit cases, missing-rate/future
                    integration case and SharedBalances UI cases
Status              enforced
```

### SE-008 — Rejection precedes financial writes

```text
Statement           A refused entry, booking or combined command does not leave
                    an entry, allocation, posting or account delta behind.
Source of truth     rows reloaded from PostgreSQL after the command
Enforcement         withScopedDb transaction, group and sorted account/source
                    locks, revision and preview fingerprint checked before write;
                    PSE01 triggers protect generic ledger entry points.
Concurrency scope   group, touched accounts, source transactions
Retry semantics     same command replays its result; changed payload is refused.
Crash semantics     rollback covers the combined journal and private posting;
                    post-commit notification/cache work does not undo the fact.
Failure response    stale/read-only/invalid preview; PSE01 repair text is shared
                    by HTTP, bulk, AI and MCP error adapters.
Required tests      stale second source/group, concurrent replay and rollback
                    integration cases; shared-ledger-refusal.spec.ts
Status              enforced
```

### SE-009 — Financial changes retain an explanation

```text
Statement           App edits and reversals record the before/after financial
                    inputs and retain the entry identity and prior activity.
Source of truth     journal revisions, frozen allocations/rates and shared_activity
Enforcement         shared-entry-write.ts and sharedActivity run in the same
                    transaction; reversal updates state instead of deleting;
                    activity has no application update route or UPDATE policy.
Concurrency scope   group advisory lock and revision comparison
Retry semantics     command replay adds no second activity item.
Crash semantics     edit and activity commit together.
Failure response    stale edit refused; refunded sources require refund reversal.
Required tests      metadata-only edit, frozen refund rate, over-refund refusal,
                    reversal and edit-after-booking cases in the shared suites
Status              enforced for application changes; owner DELETE policy permits
                    restore/erasure, so this is not a tamper-proof audit log.
```

### SE-010 — Restore creates an independent snapshot

```text
Statement           Restoring one's backup neither rewrites the live group nor
                    restores invitations, peer grants or another user's ledger.
Source of truth     shared-backup.ts detached snapshot and restore ID map
Enforcement         references resolve within the file; the restoring user
                    receives the sole owner membership; invitation and ownership
                    requests are cleared. UUID preservation can replace a
                    matching detached copy belonging solely to the restoring
                    user, while collisions with live groups abort the restore.
Concurrency scope   restoring user's existing backup transaction
Retry semantics     existing restore replacement semantics, not rejoining live groups
Crash semantics     database restore rollback; attachment bytes obey the existing
                    staging-before-commit and deletion-after-commit lifecycle.
Failure response    invalid participant/group snapshot refused before insertion
Required tests      shared-backup.spec.ts and detached restore alongside an
                    unchanged live group in the lifecycle integration suite
Status              enforced
```

### SE-011 — Shared documents require explicit publication

```text
Statement           Group file access covers uploaded/shared copies; private
                    originals remain private unless explicitly copied too.
Source of truth     attachment parent, uploader, blob metadata and scan pairing
Enforcement         independent bytes and metadata on publication; current group
                    RLS/access checks; num_nonnulls parent constraint; deferred
                    check_attachment_pair_parent; same-group move trigger.
Concurrency scope   group lock serializes upload limits and document moves.
Retry semantics     unique upload_request_id and payload receipt avoid duplicates.
Crash semantics     bytes before metadata commit; deletion after commit;
                    original/private copy lifecycles remain independent.
Failure response    unavailable/read-only, invalid parent or document limit
Required tests      real-byte lifecycle cases: outsider/revoked/delegate denial,
                    original opt-in, copied-byte isolation, pair move and retry
Status              enforced
```

### SE-012 — Editing preserves accepted pennies until redistribution

```text
Statement           Opening/cancelling an editor or changing only metadata does
                    not redistribute a previously accepted split.
Source of truth     persisted allocation amounts, instructions and rounding seed
Enforcement         shared-unchanged-allocation.ts keeps accepted allocations;
                    shared-split-draft.ts isolates edits; explicit save applies
                    changed amount/mode/participants through the same resolver.
Concurrency scope   group revision protects save against another editor.
Retry semantics     stable seed and committed command retain the accepted outcome.
Crash semantics     cancelled/unsaved drafts have no journal write.
Failure response    remainder/over-allocation shown; invalid save refused
Required tests      split-draft, split editor and entry-plan fixtures; lifecycle
                    defaults test compares exact rows by participant and kind.
Status              enforced
```

### SE-013 — A link changes neither record

```text
Statement           Linking or unlinking a transaction and a shared entry changes
                    no transaction, balance, entry, group revision, activity,
                    notification or group export.
Source of truth     shared_transaction_links
Enforcement         linkSharedTransaction and unlinkSharedTransaction
                    (backend/src/shared-expenses/shared-transaction-links.ts)
                    write that one table and take no group lock; its foreign
                    keys cascade into the link and nothing cascades out of it.
Concurrency scope   the transaction row, FOR KEY SHARE, so a delete in progress
                    reads as not found.
Retry semantics     the same pair returns the existing link; unlinking a removed
                    link succeeds. An unlink that waited for a replacing import
                    or bank sync deletes again in a second statement, which sees
                    the link the replace wrote back under the same id.
                    Creating with a link (sharedEntryId on a transaction,
                    linkTransactionId on an entry) repeats as its creation does:
                    an externalId's existing row is linked to nothing, and the
                    entry's operation receipt covers the link.
Crash semantics     one transaction; a refusal is decided before the insert. A
                    creation links inside its own transaction, so a refused link
                    leaves no record and an unmoved balance.
Failure response    a translated refusal naming the rule and the next step
Required tests      shared-transaction-links.integration.spec.ts compares the
                    ledger, group, activity, notification and export rows before
                    and after, and reads no link after each refused pair;
                    shared-transaction-link-writes.integration.spec.ts creates
                    each side with a link, refused and repeated
Status              enforced
```

### SE-014 — One shared entry per transaction, its owner's

```text
Statement           A transaction is linked to at most one shared entry, and the
                    link belongs to the transaction's owner.
Source of truth     shared_transaction_links
Enforcement         uq_shared_transaction_links_transaction, with INSERT ... SELECT
                    from transactions filtered by id and user_id, ON CONFLICT DO
                    NOTHING. linkRefusal decides eligibility; the pickers select
                    with its SQL twins. A file import or bank sync that replaces
                    a linked row reads the link under the delete's row lock
                    (holdSharedLinkOf) and writes it on the new row after the
                    delete (carryHeldSharedLink), unless the person has left the
                    group. A move into a joint account is refused while a link
                    exists (assertNothingLeftBehind): the new row is the account
                    owner's.
Concurrency scope   the unique index: the loser waits for the winner's commit,
                    writes nothing and is told which entry holds the row.
Retry semantics     idempotent for one pair
Crash semantics     the insert commits or rolls back with its caller.
Failure response    409 naming the entry, or saying it can no longer be opened
Required tests      two-connection race in
                    shared-transaction-links.integration.spec.ts; every
                    transaction and entry kind against both pickers; the carried
                    link, committed and rolled back, in
                    import-duplicates.integration.spec.ts and
                    bank-sync.integration.spec.ts; the refused move in
                    delegated-write-recheck.integration.spec.ts
Status              enforced
```

### SE-015 — A link is private to the person who made it

```text
Statement           Another member, a delegate, a removed member's group and a
                    joint-account reader never learn that a link exists.
Source of truth     shared_transaction_links.user_id
Enforcement         a policy on the effective AND the real user, whose insert
                    check also needs shared_group_role; the reader filter in
                    every query, because RLS_MODE can be off;
                    assertSharedPrincipal on the routes and
                    isActingForAnotherUser on the register rows. A personal
                    access token cannot write a link: those routes admit none,
                    and assertLinkNotByToken refuses sharedEntryId on both
                    create routes. No link field
                    enters publicSharedEntry, from which activity, export and
                    notifications are built.
Concurrency scope   none; access is read per request
Retry semantics     not applicable
Crash semantics     not applicable
Failure response    the field is absent; the routes answer read-only or not found.
                    A person who left the group sees title null and can unlink.
Required tests      shared-transaction-links.integration.spec.ts, run with
                    row-level security enforced and off; rls-enforcement
Status              enforced
```

## Candidates not yet admitted

These were raised while assembling the catalog and are **not** entries, because
each needs a direct reading of the source before it can be stated as an
invariant. They are listed so the work is not lost and so nobody re-derives them
from scratch; an unverified entry above the line would undermine every verified
one.

| Candidate | What to check |
| --- | --- |
| Delegation's cross-user lookups run in the caller's tenant scope | `delegation.service.ts` uses plain `withScopedDb` throughout, including `mayManageCredentials`. Inert at `RLS_MODE=off`; under `enforce` a cross-user count would see only the caller's rows. Confirm what each lookup needs before writing the rule. |
| An export must read every table from one snapshot | Whether `backup.service.ts`'s export methods share a transaction, and whether `REPEATABLE READ` is required for a self-consistent artifact. |
| Restore must handle self-referential FKs by insertion order | `accounts.linked_loan_account_id` and whether the strip/repair lists are hand-maintained and therefore drift-prone. |
| `record()` must not run inside an ambient transaction | Whether a failed action-history insert can abort a caller's write, and at what log level a lost undo entry surfaces. |
| Bootstrap must be serialized across replicas | `db-init` and `db-migrate` have no advisory lock; each pod decides from its own read of `schema_migrations`. The absence is confirmed; the required behaviour is not yet specified. |

## Using this catalog

**In a pull request.** Name the invariant IDs the change touches. If it moves one
from `unenforced` to `enforced`, update the entry in the same commit and delete
the citation of the violation -- an entry describing a violation that no longer
exists is worse than no entry, because it will be read and believed.

**In a review.** An entry marked `enforced` names its mechanism; check the change
does not remove it. INV-AUTH-001 is the live example -- correct today, and correct
by a lock whose purpose is not obvious from the call site.

**When adding an invariant.** It belongs here if it is cross-layer. A rule that
one service can enforce alone belongs in that service, or in a type, or in a lint
rule -- per `AGENTS.md`, prefer the highest enforcement the mistake allows,
and use prose only for the part that genuinely needs judgement. This document is
prose, which makes it the weakest of the available options and the one most in
need of the machine-checkable rules the entries above call for.

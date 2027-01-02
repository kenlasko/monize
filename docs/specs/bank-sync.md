# Spec: bank sync (Open Banking / PSD2 via Enable Banking)

Status: **approved to build.** Scope from discussion kenlasko/monize#1326
("Open Banking / PSD2 Integration via Enable Banking", label
`approved-to-build`, maintainer reply 2026-09-08: "I'm in favour of adding
it. People can choose to use it or not."). The product decisions below
(per-user credentials, booked rows only) were confirmed with the feature's
requester. The plan and the task list are
[`docs/future-plans/bank-sync.md`](../future-plans/bank-sync.md) and
[`docs/future-plans/bank-sync-tasks.md`](../future-plans/bank-sync-tasks.md).

Owner: bank-sync. Related: INV-BANKSYNC-001, INV-BANKSYNC-002,
INV-BANKSYNC-003, INV-BANKSYNC-005 (this spec), INV-BALANCE-001, INV-CACHE-001,
`docs/external-side-effects.md` section 6, `docs/cron-jobs.md`,
`docs/future-plans/csv-source-profiles.md` (P2 and P4, the duplicate key and
the cut-off date this spec implements for its own source),
`docs/future-plans/transaction-rules.md` section 6.3 (rules run on the
`import` trigger).

---

## 1. What this adds

A user connects Monize to a bank through a regulated aggregator (an AISP).
The first provider is Enable Banking. After the user authorizes access at
their bank, Monize reads the list of bank accounts, the user maps each bank
account to one Monize account, and Monize imports the **booked** transactions
of that bank account into the Monize account: on request ("Sync now") and once
a day.

The feature is a generic *bank sync provider* concept. Enable Banking is the
first implementation of `BankSyncProvider`; nothing outside
`backend/src/bank-sync/providers/enable-banking/` knows its wire format.

Out of scope for the first release (tasks in the task list): pending rows,
transfers between two synced accounts, splits, the ledger in the backup, MCP and AI tools, payment
initiation. Notifications (consent reminders and sync outcomes) are specified
in [`bank-sync-notifications.md`](./bank-sync-notifications.md).

## 2. Terms

| Term | Meaning |
|---|---|
| Provider | An aggregator Monize talks to (`enable_banking`). |
| Credentials | The provider application a user registered: an application id and an RSA private key (PEM). One row per user and provider. |
| Institution | A bank the provider can connect to (Enable Banking: an ASPSP, identified by name and country). |
| Connection | One authorization of one user at one institution. It carries the provider session and its consent expiry. |
| Bank account | One account the connection can read. It is mapped to at most one Monize account. |
| Ledger row | One row of `bank_sync_imported_transactions`: "this provider transaction was imported into this Monize account". |
| Cut-off date | `sync_from_date`: rows booked before it are never imported. |

## 3. Invariants

```text
INV-BANKSYNC-001  A bank transaction is imported into a Monize account at most once.
INV-BANKSYNC-002  A provider private key never leaves the server.
INV-BANKSYNC-003  A synced row is written in the Monize account's currency or not at all.
INV-BANKSYNC-004  No sync of several accounts imports a bank account that is blocked.
INV-BANKSYNC-005  A bank row left undecided is imported only by a decision that names it.
```

Full entries are in `docs/system-invariants.md`. The mechanisms:

- **001**: the unique index `(account_id, external_key)` on
  `bank_sync_imported_transactions`, over a key that is a function of the
  bank row alone (section 6). Under the link and account row locks the writer
  skips a row the ledger already holds (`findHeldRows`, which also reads the
  keys written before A26-H09's fix); every other row's ledger row is inserted
  with `INSERT ... ON CONFLICT DO NOTHING RETURNING id` **before** the
  transaction row, in the same `withScopedDb` transaction; a row that returns
  nothing is a duplicate and nothing else is written for it. Two concurrent syncs of the
  same account therefore converge (the second insert waits on the first one's
  index entry and returns nothing once it commits). The ledger is keyed on the
  **Monize** account, not the connection, so disconnecting and reconnecting a
  bank does not re-import the history.
- **002**: the key is encrypted with `EncryptionService` (AES-256-GCM) into
  `bank_sync_credentials.private_key_enc`. No response type has a field for it;
  the view carries `privateKeySet: boolean`. The column is not named
  `api_key_enc`, so the backup key transport does not pick it up, and the table
  is excluded from the backup.
- **003**: the currency of a synced row is the Monize account's currency
  (`assertTransactionCurrencyMatchesAccount`). A provider row whose currency
  differs from the account's is refused and counted (`currency_mismatch`), never
  converted and never written in the account's currency with the foreign
  amount.
- **004**: section 7a, "When the preview is shown".
- **005**: section 7b, "Rows waiting for a decision".

## 4. Data model

One migration creates the first four user-owned tables, later ones
`bank_sync_waiting_rows` and `bank_sync_last_downloads`. Each has `user_id` and the direct RLS policy, enabled
in the file that creates it.

| Table | Key columns | Notes |
|---|---|---|
| `bank_sync_credentials` | `id`, `user_id`, `provider`, `application_id`, `private_key_enc` | `UNIQUE (user_id, provider)`. |
| `bank_sync_connections` | `id`, `user_id`, `provider`, `institution_name`, `institution_country`, `psu_type`, `status`, `auth_state_hash`, `auth_started_at`, `external_session_id`, `valid_until`, `auto_sync`, `notify_success`, `tag_operation_type`, `last_error` | `status IN ('pending','active','expired','revoked','failed')`. Partial unique index on `auth_state_hash`. |
| `bank_sync_accounts` | `id`, `user_id`, `connection_id`, `external_account_id`, `identification_hash`, `display_name`, `identifier_masked`, `account_identifier`, `cash_account_type`, `currency_code`, `account_id`, `sync_from_date`, `last_synced_at`, `last_success_at`, `last_sync_status`, `last_sync_error`, `last_imported_count`, `last_skipped_count`, `last_refused_count`, `bank_balance`, `bank_balance_currency`, `bank_balance_date` | `UNIQUE (connection_id, external_account_id)`; partial unique index on `account_id`; `CHECK (account_id IS NULL OR sync_from_date IS NOT NULL)`; `account_id` is `ON DELETE SET NULL`. |
| `bank_sync_imported_transactions` | `id`, `user_id`, `account_id`, `external_key`, `transaction_id`, `booking_date`, `excluded_at`, `outcome`, `created_at` | `UNIQUE (account_id, external_key)`; `account_id` is `ON DELETE CASCADE`; `transaction_id` is `ON DELETE SET NULL`. `outcome IN ('imported','merged','kept','replaced')` says how the row came to be in Monize (section 7c); NULL on an exception and on a row from before it was recorded. |
| `bank_sync_waiting_rows` | `id`, `user_id`, `bank_account_id`, `external_key`, `booking_date`, `amount`, `currency_code`, `payee_text`, `description`, `reference_number`, `unlisted_at`, `created_at` | `UNIQUE (bank_account_id, external_key)`; `bank_account_id` is `ON DELETE CASCADE`. The rows the person has not decided about (section 7b), with what the bank said about them (NULL on a row stored before the content was kept); those with `unlisted_at` NULL are counted in `bank_sync_accounts.waiting_row_count`. |
| `bank_sync_last_downloads` | `id`, `user_id`, `bank_account_id`, `fetched_at`, `date_from`, `date_to`, `pending_count`, `rows_enc` | `UNIQUE (bank_account_id)`; `bank_account_id` is `ON DELETE CASCADE`. The transactions of the account's last download, encrypted (section 7c). |

A deleted Monize transaction keeps its ledger row (with `transaction_id`
NULL). A deleted row therefore stays deleted: the next sync does not bring it
back. This is the intended behaviour, and the UI says so.

`bank_balance` is `NUMERIC(24,8)`, the money columns' storage shape; bank sync links
fiat accounts only, so every figure is written at four places
(`BANK_SYNC_MONEY_DECIMALS`, `backend/src/bank-sync/bank-sync.constants.ts`). It is what the bank
reported, shown beside the Monize balance for reconciliation. It never writes
`current_balance`. A review confirmed from a stored download does not replace a
newer one: the time the bank gives each balance decides, and where that is the same
or unknown, whether the account was synced since the download.

**Backup.** All of these tables are in `INTENTIONALLY_EXCLUDED_TABLES`:
credentials and connections are secrets and sessions under this instance's
key; bank accounts are re-created by a new connection, and their waiting rows
go with them: the new connection's first preview asks about every row. The list
of the last download belongs to the bank account and the next download replaces
it. The
ledger is excluded
in the first release (task BS11 exports it). The consequence, and its guard: after a
restore into a fresh instance the ledger is empty, so the link form defaults
the cut-off date to the day after the newest transaction in the Monize
account (section 7), and the form says that a date earlier than the newest
transaction in the account may import rows that are already there.

## 5. Authorization flow

```text
user            Monize API                     provider            bank
 |  connect(bank) |                               |                  |
 |--------------->| row: pending, state hash      |                  |
 |                |------ start authorization --->|                  |
 |<--- redirect --|<------------ url -------------|                  |
 |------------------------------------------------------ SCA -------->|
 |<------------------- redirect_url ?code&state -----------------------|
 | callback(code, state)                          |                  |
 |--------------->| CAS pending -> (claimed)      |                  |
 |                |------ create session -------->|                  |
 |                |<----- session, accounts ------|                  |
 |                | row: active, accounts upserted|                  |
```

- **State.** 32 random bytes, base64url. Only its SHA-256 hex is stored. The
  callback finds the connection by `(user_id, auth_state_hash)` with
  `status = 'pending'` and `auth_started_at` no older than
  the constant `AUTH_STATE_TTL_MS` (30 minutes). A state from another user, an old
  state or a used state is refused with the same 400. The row's
  `auth_state_hash` is cleared in the same transaction that claims it, so a
  replayed callback finds nothing (the clear is the claim).
- **Redirect URL.** `${PUBLIC_APP_URL}/settings/bank-sync/callback`. The user
  registers this exact URL in the provider's control panel; the status
  endpoint returns it so the settings page can show it.
- **Consent validity.** The server reads the institution's
  `maximum_consent_validity` from the provider and asks for
  `min(maximum, 180 days)`. The client never supplies a validity.
- **No linked accounts.** A session that returns no accounts is revoked and
  the callback fails with `no_accounts_linked`: a Production application in
  restricted mode returns an empty list for an account that is not linked to
  it in the control panel ("Activate by linking accounts").
- **Error at the bank.** The callback with `error` (and no `code`) records the
  provider's description (bounded to 500 characters) in `last_error` and
  clears the state. A first-time connection (`pending`) becomes `failed`; a
  connection that was already `active` or `expired` keeps its status, so a
  failed renewal never disables a working session.
- **Re-authorization.** `POST /bank-sync/connections/:id/reauthorize` starts a
  new flow on the same row: it writes a new state hash and `auth_started_at`
  and leaves `status` unchanged, so the current session keeps syncing until
  the new one replaces it; the callback claims by the state hash alone. A
  provider failure while starting it also leaves `status` unchanged. After a
  successful re-authorization the previous provider session is revoked (best
  effort, outside any transaction). The new session's accounts are matched
  to the existing `bank_sync_accounts` rows by `identification_hash` (stable
  across sessions), so every mapping and cut-off survives; unmatched accounts
  are added unmapped.
- **Network access.** The redirect is a browser redirect: the bank sends the
  user's browser to the redirect URL, and the frontend posts `code` and
  `state` to the backend. No Enable Banking server connects to Monize, so the
  instance needs no inbound rule, no public address and no allowlist of
  provider IP addresses; the redirect URL only has to open in the browser the
  user authorizes with. The backend needs outbound HTTPS to
  `api.enablebanking.com` (port 443). Neither `docker-compose*.yml` nor the
  Helm chart restricts egress, so the default deployment needs no change; an
  operator who adds an egress policy allows that host. The provider can
  still refuse the address the backend calls from: it answers
  `UNAUTHORIZED_IP` ("Used IP address is not authorized to access the
  resource"), which Monize reports as `ip_not_allowed`. The published
  documentation does not describe an application-level IP restriction, so
  the repair is to ask Enable Banking support.
- **Disconnect.** Deletes the connection (and its bank accounts, by cascade)
  after asking the provider to delete the session. A provider failure on that
  call is logged and does not block the local delete: the consent expires at
  the bank by itself.

## 5a. Matching and creating Monize accounts

The provider returns each bank account's full identifier (IBAN, else the
BBAN or another scheme), its currency and its cash account type (`CACC`,
`CARD`, `SVGS`, ...). Monize stores the identifier in
`bank_sync_accounts.account_identifier`, normalized (spaces and dashes
removed, upper case), and the type in `cash_account_type`. The identifier has
the same sensitivity as `accounts.account_number`, which Monize already
stores; `identifier_masked` stays the value shown in lists.

**Automatic link.** After a callback or a re-authorization, every unlinked
bank account with an identifier is compared with the user's own Monize
accounts that are open, not investment brokerage, not linked to another bank
account and in the same currency (or the bank account's currency is
unknown). An account number matches when, normalized the same way, it equals
the identifier, or equals the identifier without its two-letter country
prefix (a Polish NRB is the IBAN without `PL`). Exactly one match links the
pair through the ordinary link path, with the default cut-off (section 7);
two or more matches link nothing and are returned as suggestions. The
callback answer lists what was linked, so the page can say so.

**Match on request.** `POST /bank-sync/connections/:id/match` runs the same
matching for a connection made before identifiers were stored: for each
unlinked bank account without an identifier, it reads the account details
from the provider first (`GET /accounts/{uid}/details`, outside any
transaction), stores the identifier, then matches. Both the callback and this
route answer `{ connection, linked: [{ bankAccountId, accountId }],
suggestions: [{ bankAccountId, accountIds }] }`; two bank accounts that would
take the same Monize account both become suggestions. The account view
returns `accountIdentifier` to its owner (the accounts API already returns
`account_number`), so the new-account form can prefill it.

**Create from the bank account.** The account picker offers "Create a new
account". It opens Monize's own account form, prefilled from the bank
account: the name (the bank's account label, else the masked identifier), the
currency, the account number (the identifier) and the type (`CARD` a credit
card, `SVGS` a savings account, `LOAN` a loan, otherwise a chequing account).
The opening balance is left for the user to enter. When the form saves, the
new account is linked with the default cut-off for an empty account. Nothing
is created until the user saves the form.

## 6. Mapping a provider row

The provider adapter turns a wire row into `BankTransaction` (provider
neutral). `planBankImport` (pure) turns a list of those into planned rows and
refusals. Truth table (the first matching line wins):

| Input | Result |
|---|---|
| `status` is not booked | not planned, counted as `pending` (not an error) |
| no valid date (`booking_date`, then `value_date`, then `transaction_date`, each `YYYY-MM-DD`) | refused `missing_date` |
| date before `sync_from_date` | not planned, counted as `before_cutoff` |
| date after today (server date) + 1 day | refused `future_date` |
| amount not matching `^\d{1,16}(\.\d{1,8})?$` after trimming | refused `invalid_amount` |
| direction neither credit nor debit | refused `unknown_direction` |
| currency differs from the Monize account's | refused `currency_mismatch` |
| otherwise | planned |

For a planned row:

- **Amount.** `roundMoney(Number(abs))` (four decimals, the column's
  precision), negated for a debit. Example: debit `"12.34565"` gives
  `-12.3457`; credit `"1000"` gives `1000`; a zero debit gives `0`, not `-0`.
- **Date.** The first valid of `booking_date`, `value_date`,
  `transaction_date`.
- **Payee text.** Debit: the creditor's name; credit: the debtor's name;
  otherwise the first remittance line. Trimmed, bounded to 100 characters
  (the create DTO's bound). Empty gives no payee.
- **Description.** The remittance lines joined with a space, trimmed, bounded
  to `TRANSACTION_NOTE_MAX_LENGTH`.
- **Reference number.** The bank's own reference (`reference_number`),
  bounded to 100 characters, or null. It is display data only; the duplicate
  key is not stored there (csv-source-profiles C2).
- **Status.** `CLEARED`: the bank has booked it.
- **External key** (INV-BANKSYNC-001), the first that applies:
  1. `ref:<entry reference>|<date>|<signed amount at four decimals>`, then
     `:` + the occurrence number of that value among the rows of this fetch.
     Example: `ref:dup-9|2026-10-19|-5.0000:0`. Enable Banking documents
     `entry_reference` as unique and immutable for accounts with the same
     identification hashes, and not globally unique; its FAQ adds that some
     banks repeat values. The date and the amount make a reference the bank
     repeated on another transaction a different key, and the key is a
     function of the row, never of the other rows of the fetch: a row keeps its
     key when a later fetch holds it beside a second row of its reference, and
     a reuse after the first row has left the window is a new key (A26-H09);
  2. `hash:` + SHA-256 hex over `date|amount|currency|direction|payee|description`,
     then `:` + the occurrence number of that hash among the rows of this
     fetch.
  Occurrences are counted from 0 in the order the provider returned the rows.
  A key longer than 255 characters is replaced by its prefix and the SHA-256
  hex of the whole value. The occurrence is stable because every fetch
  requests whole days (section 7), so two identical coffees on one day are
  always `:0` and `:1`.

  **Keys written before A26-H09's fix.** The planner keyed a reference row
  `ref:<reference>`, or `ref:<reference>#<SHA-256 hex of its content>` when the
  fetch also held a row of that reference with other content. Ledger rows still
  carry those keys, so a planned row is already held (`findHeldRows`) when the
  ledger has its own key, its old discriminated key (the same content), or its
  old bare key booked on the row's date. The bare key recorded no amount, so
  every row of that reference and date reads as held by it: a second same-day
  transaction under a reused reference whose first row was imported before the
  fix is not imported. The preview shows an exception held by an old key under
  the key the ledger stores, so it is taken back by that key.

  The provider's `transaction_id` is never part of the key: Enable Banking
  documents it as a handle for fetching details that may change when the list
  is fetched again. A booked row that repeats both the entry reference and
  the content of an earlier booked row of the same fetch (a pagination
  overlap) is planned once. The content is the three dates, the amount, the
  currency, the direction, the counterparty, the remittance lines and the
  bank reference.

## 7. Syncing one bank account

Window: `date_from = max(sync_from_date, last_success_at::date - 7 days)`
(`sync_from_date` alone before the first success), `date_to = today`. The
overlap re-reads a week so a row the bank booked late is not missed; the
ledger makes the re-read free. `last_success_at` moves with every write whose
window reached today, whether or not rows still wait for a decision, so the
window stays about a week long for an account that syncs every day. It is when
the bank was read: a review confirmed from a stored SimpleFIN download sets it to
the time of that download, and never back. A preview,
and the sync that confirms it, can read further back (section 7b, "The window of
a review"); `bankReadFor` (`backend/src/bank-sync/bank-sync-window.ts`) decides
both. `date_from` is sent as at most today in UTC:
the provider reads dates in UTC and refuses a later `date_from` with
`DATE_FROM_IN_FUTURE`.

Default cut-off when a bank account is linked (`readLinkDefaults`, also
served to the link dialog by `GET /bank-sync/accounts/:id/link-defaults` as
`{ newestTransactionDate, defaultSyncFromDate }`, so the dialog and the link
use one definition): the day after the newest
non-VOID transaction in the Monize account, or today minus 89 days for an
empty account (one day inside the 90 days many banks serve after the first
hour of a consent; Enable Banking FAQ). The user may choose another date.

Steps:

1. **Read** the link, the connection and the credentials (one
   `withScopedDb`). Refuse when the bank account is not linked, the connection
   is not `active`, or `valid_until` has passed (the connection is then marked
   `expired` in the same transaction and the refusal says to renew it).
2. **Lease.** `JobClaimService.claimLease(JobClaimType.BankSyncAccount, userId,
   bankAccountId, 30 min)`; 30 minutes covers the worst fetch, 100 pages at a
   15 second timeout each, plus the balances. A refused lease is a 409 ("a sync of this account
   is already running"). The lease saves the provider quota; the ledger is
   what makes a race correct.
3. **Fetch** outside any transaction: every page of booked transactions in the
   window (bounded to 100 pages), then the balances (a balance failure is
   logged and leaves the stored balance unchanged). A user-present sync passes
   the PSU IP address and user agent, so the bank does not count it against the
   unattended-access limit (Enable Banking FAQ: many banks allow four
   background fetches a day, and it recommends continuing after six hours;
   online or background is decided by the presence of the PSU headers, and a
   bank that lists required PSU headers must receive all of them or none).
4. **Plan** with `planBankImport` (section 6).
5. **Write**, one `withScopedDb` transaction:
   - lock the `bank_sync_accounts` row `FOR UPDATE` and re-check it is still
     linked to the same Monize account with the same cut-off date (a re-link or
     a new cut-off during the fetch refuses the whole write with 409: nothing
     is written and `last_success_at` does not move);
   - lock the Monize account for a balance write, re-read it, refuse when it is
     closed, is an investment brokerage account, or its currency changed since
     the rows were planned;
   - load the `import` rules once;
   - per planned row: insert the ledger row (`ON CONFLICT DO NOTHING
     RETURNING id`); nothing returned means `skipped`; otherwise resolve the
     payee by name, then by alias, else insert it with
     `ON CONFLICT (user_id, name) DO UPDATE ... RETURNING` (two syncs meeting
     the same new counterparty converge), create the transaction, point the
     ledger row at it;
   - apply the `import` rules to the created ids, with the raw payee text;
   - give a row whose payee the rules changed, and whose category no rule
     decided, the new payee's default category when it has one
     (`payeeGivingDefaultCategory` in
     `backend/src/bank-sync/bank-sync-rule-payee-category.ts`): a rule that
     cleans the bank's text into an existing payee categorises the row as
     that payee would have. A rule decided the category when a matched
     rule's `set_category` applied, or was skipped as `no_change` or
     `already_set` (read from the trace, since a `set_category` that
     confirms the row's category leaves no net change); that category
     always wins. A row a structural action split or made a transfer gets
     none. The category comes from the payee's default, not from a rule, so
     no rule application records it: the row's rule history and explain view
     show the payee change alone;
   - recompute the balance from the ledger with
     `AccountsService.recalculateCurrentBalance`, which joins this
     transaction under the lock already held (INV-BALANCE-001; the writer never
     writes `current_balance` itself);
   - store the rows left undecided and forget those decided (section 7b), then
     write the sync outcome on the `bank_sync_accounts` row.
6. **After the commit**: `triggerDebouncedRecalc` for the account when
   anything was created (INV-CACHE-001), release the lease.
7. **On failure** at any step after 2: write `last_sync_status = 'failed'` and
   a bounded, sanitized message in its own transaction, release the lease,
   return the mapped error. The provider's `error` code decides, before the
   HTTP status: `EXPIRED_SESSION`, `REVOKED_SESSION`, `CLOSED_SESSION` and
   `SESSION_DOES_NOT_EXIST` mark the connection `expired`; `UNAUTHORIZED_IP`
   is `ip_not_allowed`; `NO_ACCOUNTS_ADDED` is `no_accounts_linked`;
   `WRONG_TRANSACTIONS_PERIOD` is `period_unavailable` (set a later cut-off);
   `ASPSP_RATE_LIMIT_EXCEEDED` and 429 are `rate_limited`; `ASPSP_ERROR`,
   `ASPSP_TIMEOUT`, 408 and 5xx are `unavailable`. Every other 401 or 403,
   including "Application does not exist", which carries no error code, is a
   credentials refusal and leaves the connection alone.

The result: `{ imported, skipped, refused: { reason: count }, pending,
beforeCutoff, bankBalance }`, and what section 4 of
[`import-duplicate-review.md`](./import-duplicate-review.md) adds. `imported > 0` is what makes the client
invalidate its balance caches. A sync whose outcome the client could not
learn (a timeout, a network error, a 5xx) invalidates them too and says the
result is not known yet: the server may have committed.

## 7a. Preview before import

`POST /bank-sync/accounts/:id/preview` runs steps 1 to 4 of section 7 and the
read-only half of step 5, through the same functions, and writes nothing to
the register or the ledger. For a bank account that needs its preview it stores
the possible duplicates it found as waiting rows
([`bank-sync-assistant-matches.md`](./bank-sync-assistant-matches.md)
section 2); a failure to store them is logged and does not fail the preview. It
answers one row per provider row:

| Field | Meaning |
|---|---|
| `outcome` | `new`, `possible_duplicate` (a new row that pairs with a transaction already in the account, [`import-duplicate-review.md`](./import-duplicate-review.md) section 4), `duplicate` (the ledger already has its key), `refused` (with the reason), `pending`, `before_cutoff` |
| `transactionDate`, `amount`, `currencyCode`, `payeeText`, `description`, `referenceNumber` | as the planner produced them |
| `needsDecision` | true for a `possible_duplicate`, for a `new` row that waits already (section 7b), and for every `new` row of a blocked account; these are the rows a review lists |
| `payeeName`, `categoryName`, `tagNames` | what the payee lookup and the `import` rules would give (`previewForRow`), with the default category of a payee the rules chose, as the write gives it |

and a summary: the counts per outcome, the Monize account's current balance,
the balance after an import with nothing changed (current balance plus what each
`new` row adds, in scaled integers), and the bank's reported balance with the
difference when both are known and in the same currency. The answer also carries
`planFingerprint`: the SHA-256 of the `new` rows' keys and amounts, in key
order.

`POST /bank-sync/accounts/:id/sync` accepts an optional `planFingerprint`.
With it, the write transaction recomputes the plan under the row lock and
refuses with 409 when the fingerprint differs ("the bank's data changed since
the preview; preview again"), so what is written is exactly what was shown.

**The balance follows the choices.** Each `new` and `possible_duplicate` row
carries `balanceEffects`, what each decision about it moves the account's
balance by (`bankRowBalanceEffects`, on the delete path's rule,
`deletionBalanceEffect`). The dialog adds the effects of the keys it would send
(`previewBalances`) and works nothing else out, and the difference moves with
the sum; it stays hidden when the bank's balance is unknown or in another
currency.

| Choice | Effect on the balance |
|---|---|
| Import, or import anyway | the row's amount |
| Skip, leave for later, exception, keep mine | none |
| Merge | none |
| Delete mine and import | the row's amount less the deleted transaction's |
| Merge into, or keep, a transaction found by hand | as Merge and keep mine. The list gives the merge's effect (`mergeBalanceEffect`), worked out from the register's amount, which stays when the bank's differs |

A row or a transaction dated after today counts for nothing, as in
`recalculateCurrentBalance`, which sums the ledger up to today. So an imported
row dated tomorrow (a bank ahead of the person's day) moves nothing yet, and a
merge that moves a transaction entered ahead onto the bank's date adds its
amount. A rule changes no amount of the row it matches (INV-RULE-001), and a
transfer it makes posts its other leg in another account, whose balance the
preview does not show. Both layers are held to the same cases,
`backend/src/bank-sync/bank-sync-balance-cases.json`.

**When the preview is shown.** Two questions, each with one definition in
`backend/src/bank-sync/bank-sync-views.ts`:

| Question | True while the account is linked and | View | What it stops |
|---|---|---|---|
| Is it **blocked**? `bankAccountNeedsPreview` | `last_success_at` is NULL (it was linked, or its Monize account or cut-off date changed, and the link cleared it), or a SimpleFIN history batch is still to confirm (`backfill_through`) | `needsPreview` | Every sync but the one that confirms a preview |
| Has it **rows to review**? `bankAccountRowsToReview` | a row waits for a decision (`waiting_row_count`, section 7b) | `needsReview`, `waitingRowCount` | Nothing: the other rows sync |

While the account is blocked, "Sync now" on the page opens the preview, and the
import runs when the user confirms it. On SimpleFIN that preview may open on a
stored download and offers "Download again"
([`simplefin-bank-sync.md`](./simplefin-bank-sync.md) "Stored downloads"). **No sync of several accounts imports one
that is blocked (INV-BANKSYNC-004):** the daily sync skips it, and
`POST /bank-sync/connections/:id/sync` and `POST /bank-sync/sync` skip it and
report it as `needs_preview`. Otherwise "Sync now" imports directly, and the
account has no preview to open (issue #3493): what needs a decision is in its
review, and what became of the rest is in "Downloaded transactions" (section 7c).
The daily sync never previews.

**On the account (issue #3492).** While rows of an account that is not blocked
wait, it shows "Needs review: N" (N is `waitingRowCount`: possible duplicates
and rows left with "Skip now") in place of "Succeeded", and a "Review" button
that opens the review. A failed last sync still shows "Failed" beside
the count. A blocked account shows its first-import text and no count. A
notification opens the page on the account, and on its review when rows were held
([`bank-sync-notifications.md`](./bank-sync-notifications.md) section 5).

**The review (issue #3493).** It is the same read and the same confirmation as a
preview, answered from the stored download where one can still be reused, but it
lists only the rows with `needsDecision`, the possible duplicates first. The other new rows of the same download
need none: confirming the review imports them, as any sync would, and the review
says how many there are. (Left out of the selection, they would begin to wait.)
It can hold fewer rows than N, and `waitingAbsent` says why:

| Field | Waiting rows that are not among the rows read | Confirming |
|---|---|---|
| `notListed` | dated inside the days read, and the bank does not list them any more | ends their wait (`unlisted_at`, section 7b) |
| `later` | outside the days read, or they began to wait after the download shown was fetched | leaves them; a later review shows them |

One function answers both for the preview and for the write
(`waitingRowsAbsent`, `backend/src/bank-sync/bank-sync-waiting-rows.ts`).

A direct `POST /bank-sync/accounts/:id/sync` without a `planFingerprint` (an API
client) is refused with 409 for a SimpleFIN account that is blocked. For Enable
Banking it imports the clear rows, which before the first confirmed import is
every new row, and never a waiting row or a possible duplicate (INV-BANKSYNC-005,
INV-IMPORT-004). When such a first import leaves a row waiting, the account stays
blocked until a preview is confirmed.

The fingerprint is the SHA-256 of `JSON([[key, amount to 4 decimals], ...])`
over the planned rows the ledger does not hold yet, sorted by key. A preview
takes the sync lease and records nothing on the bank account; a sync refused
for a changed fingerprint records no failure, since nothing was attempted.

A preview is a user-present provider read (PSU headers), so the bank does not
count it against the background limit; it still costs a request, so the route
is throttled like sync.

## 7b. Preview details: selection, exceptions, operation types, payees, rules

Requested by the feature's requester on 2026-10-02 after the first real
preview (146 rows from PKO BP).

**Operation type.** The adapter reads the bank's operation type without
touching the description, because the description is part of the `hash:`
key (section 6) and a changed description would re-import rows:

- from `bank_transaction_code` (`description`, `code`, `sub_code`, bounded),
  when the bank sends it;
- else from a remittance line, or the last word of one, shaped like an
  upper-case hyphenated code (`^[A-Z][A-Z0-9]*(-[A-Z0-9]+)+$`, for example
  `CARD-PAYMENT`, `TRANSFER-IN`, `MOBILE-PAYMENT-POS-NO-CARD-TX-CODE`).

Monize has no transaction type column; its only structural type is the
transfer. So:

- a transfer between two of the user's own synced accounts becoming a
  Monize transfer stays task BS14 (it needs both legs matched);
- every other operation type becomes a **tag**, when the connection's
  `tag_operation_type` setting is on (default on). The label comes from the
  **source profile** chosen by the connection's provider, country and
  institution name (`docs/future-plans/source-profiles.md`, task SP2):
  `backend/src/bank-sync/profiles/pl/pko-bp.json` for PKO Bank Polski
  (card payments, BLIK purchases, refunds and cash withdrawals, transfers by
  direction, standing orders, cashback, loan and card repayments),
  `profiles/default.json` for every other bank (`TRANSFER-IN` and
  `TRANSFER-OUT` only). A code the profile does not name is its own tag
  name. The tag is resolved by name case-insensitively and created in the
  recipient's language when missing, and it is attached **before** the
  `import` rules run, so a rule can use it ("tags has any Card payment").
- **The description** leaves out the remittance line that is exactly the
  operation code (PKO BP sends it as the second line); the duplicate key
  still hashes the raw remittance text, so this changes no key.

**Profile notes.** A profile may carry `notes`: short texts about how that
bank's API behaves and which problems it has (PKO BP: town, merchant and country
glued into one line, the operation type on the description's second line, the
counterparty given only for transfers). Each note has an `id`, a `severity`
(`info` or `warning`) and a `text` object that lives in the profile file itself:
`en` is required, any other supported locale is optional. The server shows a
note in the reader's language (the one the tag labels use) when the note has
it, else in English, and returns the language it used as `lang`. Notes are read
by the S2 personal-data check like every other string in the file, and a note
changes what the reader is told, never what a row gets, so adding one does not
bump the profile `version`. They show in the "Connect a bank" dialog once a
bank with a profile is chosen (`GET /bank-sync/institutions`, `profile`) and,
folded by default, on the connection card (`profile` of the connection view).

**Selection.** Every `new` row has a checkbox, checked by default, with
"select all" and "select none" for the visible tab. A row that is not
checked is either:

- **skipped now** (the default): no transaction and no ledger row is written;
  the row waits for a decision (below) and the next preview shows it again;
- **added to the exceptions**: a ledger row is written with `excluded_at`
  set and no transaction, so no later sync imports it. The preview of a blocked
  account lists exceptions in their own tab (`excluded`, apart from `duplicate`),
  and "Downloaded transactions" (section 7c) marks them for every linked account.
  Both offer "Remove from exceptions", which deletes that ledger row.

**An exception taken back.** A row the next preview will list is simply `new`
again. One no preview would offer begins to wait for a decision, from what the
stored list of the last download says about it (`mustWait`,
`backend/src/bank-sync/bank-sync-downloads.service.ts`):

- on an account that syncs, because the next sync would import it unasked, or,
  once it is older than the days that sync reads, nothing would offer it again;
- in a SimpleFIN history still to confirm, when its batch is confirmed already,
  because the next preview starts after that batch.

The ledger row and the waiting row change in one transaction, under the bank
account's row lock. A sync can have replaced the list since the person opened it:
an exception that has to wait and is not in the list any more is refused (409) and
nothing is removed. Nothing is stored for a row before the cut-off date, which no
sync imports, nor while rows held by a release before issue #3488 are still
unrecorded (below), which ends with the first write after the upgrade.

The sync body carries `{ planFingerprint, importKeys, excludeKeys }`, and
`downloadedAt` (the preview's `download.fetchedAt`) when the preview came from
SimpleFIN. The possible duplicates add their own lists, and `handPicks` the rows
matched by hand ([`import-duplicate-review.md`](./import-duplicate-review.md)
sections 4 and 4a). The fingerprint stays the whole plan's, so the write still
refuses a changed bank answer; the write also refuses (400) a key that is not a `new` row of
that plan. Exceptions and imports are written in the same transaction.

**Closing with unsaved choices.** The choices live in the dialog only. Once
one differs from what the preview opened with (a row unchecked, a possible
duplicate decided, a row matched by hand, an exception ticked for removal), every
way of closing (the Close button, Escape, the backdrop, Back) asks first with the
unsaved-changes dialog. Saving there is the dialog's own confirmation, and is
not offered while an exception is ticked for removal, which an import does not
do. A preview read again while the question is open takes the question down, so
Save never confirms rows the person has not seen. With nothing changed the
dialog closes at once, and nothing asks after an import. While an import runs
the dialog does not close at all, so a refused one keeps the choices.

**Payee mapping.** Each row reports how its payee resolves: `name` (an
existing payee of that exact name), `alias` (with the matched pattern and
the payee), `new` (a payee will be created), `rule` (a rule sets it), or
`none`. The row shows the resolved payee; hovering or focusing it shows the
bank's original text, the payee it maps to and how. The expanded row links
to the payee's aliases.

**Rules.** Each preview row carries `ruleInput`, the exact rule input the
writer would pass to the `import` rules for that row (built by
`ruleRowInputFromStored`, the function the writer uses). When the user
expands a row, the page posts it to `POST /transaction-rules/explain-row`,
which writes nothing, and shows the rule test result at once: every import
rule in order, matched or not (the non-matching ones collapsed), its
condition tree with each node's result, the value it compared and the
captures (`explainRuleCondition`), the effects `planForRow` computes (before
and after, the actions skipped and why), and the rules not evaluated after
one that stopped. Two differences from the commit are inherent: a payee or
an operation tag the import will create has no id yet, so a condition on
"payee is empty" or on that tag can read differently in the preview; and a
date condition compares the day of the month or the weekday, which is all
a rule sees.

**Raw bank data** goes to the backend log, not to the screen, and only when
the operator sets `BANK_SYNC_LOG_RAW=true` (the application's logger prints
debug lines unconditionally, so the variable is the gate). The Enable Banking
client then logs each raw answer (transaction pages, balances, session and
account details) with every account identifier masked to its country code and
last four characters, the session id to its last four characters, and never
the JWT or a header; a line is bounded to 64 KB. Turn it on to diagnose,
then off: the log then holds counterparty names, remittance text and amounts.

**Rows waiting for a decision (INV-BANKSYNC-005).** A planned row a write
leaves undecided, skipped or held as a possible duplicate, is stored in
`bank_sync_waiting_rows` by its external key
(`backend/src/bank-sync/bank-sync-waiting-rows.ts`). It is not a ledger row: it
claims no key, so the preview still lists it as `new` or `possible_duplicate`.

| Choice (issues #3485 and #3488) | Why |
|---|---|
| Its own table, not `bank_sync_imported_transactions` | A ledger row claims its key: the row would read as already imported, and the import could not claim it later. |
| Every undecided row, skipped or a possible duplicate | Both wait for the same thing, and a possible duplicate whose register entry is deleted must not turn into a clear row by itself. |
| No reason column | Whether a row is a possible duplicate depends on the register now; `matchPossibleDuplicates` answers it at each read. |
| Keyed on the bank account, not the Monize account | The wait belongs to the link: a new link, a new cut-off date or a disconnect ends it. |
| `bank_sync_accounts.waiting_row_count` beside it | The account list, the daily sync and "Sync all" read the account row alone. |

Rows skipped before issue #3488 are not recovered: nothing recorded which they
were. `held_duplicate_count` stays for accounts that held duplicates before
then; dropping the column is a contract step for a later release. Out of scope
for the review of waiting rows: business-day calendars, automatic merging,
pending rows, and matching a transfer between two synced accounts (task BS14).

- **Nothing imports it unasked.** A sync without a selection imports every
  other new row and leaves the waiting ones, a sync that carries only the
  fingerprint included. So the daily sync, "Sync all" and "Sync now" run while
  rows wait. The writer checks this under the bank account's row lock, because a
  row can be skipped between the read of the bank and the write.
- **It waits on its own key, not on what it looks like.** A held row whose
  register entry is edited or deleted still waits, and a skipped row that later
  looks like a duplicate is the same waiting row, offered as
  `possible_duplicate`.
- **It stops waiting** when it is imported, merged, kept, replaced or added to
  the exceptions, in the preview or by approving an assistant's proposal
  (INV-BANKSYNC-006). An undo of such an approval makes it wait again. A new link
  or cut-off date, and unlinking, forgets every waiting row with
  `last_success_at`.
- **A row the bank no longer lists** stops counting as waiting when the person
  confirms a preview that covered its booking date and did not list it
  (`unlisted_at` is set); otherwise it would wait for ever with nothing to
  decide. The row is kept: if the bank lists it again, it is not imported but
  waits once more, and its wait begins anew. A row dated outside the confirmed
  window was not asked about and waits on, as does one that began to wait after the
  preview's stored download was fetched, and a sync nobody confirmed changes nothing
  about a row it was not given.
- `waiting_row_count`, the rows with `unlisted_at` NULL, is set with the rows in
  the same transaction.
- **Rows held by a release before issue #3488** were counted
  (`held_duplicate_count`) but not stored. The first write after the upgrade that
  carries no selection cannot tell them from clear rows, so it leaves every new
  row dated up to the day of that earlier sync waiting, stores them, and imports
  the later ones (`unrecordedRowsThrough`). A failed sync in between does not move
  that day. A preview opened first stores the same rows.

**The window of a review.** A sync that decides nothing reads its own window
(section 7) however long a row has waited: the row is known by its key, so it
need not be read to be left alone. A preview, and a sync that carries a
fingerprint or a selection, reads the same window while every waiting row is
inside it. For an older one it reads back to seven days before the oldest waiting
`booking_date`, never before the cut-off date, so a row that left the sync's
window can still be decided.

- **Enable Banking.** Many banks serve about 90 days and refuse an older
  `date_from` (`period_unavailable`). The review then asks from the waiting rows'
  own dates, and last for the sync's window, and keeps the widest range the bank
  serves; it finds that by halving, so many waiting rows cost few requests. The
  plan still answers for the whole range that was asked for: a row older than the
  one served is one whose own date the bank refused, so confirming ends its wait,
  as for any row the bank no longer lists.
- **SimpleFIN, from a stored download.** Opening a review does not download while a
  stored download holds the days no sync has read: a waiting row from before it is
  shown from what was stored about the row
  ([`simplefin-bank-sync.md`](./simplefin-bank-sync.md) "Stored downloads"). The
  dates below are what the review covers either way, and what a new download asks
  for.
- **SimpleFIN.** An account with rows to review is read up to today, at most 88
  days (`SIMPLEFIN_REVIEW_DAYS`: two of the 45-day requests), and not as a history
  batch. The newest waiting rows come first, so a row skipped long ago cannot keep
  what the daily sync has just held out of the review. Rows older than those 88
  days wait until none is left inside them; a review then covers up to 88 days
  that end a week after the newest of the older ones, says that more remains, and
  moves neither `last_success_at` nor the cursor. Meanwhile the daily sync imports
  the new rows from its own window. An account last synced longer ago than the 88
  days reach goes on in history batches, as one without waiting rows does.

A history batch of a first SimpleFIN import moves its cursor when it is confirmed
even if a row was left waiting: the next batch goes on, and the row stays in
reach of a review.

Example. A made-up "Cafe Example, -12.50" of 2 March is left with "Skip now". On
1 May the daily sync reads 23 April to 1 May, imports the two new rows in it and
moves `last_success_at` to 1 May; one row waits. A preview that day reads 23
February to 1 May and lists the cafe row as its only `new` row.

**Source-neutral parts.** The payee-resolution report, the rule-trace mapping
and the selection state live in `backend/src/import-preview/` and
`frontend/src/components/import-preview/`, without bank types, for the
unified import preview (`docs/future-plans/unified-import-preview.md`).

## 7c. Downloaded transactions

`GET /bank-sync/accounts/:id/downloaded-transactions` answers what the last
download of one bank account held and what happened to each row
(`backend/src/bank-sync/bank-sync-downloads.service.ts`, issue #3493). The page
offers it for every linked bank account, also while a sync runs and after the
consent ended.

**Looking changes nothing.** The route reads four tables in one transaction. It
takes no lease and no row lock, writes nothing and has no provider to ask, so it
spends no request. Nothing is imported or reviewed from the list. Its one
button, "Remove from exceptions", is a route of its own (section 7b).

**What is stored**, decided by the maintainer on #3493:

| Question | Answer |
|---|---|
| Which providers | All, in one table of its own. The stored SimpleFIN downloads stay a cache for reviews ([`simplefin-bank-sync.md`](./simplefin-bank-sync.md) "Stored downloads"); this list answers no read |
| Which fields | of each row the date, signed amount, currency, payee, description, reference, key and refusal reason; the days the bank answered for; how many rows were pending. Not the provider's raw answer |
| How | one row per bank account, `rows_enc` encrypted with `EncryptionService` (AES-256-GCM), never in a backup |
| How long | until the next download replaces it; no time limit. Deleted when the bank account is unlinked or linked to another account, with the connection (stopping a SimpleFIN bank and disconnecting SimpleFIN included, which keep its row), and when the user deletes their data |
| What counts as a download | a sync or preview whose data is newer than the list's (`fetched_at`). Opening a stored SimpleFIN download again is not newer. One SimpleFIN read holds every account of its connection, so for an account whose list is older than that read, its own next preview or sync stores it. The same download stores it again only when it answers for days the list lacks (the next history batch, an earlier cut-off date), and one that holds none of the days read stores nothing |

It is stored after the plan and before the write, in a transaction of its own,
so a sync whose write is refused is listed too. It is there to be looked at: a
failure to store it is logged and never fails the sync, and the earlier list
stays, with its own time.

**What happened to a row is not stored with it.** It is read each time, so a
decision made since shows:

| Outcome | When |
|---|---|
| `refused` | the planner refused it; with the reason |
| `excluded` | the ledger has it as an exception |
| `imported`, `merged`, `kept`, `replaced` | the ledger's `outcome` |
| `in_monize` | the ledger has it from before the outcome was recorded; shown as "Already in Monize", never guessed |
| `waiting` | it is in `bank_sync_waiting_rows` |
| `before_cutoff` | dated before the cut-off date as it is now |
| `not_imported` | none of these: only a preview has read it, or the sync's write failed. The next sync takes it, or holds it as a possible duplicate |

A row whose Monize transaction was deleted since keeps its outcome and says so
(`transactionDeleted`); it is never shown as waiting. Undoing the deletion brings
the transaction back but not its link to the ledger row, so the text says that
too. Pending rows are counted, not listed; a download that held only pending rows
says that nothing in it is booked yet, never that the bank returned nothing.

**When there is nothing to show** the answer says why: `missing` is `none`
(nothing was downloaded since the link, or since Monize keeps the list) or
`unreadable` (stored under another `ENCRYPTION_KEY`), and the page says what to
do: sync, after renewing the connection if it ended.

Example. A made-up "Cafe Example, -12.50" is merged into the entry "Lunch" and
"Book Shop, -30.00" is added to the exceptions. The list shows "Merged" and
"Exception". After "Remove from exceptions" the book shop row shows "Waiting for
your decision" and the account "Needs review: 1".

## 8. The daily sync

Each user is synced once a day at the time they chose
(`user_preferences.bank_sync_time`, `HH:MM` in their effective time zone), or
at 05:17 UTC when they never chose one. `daily-sync-schedule.ts` is the one
place that turns the setting into an instant; the cron, `GET` and
`PUT /bank-sync/schedule` all read it.

**A missed sync is caught up (issue #3207).** Monize for Windows is not a
server that is always on, so the job does not depend on the process being up at
the chosen minute. `BankSyncCronService` looks every five minutes
(`2-59/5 * * * *`, UTC) and once 60 seconds after a start, and syncs a user
whose **newest occurrence** (the latest instant their time came round, at most
about a day ago) has not been synced yet. A PC that was off for a week
therefore syncs once, not seven times. A look waits for the network after a
start and after a wake from sleep (`docs/backend/cron-and-background-work.md`),
because a sync that fails has still spent its day.

Per look, the fan-out lists the users with at least one `active`, `auto_sync`
connection that has a linked bank account (`withSystemContext`). Per user,
under `withUserContext`:

1. The accounts owed are the linked ones that are not blocked (section 7a) and
   whose `last_success_at` is before the occurrence. An account synced since,
   by hand or by its confirmed first import, is not read again, whether or not
   rows of it wait. With none owed nothing is claimed.
2. `claimOnce(JobClaimType.BankSyncDaily, userId, <occurrence key>)`: the UTC
   date for the built-in time, `<local date>T<HH:MM>` for a chosen one. Two
   replicas therefore sync each user once per occurrence. The claim is not
   handed back when the sync fails: a retry the same day would spend the bank's
   unattended reads and SimpleFIN's requests.
3. Every account owed in turn, sharing one SimpleFIN read; one account's
   failure is recorded on that account and the loop continues.
   Each account is checked again just before its read, so one the person syncs
   while the run is on another bank is not read twice.

Choosing a time starts with its **next** occurrence: `BankSyncScheduleService`
claims the one already past in the transaction that stores the setting, so
moving the time to earlier today does not sync at once. When the old time's own
newest occurrence never ran, nothing is left claimed instead and the next look
decides account by account, so a missed sync is not lost to the change, nor to
several changes in a row that end on the first time again. (The question is
asked by claiming that occurrence and handing it back in the same transaction.)
The price is at most one extra read: where the old occurrence never ran because
every account was synced by hand first, a new time between that sync and now
syncs at once. Moving the time to later today, after today's sync already ran,
does sync again tonight.

Three limits, all accepted. A chosen time runs once per local **date**: someone
who travels west and meets the same date and time again is not synced twice. And
the claim is one per run, not per account: a run cut off part-way (Monize closed
within its few seconds) leaves the accounts it had not reached until the next
occurrence or a sync by hand, and that sync's window still covers them. And
changing the time and back while a sync is owed loses that sync in one case:
the time chosen in between was the schedule before, and its newest occurrence
already ran then. "Sync all banks" covers it.

It skips a bank account that is blocked (section 7a), syncs one with rows to
review and leaves those rows (section 7b), and, after each user's run, writes the outcome notifications of
[`bank-sync-notifications.md`](./bank-sync-notifications.md) section 5.

## 9. API

All routes: `@Controller("bank-sync")`, `AuthGuard("jwt")`, owner only (no
`@AllowDelegate`), `ParseUUIDPipe` on every `:id`, `@DemoRestricted()` on
every write, DTOs with `whitelist` + `forbidNonWhitelisted` and bounded
fields.

| Method and path | Body | Answer |
|---|---|---|
| `GET /bank-sync/status` | | `{ encryptionAvailable, providers, credentials: { provider, applicationId, privateKeySet } \| null, redirectUrl }` |
| `PUT /bank-sync/credentials` | `{ applicationId, privateKey? }` | the status. `privateKey` omitted keeps the stored key; it is required when none is stored. The PEM must parse as an RSA private key. |
| `DELETE /bank-sync/credentials` | | 204 |
| `POST /bank-sync/credentials/test` | | `{ ok, applicationName, redirectUrls }` |
| `GET /bank-sync/institutions?country=PL` | | `[{ name, country, logoUrl, psuTypes, maximumConsentValidityDays }]` |
| `GET /bank-sync/connections` | | connections with their bank accounts |
| `POST /bank-sync/connections` | `{ institutionName, country, psuType }` | `{ connectionId, authorizationUrl }` |
| `POST /bank-sync/connections/:id/reauthorize` | | `{ connectionId, authorizationUrl }` |
| `POST /bank-sync/callback` | `{ state, code?, error?, errorDescription? }` | `{ connection, linked, suggestions }` (section 5a) |
| `PATCH /bank-sync/connections/:id` | `{ autoSync?, notifySuccess?, tagOperationType? }` | the connection; an omitted field keeps its value |
| `DELETE /bank-sync/connections/:id` | | 204 |
| `POST /bank-sync/connections/:id/match` | | the connection, with `{ linked, suggestions }` (section 5a) |
| `PATCH /bank-sync/accounts/:id` | `{ accountId: uuid \| null, syncFromDate? }` | the bank account |
| `GET /bank-sync/accounts/:id/link-defaults?accountId=` | | `{ newestTransactionDate, defaultSyncFromDate }` (section 7) |
| `POST /bank-sync/accounts/:id/preview` | | the preview (section 7a) |
| `POST /bank-sync/accounts/:id/sync` | `{ planFingerprint?, downloadedAt?, importKeys?, excludeKeys?, mergeKeys?, keepKeys?, replaceKeys?, handPicks? }` | the result (section 7); 409 when the fingerprint no longer matches; 400 for a key that is not a new row of the plan, or a merge, keep or replace that is not a possible duplicate, is not allowed for it, or comes without the fingerprint ([`import-duplicate-review.md`](./import-duplicate-review.md) section 4); 400 for a match by hand that no longer stands (section 4a there) |
| `POST /bank-sync/accounts/:id/register-entries` | `{ date, amount, search?, offset?, excludeTransactionIds? }` | `{ currencyCode, items, nextOffset, window }`: the transactions a bank row can be matched to by hand; writes nothing ([`import-duplicate-review.md`](./import-duplicate-review.md) section 4a) |
| `GET /bank-sync/accounts/:id/downloaded-transactions` | | `{ bankAccountId, currencyCode, download: { fetchedAt, dateFrom, dateTo, pending, rows } \| null, missing }` (section 7c) |
| `POST /bank-sync/accounts/:id/exceptions/remove` | `{ keys }` | `{ removed, waiting }`; deletes only excepted ledger rows; 409 for one that has to wait and is not in the stored list (section 7b) |
| `GET /bank-sync/decisions` | | the newest decisions an assistant proposed and the user approved ([`bank-sync-assistant-matches.md`](./bank-sync-assistant-matches.md) section 6) |
| `POST /bank-sync/decisions/:id/undo` | | `{ entry, waitsAgain }`; 409 when the transaction was deleted, reconciled or changed since, or the decision is already undone |
| `GET /bank-sync/schedule` | | `{ time, timezone }`: when the daily sync runs, on the user's clock (section 8) |
| `PUT /bank-sync/schedule` | `{ time }` (`HH:MM`, 24-hour) | the same |
| `POST /bank-sync/sync` | | "Sync all banks": one entry per linked account of every `active` connection, whichever the provider, as the row below answers for one. One SimpleFIN read serves every account whose window it covers. A connection that cannot be read fails its own accounts only |
| `POST /bank-sync/connections/:id/sync` | | one entry per linked account: a result, or `{ bankAccountId, error: { code, message } }` for an account that failed |

Linking refuses (400) an account the user does not own, a closed account, an
investment brokerage account, an account already linked to another bank
account, and an account whose currency differs from the bank account's known
currency.

## 10. Missing-data policy

- A bank account without a currency from the provider can be linked; each row
  is then checked on its own (section 6).
- A balance the provider did not return is `null` and shown as "not reported
  by the bank", never `0`.
- The Monize-versus-bank difference is shown only when both balances are known
  and in the same currency.
- A provider that did not answer is reported as unavailable (the breaker in
  `ProviderHealthService`), never as "no new transactions".

## 11. Test matrix

| Claim | Test |
|---|---|
| Mapping truth table, each line | unit, `bank-transaction-planner.spec.ts` |
| Key: ref, id, hash, occurrence counter, 255 bound | unit, same file |
| JWT: RS256, `kid` = application id, `iss`/`aud`/`iat`/`exp`, verifies with the public key | unit, `enable-banking-jwt.spec.ts` |
| Adapter: pagination, booked filter, error mapping, PSU headers, breaker calls | unit, `enable-banking.client.spec.ts` with a typed `fetch` double |
| State: one use, TTL, other user's state refused | unit, service spec; integration for the claim CAS |
| A second sync of the same rows imports nothing (INV-BANKSYNC-001) | integration, real PostgreSQL |
| An entry reference repeated on a later day: the earlier row is not re-imported, the new one is imported once, a reuse outside the window is imported, keys written before the fix still hold their rows (INV-BANKSYNC-001, A26-H09) | integration, real PostgreSQL, `bank-sync.integration.spec.ts` |
| Two concurrent syncs import each row once | integration, two connections |
| Currency mismatch refused, nothing written (INV-BANKSYNC-003) | unit and integration |
| Key never in a response (INV-BANKSYNC-002) | unit, response type and serializer spec |
| Balance moved once by the created sum (INV-BALANCE-001) | integration |
| Matcher: IBAN vs NRB, separators, several matches, currency, closed and linked accounts | unit, `bank-account-matcher.spec.ts` |
| A waiting row, held or skipped, is imported by neither the daily sync, Sync all nor Sync now, and each of them imports the clear rows beside it; a new link leaves none (INV-BANKSYNC-005) | integration, real PostgreSQL, `bank-sync-waiting-rows.integration.spec.ts`; unit, writer, views, cron and service specs |
| An unconfirmed first import, a re-link, a new cut-off and an unfinished SimpleFIN history are skipped by the daily sync and Sync all, and refused or previewed by Sync now (INV-BANKSYNC-004) | integration, same file and `simplefin-import.integration.spec.ts`; unit, views, cron and service specs |
| A row waiting 60 days stops no new row, on Enable Banking and SimpleFIN, and a preview still offers it | integration, same files; unit, `bank-sync-window.spec.ts` |
| The range of each read: sync, review, period refused, history batch, a review of rows more than 88 days old | unit, `bank-sync-window.spec.ts` and `bank-sync.service.spec.ts` |
| A review shows what the daily sync held since an older, longer download, without another request | integration, `simplefin-import.integration.spec.ts` |
| A SimpleFIN review opened two days later shows the same rows and spends no request; confirmed then, it is refused when the register changed, leaves a newer balance, and leaves the days since to the next sync; a replaced access URL never answers | integration, same file and `simplefin-read-store.integration.spec.ts`; unit, `bank-sync-stored-review.spec.ts` and `simplefin-read-retention.spec.ts` |
| Preview writes nothing; preview then sync imports exactly the new rows; a changed provider answer refuses the sync | unit and integration |
| Opening Downloaded transactions changes no table and makes no bank request, also while a sync holds the lease | integration, real PostgreSQL, `bank-sync-downloads.integration.spec.ts` |
| After one import, merge, keep, replace, exception and skip each row is named so; a deleted transaction is said; an outcome nobody recorded is not guessed | integration, same file; unit, `bank-sync-downloads.service.spec.ts` |
| The list goes with an unlink, a link to another account and a disconnect; only a newer download replaces it | integration and unit, same files |
| An exception taken back on an account that syncs waits, and the next sync does not import it; one the list no longer holds is refused (INV-BANKSYNC-005) | integration and unit, same files |
| A review lists only undecided rows, and its confirmation imports the clear ones | integration, same file; unit, `bank-sync-preview.service.spec.ts` and `BankSyncPreviewModal.test.tsx` |
| In the app, against a stub bank: the clear row is imported and the held one reviewed with no new request; a skipped row stays out of the next sync; closing with unsaved choices asks; a notification's target opens the review | end to end, `e2e/tests/bank-sync.spec.ts` |
| Newest occurrence: chosen and built-in time, zones, clock changes, never in the future | unit, `daily-sync-schedule.spec.ts` |
| A missed sync is caught up once; an account synced since is not read; a changed time starts with its next occurrence | unit, `bank-sync-cron.service.spec.ts`; integration, `bank-sync-notifications.integration.spec.ts` |
| Cron: once per user per day, failure of one user isolated | unit with the real `withScopedDb` over a mock `DataSource` (`rls-context-smoke` pattern) |

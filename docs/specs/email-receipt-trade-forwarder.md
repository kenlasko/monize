# Spec: choosing a trade's account by who forwarded the email

Status: **approved** in the maintainer's discussion. Extends the trade-confirmation
design, [`email-receipt-trades.md`](./email-receipt-trades.md), and the account
rules it defines (section 3 there).

Related: INV-RECEIPT-008 (a trade email creates an investment transaction only
through the review card and the confirm), INV-RECEIPT-002 (an email is stored
once).

---

## 1. Problem

Two people's brokerage emails can arrive in one Monize mailbox, and Monize
cannot tell whose account a trade belongs to. The broker prints "Account: RRSP"
for both, and an account rule can match only that text and the trade's
currency.

An account that belongs to one person but has a second person as contributor (a
spousal RRSP) gets a broker email for each of them about every transaction.
Without a way to drop one copy, both are proposed, and approving both books the
trade twice.

## 2. What changes

An account rule gains two optional parts:

- **`forwardedBy`**: one whole email address. The rule applies only to an email
  that this address forwarded automatically to the mailbox.
- **`ignore: true`**, in place of `accountId`: an email the rule chooses is
  ignored (status `ignored`, reason `trade_rule_ignored`) and proposes nothing.

Gmail's automatic forwarding adds a header such as:

```
X-Forwarded-For: sandi@example.com shared-mailbox@example.com
```

and leaves From, Subject and Date as the sender wrote them. The first address is
the Gmail account that forwarded the email. Headers from one email per person,
checked on 2026-12-18, both followed this pattern. Monize did not store the
header before this change.

A profile whose rules hold no `forwardedBy` and no `ignore` behaves as it did.

## 3. Rules

1. **Optional.** A rule without `forwardedBy` applies to any email, as before.
2. **Exact match.** The whole address must match; upper and lower case are the
   same. The validator stores `forwardedBy` in lower case and `auto_forwarded_by`
   is stored in lower case, so the comparison is between two lower-case strings.
3. **Order is unchanged.** Rules are tried top to bottom and the first one that
   fits wins.
4. **Another forwarder's rule is skipped** before its currency is looked at, so
   a rule for someone else never asks for a currency it cannot use.
5. **Never guess.** When a rule matched the account text but named another
   forwarder, and no later rule applies, the email gets no account (the
   existing `trade_no_account`). The profile's `defaultAccountId` is not used
   then, because it would be a guess between two people. As before, the default
   serves only an email that prints no account text, or a profile with no rules.
6. **The header must be for this mailbox.** A header counts only when its last
   address is the mailbox's own login (`autoForwarderOf`). Of several such
   headers the topmost names the forwarder. A header for another mailbox, no
   header, or a first part that is no address gives no forwarder.
7. **The header is text a sender can write**, as From is. It only selects
   between accounts the profile already names; it never decides who sent the
   email, and it cannot name an account the profile does not hold.
8. **Dates do not change.** The trade keeps the date the email prints, else the
   day the email was sent (`original_sent_at`, else the received time). The day
   it is processed is never used. For a dividend the sent day is the right one:
   the email arrives the day the cash reaches the account, which can differ
   from the official payment date.
9. **A rule names an account or ignores the email**, never both and never
   neither (`account_with_ignore`, `invalid_type`). `ignore` can only be `true`
   (`invalid_value`). `forwardedBy` must be one plain address of at most 320
   characters (`invalid_email`).
10. **An ignore rule wins over what the email states.** An ignored email reads as
    `trade_rule_ignored` even when it lacks an action, a symbol or an amount.
11. **New emails only.** The header was not kept for emails stored earlier, so
    `auto_forwarded_by` is null for them (the migration adds a nullable column).
    A rule with `forwardedBy` therefore chooses no account for an older email
    read again.
12. **Automatic posting is unchanged.** A trade chosen this way posts without
    approval only through the existing **Apply proposals automatically** switch
    (off by default) and every check it already makes (INV-RECEIPT-008).

## 4. Acceptance examples

Examples 1 to 7 use these four rules, in this order:

| Account text | Forwarded by | Monize account |
|---|---|---|
| RRSP | dan@example.com | Dan RRSP |
| RRSP | sandi@example.com | Sandi RRSP |
| TFSA | dan@example.com | Dan TFSA |
| TFSA | sandi@example.com | Sandi TFSA |

| # | Email says | Forwarded by | Expected result |
|---|---|---|---|
| 1 | RRSP | dan@example.com | Dan RRSP |
| 2 | RRSP | sandi@example.com | Sandi RRSP |
| 3 | TFSA | Sandi@Example.com | Sandi TFSA |
| 4 | RRSP | someone else | No account chosen |
| 5 | RRSP | no header, or a header for another mailbox | No account chosen |
| 6 | RRSP, dated December 8, processed December 18 | dan@example.com | Dan RRSP, dated December 8 |
| 7 | TFSA dividend with no printed date, sent December 8, processed December 18 | sandi@example.com | Sandi TFSA, dated December 8 |
| 8 | RRSP, with a profile whose rules have no `forwardedBy` | anyone | The same account as before the change |
| 9 | Both people buy 10 shares of the same ETF at the same price on the same day | one each | Two trades, one in each person's account |

### 4.1 Accounts that email both people

A spousal RRSP belongs to Sandi, and Dan is its contributor, so the broker
emails both of them about each transaction. One person's copy books the trade
and the other's is ignored:

| Account text | Forwarded by | Result |
|---|---|---|
| Spousal RRSP | sandi@example.com | Sandi Spousal RRSP |
| Spousal RRSP | dan@example.com | Ignore |

"Spousal RRSP" is the broker's wording in both people's dividend emails; Sandi's
own RRSP prints only "RRSP". Trade emails for the spousal account still need
checking against real emails.

| # | What arrives | Expected result |
|---|---|---|
| 10 | Both copies of one trade | One proposal, in Sandi Spousal RRSP |
| 11 | Dan's copy first, Sandi's later | Same as example 10 |
| 12 | Both copies of one dividend | One proposal, in Sandi Spousal RRSP |
| 13 | Dan's copy only | Nothing proposed; the email is listed as ignored, with the reason |
| 14 | Two separate, identical buys, so two emails each | Two proposals, both in Sandi Spousal RRSP |

Duplicates are dropped by an explicit rule, not detected. Detecting them
automatically could hide a real second purchase of the same size on the same
day (example 14).

## 5. An ignored email

An ignored copy stays in the Emails list with the status `ignored` and the
reason `trade_rule_ignored`. It is not restored by a button: reading it again
ignores it again, because the same rule still chooses it. To have it read, first
change the rule (remove it, or change its forwarder or account), then read the
email again.

## 6. What changes in Monize

| Part | Change |
|---|---|
| Reading mail | `X-Forwarded-For` headers are read (`mail-text.util.ts`); `autoForwarderOf` (`imap/auto-forwarder.ts`) picks the forwarder. Both the poll and the archive import pass the mailbox login. |
| Storage | `email_receipts.auto_forwarded_by VARCHAR(320)`, nullable, with migration `20261219141410_email_receipt_auto_forwarder.sql` and `schema.sql`. It is not `forwarded_by`, which names who forwarded a message by hand and replaces the sender. |
| Choosing the account | `resolveTradeAccount` takes the forwarder and returns `ignored`. The live pipeline, the profile test and the preview all go through `readTradeEmail` / `parseTradeLinesTraced`, so they share the one check. |
| Validation | `ReceiptTradeAccountRule` gains `forwardedBy` and `ignore`; `accountId` is optional. `collectParserAccountIds` skips ignore rules. |
| Pipeline | `trade_rule_ignored` makes the email `ignored` and queues nothing; the preview reports the outcome `trade_rule_ignored`. |
| Profile editor | Each rule has an optional **Forwarded by** box and an **Ignore this email** choice in its account picker. A rule the form cannot hold stays in the JSON editor. |
| Email details | The email dialog shows `autoForwardedBy` under **Forwarded by** when nobody forwarded it by hand; the Emails search also looks in it. |
| Help and AI | The website help and the AI profile guide (`EMAIL_RECEIPT_PARSER_LANGUAGE_GUIDE`) describe the options. |

Out of scope: store purchase confirmations (order receipts), emails someone
forwards themselves with Gmail's Forward button (`forwarded_by`), more than one
mailbox per user, and forwarding from services other than Gmail.

## 7. Choices the maintainer confirmed

1. **Posting without approval:** yes, through the existing **Apply proposals
   automatically** switch (rule 12). The header can only choose between accounts
   the user has already set up.
2. **Emails already stored:** new emails only (rule 11). Older emails would have
   to be fetched from the mailbox again.
3. **Shared-account copies:** an explicit ignore rule, not automatic duplicate
   detection (section 4.1).
4. **Beyond Gmail:** Gmail first, stored so that more can follow. Only Gmail has
   been tested; a service that adds no `X-Forwarded-For` gets no account chosen.
   A later version could match the address the email was sent to, so each
   person forwards to their own "+" address (`mailbox+dan@gmail.com`).

## 8. Test matrix

| Layer | What |
|---|---|
| Header (`auto-forwarder.spec.ts`, `mail-text.util.spec.ts`) | The first address of a header ending with the mailbox; several hops; a header for another mailbox is passed over; no header, the mailbox alone, a first part that is no address, an address over the bound, a login that is no address, and no mailbox give null; a folded header out of a raw message |
| Account choice (`parse-trade.spec.ts`) | Examples 1 to 5 by forwarder; another person's rule skipped before its currency; no fallback to the default account; an ignore rule reads as ignored without any other field |
| Validator (`parse-trade.spec.ts`) | `forwardedBy` kept in lower case; an ignore rule without an account; a malformed forwarder, an account with ignore, `ignore: false` and neither account nor ignore are refused with their codes |
| Pipeline (`email-receipt-trade.service.spec.ts`) | An ignore rule gives `ignored` / `trade_rule_ignored`, queues nothing and sets no auto-apply |
| Integration (`email-receipts-trade-forwarder.integration.spec.ts`) | Examples 1 to 14 through a real poll, pipeline and review card on a PostgreSQL that enforces row-level security, and an automatic post only with the mailbox switch on |
| Editor (`receipt-parser-form.test.ts`, `TradeAccountRulesFields.test.tsx`) | Both fields load and save without loss; a rule the form cannot hold stays in JSON; the picker offers **Ignore this email**; the box keeps what is typed |
| Screens (`EmailReceiptDetailDialog.test.tsx`, `WizardPreviewTables.test.tsx`, `ParserProblems.test.tsx`) | **Forwarded by** shows the forwarder; the preview explains an ignored email; the new problem codes read in the form's words |

# Spec: choosing a trade's account by who forwarded the email

Status: **approved** in the maintainer's discussion, apart from the points listed
under "Changes since the discussion" in section 7. Extends the trade-confirmation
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
   existing `trade_no_account`). Once **any** rule of the profile names a
   forwarder, the profile's `defaultAccountId` is never used, whatever the email
   prints or whoever forwarded it (an unreadable account line, an unknown or
   missing forwarder): the profile serves more than one person, so the default
   would be a guess between them. A profile whose rules name no forwarder keeps
   the old behaviour: the default serves an email that prints no account text,
   or a profile with no rules.
6. **The header must be for this mailbox.** A header counts only when its last
   address is the mailbox's own login (`autoForwarderOf`). A login with no `@`
   (Gmail accepts `monizemorley` for `monizemorley@gmail.com`) is only a name, so
   it is compared with the part of the header's address before the `@`; a login
   that is a whole address must match the whole address. A header
   for another mailbox, no header, or a first part that is no address gives no
   forwarder. **Forwarding through more than one person is not supported.** An
   email with more than one `X-Forwarded-For` header, or a header that lists
   more than two addresses, records no forwarder, and Monize chooses no account
   for it: no rule with `forwardedBy` applies and the default account is not
   used (a rule without `forwardedBy` still applies, as to any email). Choose
   the mailbox as the forwarding address in every person's Gmail directly.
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
   characters (`invalid_email`). **An ignore rule must name its forwarder**
   (`ignore_needs_forwarder`): without one it would ignore everybody's copy of
   the trade, and nothing would be proposed. The form says so beside the box,
   and the server refuses the profile with the same message.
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
| 15 | The profile also has a default account; the account line is unreadable (the broker reworded it), or the forwarder is unknown or missing | anyone | No account chosen; the default is not used (rule 5) |
| 16 | A profile with an ignore rule and no forwarder | n/a | Refused with `ignore_needs_forwarder` (rule 9) |
| 17 | Sandi's Gmail forwards to Dan's, and Dan's forwards to the mailbox (the header lists three addresses, or the email has two headers) | none recorded | No account chosen (rule 6) |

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
checking against real emails: if they print only "RRSP", the rules above send
Dan's copy to Dan RRSP and Sandi's to Sandi RRSP, and nothing is ignored. Check
one real spousal trade email from each person before relying on the ignore rule,
and keep **Apply proposals automatically** off until then.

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

### 4.2 Telling accounts apart with the account nickname

Wealthsimple's buy and sell emails also print an **Account nickname** line (the
name the owner gave the account). Dividend emails do not print it, so they still
need **Forwarded by**. Read the nickname first and the account text second: the
`account` field takes a list of patterns and the first that reads something
wins, so

```json
"account": ["Account nickname: {account}", "Account: {account}"]
```

reads the nickname from a buy or a sell and falls back to the account text of a
dividend.

**Every nickname rule needs a Forwarded by address**, like every other rule, and
the second person's copy needs an ignore rule. A rule with no address accepts
both people's copies, so the ignore rule is never reached:

- Both copies of a spousal trade would be proposed, and approving both books the
  trade twice.
- If the nickname is only "RRSP", one rule with no address takes both people's
  trades into one person's account.

So, when both people's emails print the nickname "Spousal":

| Account text | Forwarded by | Result |
|---|---|---|
| Spousal | sandi@example.com | Sandi Spousal RRSP |
| Spousal | dan@example.com | Ignore |

**Check both people's emails first.** The nickname may be missing from one
person's copy (the repo's sample trade email has no nickname line), or it may be
the same in both. A copy with no nickname line is read by its account text, so it
needs rules for that text too. The default account is never used once any rule
has an address (rule 5).

## 5. An ignored email

An ignored copy stays in the Emails list with the status `ignored` and the
reason `trade_rule_ignored`. **Restore ignored** (select the ignored emails, then
**Restore ignored**) reads them again with the profile as it is now. With the
rule unchanged the same rule chooses them again and they stay ignored, so change
the rule first (remove it, or change its forwarder or account), then restore.
The single-email **Reprocess** action is hidden for an ignored email and
**Process now** skips it; **Restore ignored** is the way back.

Adding or changing rules does not clean up what is already waiting. If both
copies of a trade were proposed before the ignore rule existed, both proposals
stay in the AI review inbox and approving both books the trade twice: dismiss the
extra one first.

### 5.1 Known limits

- **The shared mailbox is also one person's own Gmail.** That person's emails
  arrive with no forwarding header, so they need a rule with no address, and a
  rule with no address applies to any email, so it also takes any other person's
  email whose header is missing. There is no "not forwarded" choice.
- **An ignored copy with no partner.** If the other person's forwarding stops,
  their copies never arrive and the ignored copies are not matched to anything:
  nothing alerts you that the trade is not proposed anywhere (example 13).
- **Mailbox spelling.** The header must end with the mailbox's login (after
  lower-casing; a login with no `@` is compared by the part before the `@`). A Gmail spelling with dots, a `+` part or `googlemail.com`
  gives no forwarder, and so no account. That is safe; the profile's test shows
  that no forwarder was found (section 6).
- **The word "Forwarded by" has two meanings.** The email details use the label
  for an email someone forwarded by hand (`forwarded_by`), and, when there is
  none, for the automatic forwarder (`auto_forwarded_by`). The rules only look at
  the automatic one.
- **Forwarding through more than one person** is not supported. Monize records
  no forwarder and chooses no account for such an email (rule 6); it waits for
  you. Have every person forward straight to the mailbox.
- **The AI chat does not show the forwarder.** The review inbox shows who
  forwarded an email, but the chat used by **Recognize as a trade with AI** does
  not, so a trade can be approved there without seeing whose email it was. Check
  the account before you approve.
- **The AI cannot see who forwarded an email.** The assistant that reads one email
  (**Recognize as a trade with AI**) and the assistant that drafts a profile are
  not given `auto_forwarded_by`, and it is not added to what they read. Enter
  the addresses in the rules yourself, and check the account on every trade the
  AI read. When the AI revises a profile it is told to keep every existing
  `forwardedBy` address and ignore rule unchanged; check the rules after any
  revision all the same.

## 6. What changes in Monize

| Part | Change |
|---|---|
| Reading mail | `X-Forwarded-For` headers are read (`mail-text.util.ts`); `autoForwarderOf` (`imap/auto-forwarder.ts`) picks the forwarder. Both the poll and the archive import pass the mailbox login. |
| Test and editor | The profile's test (`dryRunReceipt`) returns `trade.autoForwardedBy`, and `ParserTestPanel` shows who forwarded the email; when the tested profile has a rule with `forwardedBy` and none was found, it says so and lists the possible causes. The editor suggests the distinct `autoForwardedBy` values of the stored emails it already loaded in each rule's "Forwarded by" box (a `datalist`; no extra request). |
| Storage | `email_receipts.auto_forwarded_by VARCHAR(320)`, nullable, with migration `20261219141410_email_receipt_auto_forwarder.sql` and `schema.sql`. It is not `forwarded_by`, which names who forwarded a message by hand and replaces the sender. |
| Choosing the account | `resolveTradeAccount` takes the forwarder and returns `ignored`. The live pipeline, the profile test and the preview all go through `readTradeEmail` / `parseTradeLinesTraced`, so they share the one check. |
| Validation | `ReceiptTradeAccountRule` gains `forwardedBy` and `ignore`; `accountId` is optional. `collectParserAccountIds` skips ignore rules. |
| Pipeline | `trade_rule_ignored` makes the email `ignored` and queues nothing; the preview reports the outcome `trade_rule_ignored`. |
| Profile editor | Each rule has a **Forwarded by** box (optional on an account rule, required on an ignore rule, and labelled so) and an **Ignore this email** choice in its account picker. The default account's hint says when it is used, and a note appears when a default is set but a rule has an address, so it is never used. A rule the form cannot hold stays in the JSON editor. |
| Email details | The email dialog shows `autoForwardedBy` under **Forwarded by** when nobody forwarded it by hand; the Emails search also looks in it. |
| Review inbox | A request raised for an email shows `autoForwardedBy` ("automatically forwarded by ..."). Only the inbox's REST view carries it: the shared view of the assistant's and MCP's `ai_review_requests` tool is not changed. |
| Help and AI | The website help and the AI profile guide (`EMAIL_RECEIPT_PARSER_LANGUAGE_GUIDE`) describe the options, say the AI cannot see the forwarder, and tell it to keep existing addresses and ignore rules unchanged when it revises a profile. |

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

### Changes since the discussion

These go beyond the four choices above and are for the maintainer to confirm:

1. **The default account is never used once a rule has an address.** The
   discussion did not say what happens to the default; with two people on one
   profile it would be a guess between them (rule 5).
2. **An ignore rule needs an address.** Without one it would ignore everybody's
   copy of the trade (rule 9).
3. **Forwarding through more than one person is not supported.** More than one
   header, or more than two addresses in one, records no forwarder (rule 6).
4. **The AI is not told who forwarded an email.** People enter the addresses
   themselves and check the account on trades the AI read (section 5.1).

## 8. Test matrix

| Layer | What |
|---|---|
| Header (`auto-forwarder.spec.ts`, `mail-text.util.spec.ts`) | The first address of a header ending with the mailbox; a login with no `@` matches the header's mailbox address by the part before the `@`, and not a different name, and a login with a domain needs the whole address; more than one header, or more than two addresses in one, gives null; no header, a header for another mailbox, the mailbox alone, a first part that is no address, an address over the bound, a header whose last part is no address, and no mailbox login give null; a folded header out of a raw message |
| Account choice (`parse-trade.spec.ts`, `trade-reading.spec.ts`) | Examples 1 to 5 by forwarder; another person's rule skipped before its currency; no default account once any rule names a forwarder, and the default kept when none does; the forwarder kept through the second read that looks the currency up; an ignore rule reads as ignored without any other field; the same nickname in both copies, one account and one ignore |
| Validator (`parse-trade.spec.ts`) | `forwardedBy` kept in lower case; an ignore rule without an account; a malformed forwarder, an account with ignore, `ignore: false`, neither account nor ignore, and an ignore rule without a forwarder are refused with their codes |
| Test, preview and dry run (`receipt-dry-run.spec.ts`, `email-receipt-parser-preview.service.spec.ts`, `email-receipt-parser-tools.service.spec.ts`) | The stored forwarder reaches the account rules; the dry run reports the forwarder (or null), and the Test panel shows it, or says none was found when a rule has an address (`ParserTestPanel.test.tsx`); the "Forwarded by" box suggests forwarders seen on stored emails (`TradeAccountRulesFields.test.tsx`); the preview outcome `trade_rule_ignored`; the assistant's test tool reads the forwarder |
| Storage and search (`email-receipt-import.service.spec.ts`, `receipt-filter.spec.ts`, `email-receipts.service.spec.ts`) | The archive import records the forwarder for the mailbox's login; the sender search looks in `auto_forwarded_by`; the list and the details carry it |
| Review inbox (`ai-review-work.service.spec.ts`, `AiReviewRow.test.tsx`) | The inbox request names the automatic forwarder |
| Pipeline (`email-receipt-trade.service.spec.ts`) | An ignore rule gives `ignored` / `trade_rule_ignored`, queues nothing and sets no auto-apply |
| Integration (`email-receipts-trade-forwarder.integration.spec.ts`) | Examples 1 to 17 through a real poll, pipeline and review card on a PostgreSQL that enforces row-level security, the same nickname in both copies (one proposal and one ignored email, in either order), an automatic post only with the mailbox switch on, and **Restore ignored** before and after a rule changes |
| Editor (`receipt-parser-form.test.ts`, `TradeAccountRulesFields.test.tsx`) | Both fields load and save without loss; a rule the form cannot hold stays in JSON; the picker offers **Ignore this email**; the box keeps what is typed and is not called optional on an ignore rule; an ignore rule with no address shows its error; the default account's hint, and its note when a rule has an address |
| Screens (`EmailReceiptDetailDialog.test.tsx`, `WizardPreviewTables.test.tsx`, `ParserProblems.test.tsx`) | **Forwarded by** shows the forwarder; the preview explains an ignored email; the new problem codes read in the form's words |

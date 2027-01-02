# Email Receipts

Monize can read **order confirmations from a mailbox** and turn them into itemized transactions: it finds the bank transaction the email belongs to, fills in the line items, and shows you what it proposes before anything changes.

A bank row says how much and when, not what you bought. An order email says both, so a single Amazon.ca charge can become a split with one line for each thing you bought, each with its own category, and the order number in the description.

This page covers the **Email Receipts** hub (its tabs, the emails it has read, the profiles that read them and the proposals waiting for you), then **connecting the mailbox** -- a Gmail account above all, since Google's rules decide how you should connect, then Microsoft 365 and any other IMAP server -- and what to do when the connection fails.

---

## How It Works

- **Where it lives.** **Email Receipts** is under **Tools** in the main menu, with five tabs: **Overview**, **Mailbox**, **Profiles**, **Emails** and **Deliveries**, where the packages the shipping emails track are listed (see [Delivery tracking](deliveries.md#the-deliveries-tab)). The Settings page has an **Email Receipts** card that leads to it, and **Settings > Email Receipts** opens the **Mailbox** tab.
- **What it reads.** Order confirmations are read from a dedicated mailbox over IMAP. Monize **only reads** it: it never changes, moves or deletes a message, and it opens the folder read-only. Old emails can also be uploaded as files (see [Importing Archived Emails](#importing-archived-emails)).
- **How often.** With *Read the mailbox automatically* on, the folder is read every 15 minutes. **Poll now** reads it on demand at any time.
- **Use a dedicated mailbox.** Every message in the folder is read, so it should hold nothing but order confirmations. With Gmail the natural "dedicated mailbox" is a **label**: create a filter that applies a label such as `Receipts` to the shops' confirmations, and point Monize at that label. Gmail labels appear to IMAP as folders (a nested label is written `Parent/Child`).
- **Forwarded emails count.** An email you forward from your main mailbox is read by its original sender and date, so forwarding the shops' confirmations to the dedicated mailbox works.
- **Who can use it.** The account owner only. A delegate sees neither the hub nor the mailbox settings. In demo mode, connecting a mailbox and writing profiles are turned off.
- **What it needs on the server.** `ENCRYPTION_KEY` must be set: a mailbox password or sign-in is stored encrypted, and cannot be saved without it.

### From Email to Transaction

Each email goes through the same steps:

1. **Read.** The **profile** for the email's sender reads the total, the line items, the order number and so on (see [Profiles](#profiles)). An email with no profile can still be read when it carries an order as structured data (schema.org markup that mail clients use for their order cards); many large shops include it. With **AI mode** set to **Automatic**, the AI can also help (see [Mailbox Settings](#mailbox-settings)).
2. **Match.** Monize looks for the bank transaction the email paid for: by the order number or a reference in the transaction's text, by the amount and the payee, or by the amount within a few days of the purchase.
3. **Propose.** It proposes a change to that transaction: a split with one line per item and a category for each, the payee and a description. The proposal waits in the [AI review inbox](#reviewing-and-approving-proposals).
4. **Approve.** Nothing changes in your register until you approve the proposal, unless you turned on **Apply proposals automatically** and the email met its strict conditions.

---

## The Email Receipts Hub

### Overview

![The Overview tab: the mailbox's state, four coloured counts, a donut of the stored emails by status and a bar per sender without a profile](images/email-receipts-overview.png)

The **Overview** tab sums up the state of things:

- **Mailbox**: a strip coloured by its state, green while it is **Polling**, red when its **Last poll failed** or it is **Not connected**, grey when **Polling is off**; with how it signs in and its last successful poll or last error.
- **Stored emails**, **Can be processed again**, **Proposals waiting** and **Approved profiles**: four counts, each with the way to act on it (**Open the emails**, **Review the proposals**, **Open the profiles**). The profiles count also says how many drafts wait for your approval.
- **Emails by status**: a donut of the stored emails, each status named beside its slice with its count and the total in the middle. The names are those of the Emails tab's filter. On a narrow screen the names move to a list under the donut.
- **Senders without a profile**: a bar per sender domain whose emails no profile reads, longest for the sender with the most emails, with **Create a profile**, which opens the [profile wizard](#creating-a-profile-with-the-wizard) for it.

Until a mailbox is connected, emails are stored and a profile is approved, the tab opens with **Get started with email receipts**: four steps (connect a mailbox, fetch the emails, create a profile for a sender, review the proposals), each with a link to where it is done.

### Emails

![The Emails tab: the search box, the state and sender filters, and the list of emails with the transaction each one matched and its state](images/email-receipts-emails.png)

The **Emails** tab lists every email Monize has read, newest first, with the transaction it matched and its **State**:

| State | Meaning |
|-------|---------|
| **Waiting to be read** | Stored, not processed yet |
| **No profile** | No profile reads this sender, and the email carries no structured order |
| **Could not be read** | Its profile found no total, no items, or items that do not add up |
| **No transaction found** | No bank transaction fits it (yet: the bank may post it later) |
| **Several transactions fit** | More than one transaction fits equally well; choose the right one |
| **Another request is open** | The transaction already has an open review request |
| **Waiting for approval** | A proposal waits in the review inbox |
| **Waiting for the AI** | The email was handed to the AI and its answer has not arrived |
| **Applied**, **Dismissed**, **Expired** | What became of its proposal |
| **Waiting for its repayment** | A purchase email waiting for the repayment that pays for it (see [Linked Profiles](#linked-profiles-buy-now-pay-later)) |
| **Tracking** | A shipping or order email Monize matched to a purchase, by its order number (**Ref #**), tracking number or sender; the row links to that purchase, and its package shows in the transaction (see [Delivery tracking](deliveries.md)). Monize links it on its own and the link stays until you remove the event or stop tracking the package. An order confirmation that is also an applied receipt shows **Applied** and **Tracking** side by side |
| **Ignored**, **Skipped** | Ignored by you or by its profile; skipped because it was too large or could not be decoded |

Above the list:

- **Search emails** by subject, sender or content (**Search in**), and by **From date** and **To date**.
- **Filter by state**, each state with its count (**In review** groups the emails with an open proposal).
- **Sender domain** narrows the list to one sender and its sub-domains.

Each row's actions depend on its state: **Approve** a proposal from here, **Choose transaction** for an email with none, **Prepare a profile with AI** or **Create profile** for a sender without one, **View** the email, and under **More actions**: **Reprocess**, **Recognize with AI**, **Ignore** and delete. A reprocessed email is read again with the profiles as they are now, and read again for a delivery: if it now matches a purchase (for example because you entered its order number in the transaction's **Ref #**), it shows as **Tracking**, linked to that purchase. Reprocess also brings back an email whose delivery event you removed or stopped tracking.

**Selecting emails.** Tick emails (or **Select all emails on this list**, then **Select all N matching this filter**) to act on many at once: **Reprocess**, **Restore ignored**, **Approve proposals**, **Ignore** or **Delete**. **Deselect by** takes emails out of a large selection by state, by sender, or by the day they arrived. Deleting a stored email does not touch the mailbox, and a later poll does not fetch it again.

#### An Email's Details

**View** opens the email: its sender, the day it arrived (and the day the shop sent it, for a forwarded email), its **State**, the **Profile** that read it (or **Structured data**), how the transaction was **Matched by**, and the transaction itself. **What the profile read** lists the order number, the items with their categories, and the total. The email can be shown as **HTML** (remote images are not loaded), as **Text**, or as the numbered **Lines** a profile's patterns are matched against. When several transactions fit, the dialog lists them under **Transactions that fit** with **Link to this transaction**.

**PDF attachments** says what became of the PDFs the email carries (an invoice, an order confirmation): attached to the transaction once you approve the proposal, waiting for the mailbox, attached, or why some were not. Monize keeps no copy of a PDF; it reads the email again from the mailbox after you approve and attaches each PDF to the transaction like a file you uploaded, so it is part of the transaction from then on (deleting the email or the mailbox does not remove it). In the transaction's attachments, such a PDF shows **From email:** and the subject, which opens the email here.

| What the email says | What to do |
|---------------------|------------|
| The transaction already holds as many attachments as it can | Remove one of its attachments (a transaction holds up to 10), then **Attach again**. |
| A file was over 10 MB, was not a PDF, or no longer matched the email | Download it from the email and attach it to the transaction by hand. |
| The email is no longer in the mailbox | Download the PDFs from the email wherever you kept it and attach them by hand, or put the email back in the folder and **Attach again**. |
| The mailbox could not be reached after several attempts | Check the mailbox's connection (the **Last error** on the **Mailbox** tab), then **Attach again**. |

Emails read before this feature, emails from **Import archived emails** and emails read while **Attach PDF receipts to the transaction after approval** is off are not attached. While that switch is off, nothing is attached at all, and an approved email says so instead of waiting. A trade confirmation's PDFs are not attached either: an investment transaction takes no attachment.

![An email's details: the Best Buy order read by its profile, matched by amount and payee to the bank transaction, with the items and the categories it proposes](images/email-receipts-email-detail.png)

#### Choosing the Transaction Yourself

For an email with no transaction, **Choose transaction** opens the email with a **Choose the transaction** section: your transactions between **From** and **To** (at first the days around the purchase), with a search by payee, description or amount. Click **Link** on the one the email paid for, or change the dates to look further, and Monize proposes the change for it as if it had found it itself.

![An order email no transaction matched, with the Choose the transaction section listing the transactions around its date, each with Link](images/email-receipts-choose-transaction.png)

#### Recognize With AI

**Recognize with AI** (or **Recognize as a trade with AI** for a brokerage email) hands one email to the AI assistant in the chat, with the transaction it should describe. The assistant's answer is a proposal you approve like any other. It needs an AI provider (see [AI](ai.md)); without one, the request waits in the review inbox for an agent such as an MCP client.

### Profiles

A **profile** tells Monize how to read the order confirmations of one sender: which emails it reads (the sender domains, and optionally words the subject must contain), the patterns that find the total, the items and the order number, the categories the items get, and how the bank transaction is found. Once approved, a profile runs on its own, without the AI.

![The Profiles tab: the wizard's list of sender domains without a profile, and the approved Best Buy profile](images/email-receipts-profiles.png)

The **Profiles** tab lists every profile with its **Status** (**Draft** or **Approved**, **Written by you** or **Drafted by AI**), its **Payee** and its actions: **Edit**, **Approve** (for a draft), **View JSON** and **Delete**. Deleting a profile keeps what it already read. After you approve or change a profile, Monize offers to process the stored emails of its senders again (**Process now**).

#### Creating a Profile With the Wizard

**Create a profile for a domain** lists the senders whose emails no approved profile reads; choose one (or **Create a profile** on the Overview) to start the wizard:

1. **Samples.** Click an email to read it and choose the transaction it paid for, then tick up to five emails to write the profile from. For a broker's emails, tick **These emails are brokerage trade confirmations**: they need no transaction.
2. **Generate.** **Send to AI**: the assistant reads the samples and their transactions and writes a draft profile. Not happy? Write what to change under **Requested Changes** and **Send note to AI**. Without an AI provider in Monize, the request waits in the review inbox for your AI agent, and the wizard says so.
3. **Preview and accept.** The draft is run over the samples and the other emails of the sender, read-only: for each, the transaction you expected, what the draft read, whether they agree, and the outcome. **Accept and process** approves the profile and reads the sender's stored emails with it.

![The profile wizard for IKEA, at its first step: the stored emails from the sender, each to be paired with the transaction it paid for](images/email-receipts-profile-wizard.png)

**Prepare a profile with AI** on the Emails tab does the same from emails you select there.

#### Writing or Editing a Profile

**Create a new profile manually**, or **Edit** on a profile, opens the editor:

- **Which emails it reads**: the **Name**, the **Payee** the transactions get, the **Sender domains** (a sub-domain of a listed domain also matches) and **Subject contains**.
- **Profile kind**: an order confirmation, or a brokerage trade confirmation (see [Trade Confirmations](#trade-confirmations)). **Matching emails** can also make a profile **ignore** or **delete** every email of a sender you never want to deal with.
- **Patterns**: **Order number patterns**, **Total patterns**, **Shipping**, **Discount** and **Fees patterns**, and the **Line items** (where the items start and stop, and the **Item patterns**). Each pattern is matched against one whole line of the email, ignoring case; `*` stands for any text and a name in braces, such as `{amount}`, captures a value. A profile can read the email's text or the lines of its HTML part (**Lines source**).
- **Categories**: a **Default category** for items no rule covers, the **Shipping category** and the **Fees category**, and rules that give a category to items whose name matches.
- **Matching**: the **Strategies, in the order tried** (order number, reference, amount and payee, amount and date), where to look for the order number or reference, the **Days before the purchase** and **Days after the purchase** a transaction may be dated, and the **Amount tolerance**.
- **Proposal**: a tag to add to the transactions the profile splits, and whether the AI may choose the category of items no rule matches.

**Form** and **JSON** at the top switch between the form and the profile's JSON definition (a definition that uses something the form cannot show opens as JSON).

**The email beside the form.** Choose a stored email under **The email as you write the profile** (on a wide screen it sits to the right of the form and stays in view as you scroll; on a narrow one it sits above the form, and **Hide the email** folds it away). As you type, the editor reads the email again with the profile as it is, saved or not, and marks what each pattern reads, for order receipts and trade profiles alike:

- The field you are editing is drawn in amber and scrolled into view; every other field's lines are tinted blue, with the value each one captured in a stronger fill.
- A labelled entry's label is underlined, each line item is tinted green (alternating, so two adjacent items stay apart), and the lines that start and stop the item section are outlined. **Subject contains** and **Sender domains** mark the subject and the sender.
- **HTML** shows the email as it was sent, with the marks drawn into it. **Text** shows the numbered lines the profile's patterns read (the text, or the lines of the HTML part when **Lines source** says so), so the numbers agree with the test panel's "Matched by" list. A line that a text-reading profile reads but the email's HTML does not hold is named under the email, and can be seen in **Text**.
- The chips above the email list what the profile read; choose one to find it in the email.
- The chips appear one by one as the profile is built: a part that is not finished yet (a pattern half typed, a trade with no amount or account yet) is left out of the reading, and every finished part is still read and marked. The status beside **HTML** and **Text** says when something was left out; what is wrong is listed when you save. Nothing is written.

The test panel tests the same email: **Test** shows what the profile read, line by line, and which transaction it would match.

**Save profile** can be pressed at any time. When the profile cannot be saved yet, a popup says so; **Show what to fix** closes it and moves to the problem. Something missing or wrong in the fields at the top (no name, no sender domain, an entry that is not a domain name, too many subject words, JSON that does not parse) is listed above the buttons, each field is outlined in red and the first one is focused; click an entry in the list to go to its field. Each one clears as it is fixed. A pattern or section the server refuses is listed under the form in red, and the field it names is outlined too; the chips for the parts that are valid stay shown above the email. Closing the editor with unsaved changes (**Cancel**, a click outside it, Escape or Back) asks first: **Discard** them, **Save** them, or **Cancel** to keep editing.

![The profile editor for Best Buy's order confirmations: the sender domain, the patterns for the order number, the total and the items, and the default category](images/email-receipts-profile-editor.png)

#### Linked Profiles (Buy Now, Pay Later)

When a purchase is paid later or in instalments, the shop's itemized email and the bank transaction are linked by a third email from the payment provider. A **purchase profile** stores the shop's email, and a **repayment profile** reads the provider's email and matches the bank transaction. When the repayment arrives, its transaction is split into every item of the purchases it pays, spread proportionally over the instalments; a purchase email that arrives later updates the proposal. Linked proposals always wait for your approval. To draft both profiles, select up to five emails from each sender together on the Emails tab and choose **Prepare a profile with AI**.

#### Trade Confirmations

A **trade profile** reads a broker's "order filled" email and proposes the investment transaction it reports: a buy, a sell, a cash dividend or a reinvested dividend, with the symbol, the number of shares, the total or price, the commission, the date and the account. Accounts the broker prints alike (a CAD and a USD account) are told apart by currency. The symbol must be one of your active securities: `XCNS` also finds `XCNS.TO`, and a dash, underscore, colon or dot in a symbol counts as the same separator (`ETHX.B`, `ETHX_B` and `ETHX:B` all find `ETHX-B` and `ETHX-B.TO`). If you have securities that differ only by that separator, the currency in the email chooses between them; when it cannot, nothing is proposed until you rename one and reprocess the email. Check the security before you approve: a broker's `ABC.PA` (an exchange ending) also finds your `ABC-PA` (a preferred share) if that is the only one you have. With **Apply proposals automatically** on, such a trade can be booked without you seeing it. A trade already in your ledger is not proposed again, and one that pays a scheduled investment transaction posts that occurrence.

When two people's broker emails reach one mailbox and print the same account name (both "RRSP"), each account rule can also be limited to one person with **Forwarded by**: type the whole email address of the Gmail account that forwards the broker's emails to the mailbox. Upper and lower case do not matter. The rule then applies only to emails that address forwarded; a rule with no address applies to any email. Monize tries the rules in order. If a rule names a different forwarder, Monize skips it and tries the next rule. If no rule fits, the email waits for you. Once any rule of a profile has a **Forwarded by** address, the profile's default account is never used, because it would be a guess between two people. Leave the default account blank in such a profile. This relies on the header that Gmail's automatic forwarding adds, so it does not work for an email someone forwards by hand, or for other mail services that do not add it, and it applies only to emails received after the feature was added. Emails already in the mailbox have no forwarder recorded. The header must name the mailbox as you log in to it: if your mailbox username is a whole address, the header must give that whole address. If it is a name with no domain (Gmail accepts "monizemorley" for sign-in), Monize compares only the part before the @, so "monizemorley@gmail.com" matches. Monize does not treat dots, "+" tags or googlemail.com as aliases. A malformed address at either end of the header leaves the forwarder unknown. Forwarding through more than one person is not supported: Monize records no forwarder and chooses no account for such an email (a rule with no **Forwarded by** address still applies to it, as to any email), so have everyone forward straight to the mailbox. The email's details show who forwarded it, and so does each request in the AI review inbox. When you type an address in **Forwarded by**, the addresses already seen on your stored emails are suggested. **Test against a stored email** also says who automatically forwarded the email it read, and, when a rule of the profile has a **Forwarded by** address, says if no forwarder was found, which tells you whether a rule did not fit or the email had no forwarder at all.

Wealthsimple's buy and sell emails also print an **Account nickname** line. Dividend emails do not print it. Put the nickname pattern first and the account pattern second in the profile's account patterns (the first one that reads something wins). **Give every nickname rule a Forwarded by address too.** A nickname rule with no address accepts both people's copies of a trade, so your ignore rule is never reached: both copies are proposed, and approving both books the trade twice. If the nickname is only "RRSP", one rule with no address would also put both people's trades in one account. For a nickname that both people's emails print, make one rule with the first person's address and the account, and one rule with the second person's address and **Ignore this email**. Before you rely on it, compare a real trade email from each person: the nickname may be missing from one of them, or be the same in both. An email with no nickname line is read by its account text, so it needs rules for that text too.

For an account that emails both people about every transaction (a spousal account), choose **Ignore this email** instead of an account in the rule for the second person, and give that rule that person's address: an ignore rule without one would ignore everybody's copy, so Monize refuses it. Their copy is then listed on the Emails tab as ignored, with the reason, and proposes nothing, while the first person's copy proposes the trade. The profile test and preview show that the rule ignored the email. If the rule also specifies a currency, Monize checks the currency even when other trade details are missing. Two separate, identical trades are still two trades, because only emails an ignore rule names are dropped. Check a real trade email of the shared account from each person first: if they print only "RRSP", the rules above book each copy to its own person's account and nothing is ignored. If the other person's forwarding stops, your copies stay ignored and nothing warns you that the trade was never proposed.

To read an ignored email again, change or remove the rule, select the email and choose **Restore ignored**. With the rule unchanged it is ignored again. The single **Reprocess** action is not offered for an ignored email, and **Process now** skips it. Adding the rules does not clean up proposals that already wait: if both copies of a trade were proposed, dismiss the extra one before you approve the other, or the trade is booked twice.

If the mailbox is also one person's own Gmail, that person's emails arrive with no forwarding header, so they need a rule with no address, and that rule also takes any other person's email whose header is missing.

The AI cannot see who forwarded an email, so it cannot fill in **Forwarded by**: type the addresses yourself. When the AI revises a profile it is told to keep your addresses and ignore rules as they are, but check the rules after any revision. The AI review inbox shows who forwarded an email, but the chat opened by **Recognize as a trade with AI** does not, so check the account of every trade the AI read before you approve it.

A trade is applied without asking only when **Apply proposals automatically** is on and the price agrees with the shares and the total.

### Reviewing and Approving Proposals

Every proposal waits in the **AI review inbox** (**AI > AI Review Inbox**, or **Review the proposals** on the Overview); the **Email receipts** filter shows only these. Each request names the email it came from (**View email receipts** opens it) and the transaction it would change, and its **Apply this transaction edit?** card lists the result: the account, amount, date and payee, the split lines with their categories, the new description (the old one followed by the profile's name and the items) and the order number as **Ref #**. A proposal on a reconciled transaction says so.

- **Approve** rewrites the transaction as shown. **Approve** on the Emails tab does the same.
- **Dismiss** leaves the transaction as it is.
- **Approve selected** and **Approve all shown** apply several proposals at once; each is checked against its transaction as it is now, and one that no longer fits is skipped and reported.

Proposals that nobody approves expire after 30 days.

![The AI review inbox filtered to email receipts: the Best Buy proposal splits the purchase into the headphones and the case, with Dismiss and Approve](images/email-receipts-review-inbox.png)

The **Email receipts** row of [Settings > Notifications](settings-and-security.md#notifications) tells you when emails need a profile or a fix, and the **AI review proposals** row when proposals are waiting or about to expire.

### Importing Archived Emails

The **Mailbox** tab's **Import archived emails** reads exported emails: `.eml`, `.mbox`, `.msg` or `.zip` files, several at once. A file keeps the shop's own sender and purchase date, unlike an email forwarded later, so it is the way to read old order confirmations. **How to export emails from your provider** explains how to get them out of Gmail (Google Takeout for a label, or one email at a time), Outlook, Apple Mail and other providers (Thunderbird with ImportExportTools NG). A Google Takeout `.zip` can be uploaded as it is. The import needs a mailbox to be set up, stores each email once (importing the same file again adds nothing) and processes them straight away.

![The Import archived emails card with its guide to exporting emails from Gmail, Outlook, Apple Mail and other providers](images/email-receipts-import.png)

---

## Gmail: Choosing How to Connect

There are two ways to connect a Gmail mailbox, and Google's policies -- not Monize -- decide which one fits you. IMAP has no narrower Google scope than `https://mail.google.com/`, which Google classes as **restricted**: an app that asks for it must either be verified by Google (an annual, paid security assessment) or live with the limits Google puts on unverified apps.

| Path | What you need | Limits | Best for |
|------|---------------|--------|----------|
| **A. App password** through the manual IMAP form | A personal Google account with **2-Step Verification** on | Not available for Google Workspace ("work, school or organization") accounts, accounts in Advanced Protection, or accounts whose 2-Step Verification uses security keys only | **Personal Gmail. Start here.** No Google Cloud project, nothing to verify, no expiry. |
| **B. Connect with Google**, audience *External*, status *Testing* | A Google Cloud project with an OAuth client (set up by the administrator) | Only the **test users** listed on the project (up to 100) can connect, and every grant **expires after 7 days** -- the mailbox then stops and asks to be reconnected | Trying the feature out, or a tiny group that accepts a weekly Reconnect |
| **C. Connect with Google**, audience *Internal* | A **Google Workspace** organisation, with the Cloud project inside it | Only accounts in that Workspace domain can connect | A family or business on Google Workspace. No verification, no 7-day expiry. |
| **D. Connect with Google**, *External*, *In production* | Google's restricted-scope verification (about 6 weeks) **plus** a CASA Tier 2 security assessment by a Google-authorised lab, repeated every year, costing hundreds to thousands of dollars | None after verification | Not realistic for a self-hosted deployment. Monize does not offer this. |

![The Mailbox tab on a server with Google and Microsoft sign-in set up: Connect with Google and Connect with Microsoft above the manual IMAP form](images/email-receipts-connect-buttons.png)

Both Google paths give Monize the same access: a scope that *could* write to the mailbox. Monize still opens the folder read-only and exposes no write operation, so the mailbox is never changed.

---

## Gmail with an App Password

An app password is a 16-character passcode that lets one app sign in to your Google account without your real password. It is the simplest way to connect a personal Gmail account.

### 1. Create the app password in Google

1. Turn on **2-Step Verification** for the Google account if it is not already on (Google Account > Security). App passwords exist only on accounts with 2-Step Verification.
2. Open [myaccount.google.com/apppasswords](https://myaccount.google.com/apppasswords), give the password a name such as `Monize receipts` and click **Create**.
3. Copy the 16 characters shown. Google shows them once; spaces are ignored.

> **Advanced Protection:** app passwords are not available on an account enrolled in Google's [Advanced Protection Program](https://landing.google.com/advancedprotection/), and enrolling later revokes any app password already created, so a mailbox saved with one stops working. Use a separate Gmail account for receipts instead.

If the page says app passwords are not available, the account is a Workspace account, is in Advanced Protection, or uses security keys only. Those accounts connect with Google instead (see below) or, for Workspace, ask the administrator for the Internal path.

### 2. Enter the mailbox in Monize

1. Go to **Tools > Email Receipts** and open the **Mailbox** tab.
2. In the manual form, fill in:

| Field | Value |
|-------|-------|
| **IMAP server** | `imap.gmail.com` |
| **Port** | `993` |
| **Connection security** | **TLS (usually port 993)** |
| **User name** | the full Gmail address |
| **Password** | the 16-character app password |
| **Folder** | `INBOX`, or the label you dedicated to receipts (a nested label is `Parent/Child`) |

3. Click **Test connection**. Monize logs in and reports *"The connection works. The folder holds N messages."* or the error the server returned.
4. Click **Save mailbox**.

Once saved, the password is never shown again. Editing the mailbox with the password left blank keeps the stored one.

---

## Connect with Google (OAuth)

With this path the user never types a password into Monize: they sign in at Google, approve the access, and Monize stores a refresh token (encrypted with `ENCRYPTION_KEY`) that it trades for a short-lived access token every time it reads the mailbox. The IMAP host is always Google's own `imap.gmail.com:993`; the user does not choose a host or port.

The **Connect with Google** button appears only after the administrator has registered an OAuth client and set both of its environment variables. One client serves every user of the deployment.

> [!NOTE]
> **Monize for Windows and macOS:** **Connect with Google** and **Connect with Microsoft** are not available, because they need those server settings. Use [Gmail with an app password](#gmail-with-an-app-password) or [any other IMAP server](#any-other-imap-server).

### For the administrator

Decide the **audience** first, using the table above: **Internal** if your deployment belongs to a Google Workspace organisation and everyone who will connect is in it; otherwise **External**, which stays in **Testing** with its 7-day expiry.

1. Sign in to the [Google Cloud console](https://console.cloud.google.com/) and create a project (or pick one). No billing account is needed, and no API has to be enabled: IMAP sign-in uses only the OAuth scope.
2. Open **Google Auth Platform** (the former "OAuth consent screen"; search for it in the console).
   - **Branding**: give the app a name such as `Monize` and a support email. Add your deployment's domain under *Authorized domains* if the console asks for one.
   - **Audience**: choose **Internal** or **External**. For External, add every Google account that will connect under **Test users** (up to 100). Leave the publishing status on **Testing**.
   - **Data Access**: click **Add or remove scopes** and add `https://mail.google.com/` (it is listed under *Gmail API* or can be pasted manually), plus `openid` and `.../auth/userinfo.email`. Save.
3. Open **Clients** > **Create client**. Application type **Web application**, any name, and under **Authorized redirect URIs** add exactly:

```
https://your-monize-host/settings/email-receipts/oauth-callback
```

   That is `PUBLIC_APP_URL` (no trailing slash) followed by `/settings/email-receipts/oauth-callback`. It must match character for character.

4. Copy the **Client ID** and **Client secret** into the backend environment:

```bash
PUBLIC_APP_URL=https://your-monize-host
ENCRYPTION_KEY=...                     # already required for other secrets
EMAIL_RECEIPTS_GOOGLE_CLIENT_ID=1234567890-abc.apps.googleusercontent.com
EMAIL_RECEIPTS_GOOGLE_CLIENT_SECRET=GOCSPX-...
```

5. Restart the backend. The **Mailbox** tab now shows **Connect with Google** under **Connect an account**, above the manual form. A provider with only one of the two variables set is not offered at all.

What Monize sends and stores: the authorization request asks for `https://mail.google.com/ openid email` with `access_type=offline` and `prompt=consent`, so Google returns a refresh token on every connection. The login name is the email address from the ID token. The refresh token is the only credential kept, encrypted; the access token lives in memory for one poll.

### For the user

1. Go to the **Mailbox** tab of **Tools > Email Receipts** and click **Connect with Google**.
2. Choose the Google account. On an External client in Testing, Google warns *"Google hasn't verified this app"*: click **Continue** (this is expected; the administrator's project is unverified by design). An account that is not on the test-user list is refused here.
3. Approve the access Google lists. The browser returns to Monize's *Connecting the mailbox* page, then to the settings with **Connected to Google as you@gmail.com.**
4. Set the **Folder** to read (`INBOX` or your receipts label), turn on **Read the mailbox automatically**, choose the **AI mode**, and click **Save settings**. See [Mailbox Settings](#mailbox-settings).
5. Click **Poll now** to read the folder straight away and follow *View the saved emails*.

![The Mailbox tab of a mailbox connected with Google: "Connected to Google as ...", Reconnect and Disconnect, and the mailbox settings below](images/email-receipts-oauth-connected.png)

### Reconnect, Disconnect and revoking

- **Reconnect** runs the Google sign-in again and replaces the stored token. Use it when the panel says *"The connection to Google is not active, so the mailbox is not being read. Connect again to resume."* -- on an External/Testing client that happens every 7 days.
- **Disconnect** deletes Monize's stored token and stops reading the mailbox. Emails already stored are kept.
- Disconnecting does **not** withdraw the permission you granted. To do that, remove Monize on [Google account permissions](https://myaccount.google.com/permissions); the panel links there. Revoking at Google without disconnecting in Monize is fine too: the next poll records *"The mailbox's sign-in was revoked or has expired"* and stops until you reconnect.

---

## Microsoft 365

Microsoft 365 works the same way as Google: the administrator registers one app, and users click **Connect with Microsoft**.

1. In the [Microsoft Entra admin center](https://entra.microsoft.com/), open **App registrations > New registration**. Platform **Web**, redirect URI `${PUBLIC_APP_URL}/settings/email-receipts/oauth-callback`.
2. Under **Certificates & secrets**, create a client secret and copy its value.
3. Under **API permissions**, add the **delegated** permission `IMAP.AccessAsUser.All` (Office 365 Exchange Online) plus the OpenID permissions `openid`, `email` and `offline_access`. An organisation may still need to enable IMAP for the mailbox and allow users to consent to the app.
4. Set the environment:

```bash
EMAIL_RECEIPTS_MICROSOFT_CLIENT_ID=...
EMAIL_RECEIPTS_MICROSOFT_CLIENT_SECRET=...
EMAIL_RECEIPTS_MICROSOFT_TENANT=common   # optional, default shown
```

`EMAIL_RECEIPTS_MICROSOFT_TENANT` decides who may sign in: `common` (work, school and personal accounts), `organizations`, `consumers`, or one tenant's GUID or domain. A value that is not a valid tenant disables Microsoft sign-in and logs a warning. The IMAP host is fixed to `outlook.office365.com:993`.

---

## Any Other IMAP Server

The manual form takes any IMAP server: host, port, **TLS** (usually 993) or **STARTTLS** (usually 143), user name and password. Most providers require an **app password** rather than the account password. The server's certificate is always verified; there is no "accept any certificate" switch.

Two server-side rules apply to the host:

- **Private addresses.** A host that is a private, loopback or link-local address (`localhost`, `192.168.x.x`, a container name, `.local`, `.internal`) can be used only by an **administrator**, unless the operator lists it in `EMAIL_RECEIPTS_PRIVATE_HOST_ALLOWLIST` (for example `mail.lan:993,192.168.1.30:993`). The check runs when the mailbox is saved and again on every connection.
- **How much one poll reads.** `EMAIL_RECEIPTS_MAX_MESSAGES_PER_POLL` (default 50) caps the messages read per poll; the rest wait for the next one. `EMAIL_RECEIPTS_MAX_MESSAGE_BYTES` (default 2,000,000) is the largest message downloaded; a larger one is recorded as skipped and never fetched.

---

## Mailbox Settings

The **Mailbox** tab holds the connection and these settings. They are the same for a password mailbox and a connected one.

![The Mailbox tab of a password mailbox: the dedicated-mailbox warning, the poll status, then the IMAP server, port, security, user name, folder, automatic reading and AI mode](images/email-receipts-mailbox.png)

| Setting | What it does |
|---------|--------------|
| **Folder** | The folder to read. It is opened read-only. Changing it starts reading the new folder from the beginning. |
| **Read the mailbox automatically** | When on, Monize reads the mailbox every 15 minutes. Turning it off does not disconnect the mailbox, and **Poll now** reads it whether this is on or off. |
| **AI mode** | **Off**: the poll never calls the AI for receipts. **On demand**: the poll never calls the AI, but you can ask the assistant yourself with **Recognize with AI** or **Prepare a profile with AI**. **Automatic**: the poll asks the AI about a matched receipt that no approved profile could read completely, and drafts a profile for a sender that has none. Every AI answer is a proposal you approve. |
| **Apply proposals automatically** | Off by default. A proposal whose item categories the AI chose always waits for your approval. A proposal is applied without asking only when an approved profile read the whole email, the transaction was found by an order number or reference, or by exact amount and payee with a single candidate, and the proposal adds up to the cent. A trade confirmation is booked without asking only when its approved trade profile read the whole trade, the price agrees with the shares and the total, and your ledger does not already hold the trade. Everything else waits for your approval. |
| **Count profile proposals toward the daily AI limit** | On by default. Turn it off when a large batch of stored emails would otherwise use up the daily limit of AI-proposed changes. Every proposal still waits for your approval. |
| **Attach PDF receipts to the transaction after approval** | On by default. Once you approve an email's proposal, the PDFs it carries are read again from the mailbox and attached to the transaction (see [An Email's Details](#an-emails-details)). Only emails read while this is on are attached. |

The status block shows the **Last poll**, the **Last successful poll** and the **Last error**, and offers **Poll now** and **Delete mailbox**. **Poll now** reports how many emails it saved, skipped and processed, with *View the saved emails*. Deleting the mailbox removes the settings and every stored email from Monize; the emails in the mailbox itself are not touched.

---

## Troubleshooting

| Message | What it means |
|---------|---------------|
| No **Connect with Google** button, only the manual form | The server has not set both `EMAIL_RECEIPTS_GOOGLE_CLIENT_ID` and `EMAIL_RECEIPTS_GOOGLE_CLIENT_SECRET`, or was not restarted after setting them. |
| *"Sign-in with this provider is not set up on this server."* | Same cause, reached by an old page or a stale link. Ask the administrator. |
| Google: **Error 400: redirect_uri_mismatch** | The redirect URI registered on the client does not equal `PUBLIC_APP_URL` + `/settings/email-receipts/oauth-callback`. Check the scheme (`https`), the host, the port, and that `PUBLIC_APP_URL` has no trailing slash. |
| Google: **Error 403: access_denied** or *"has not completed the Google verification process"* | The client is External in Testing and this account is not on its **Test users** list; or the client is Internal and the account is outside the Workspace domain. |
| *"Google hasn't verified this app"* | Expected for an unverified (Testing) client. Click **Continue**. |
| *"The provider did not grant lasting access. Remove this app's access in your account's security settings and connect again."* | Google returned no refresh token. Remove Monize on [Google account permissions](https://myaccount.google.com/permissions) and click **Connect with Google** again. |
| *"The mailbox's sign-in was revoked or has expired. Connect the mailbox again in the mailbox settings."* | On an External/Testing client this is the 7-day expiry; otherwise the grant was revoked or the account password changed. Click **Reconnect**. To stop it recurring, move to the Internal audience or to an app password. |
| *"This sign-in link is not valid any more. Start connecting the mailbox again."* | The sign-in took too long or the callback was opened twice. Start again from the settings. |
| *"The provider did not accept the sign-in, so the mailbox was not connected."* | The code exchange failed, most often a wrong client secret or a secret that has expired. The administrator should check the client's credentials. |
| *"This server has no encryption key configured, so a mailbox sign-in cannot be stored."* | The deployment has no `ENCRYPTION_KEY`. Nothing can be saved until the administrator sets one. |
| *"The stored sign-in cannot be read on this server. Connect the mailbox again in the mailbox settings."* | The token was stored under a different `ENCRYPTION_KEY`, typically after a restore onto another instance. Reconnect. |
| Test connection: *"Application-specific password required"* or *"Invalid credentials"* | The account password was used instead of an app password, or the account cannot have one (Workspace, Advanced Protection, security keys only). Create an app password, or use **Connect with Google**. |
| *"This mail server address is a private or local network address..."* | A non-administrator entered a private host. Only an administrator can use one, unless the operator allows it in `EMAIL_RECEIPTS_PRIVATE_HOST_ALLOWLIST`. |
| Connected, but the folder reads 0 messages | The **Folder** does not match: Gmail labels are case-sensitive, and a nested label is `Parent/Child`. **Test connection** on the manual form reports the count; on a connected mailbox use **Poll now**. |

---

## Related

- [Settings and Security](settings-and-security.md) -- the Settings page, the Email Receipts card and the notification settings
- [Getting Started](getting-started.md) -- the `.env.example` sections, including *Email receipts*
- [AI](ai.md) -- the AI providers the **AI mode** setting can use, and the AI review inbox
- [Tags](tags.md#tags-and-rules) -- rules, which can also send a transaction for an AI review

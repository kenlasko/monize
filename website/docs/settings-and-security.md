# Settings and Security

Monize provides comprehensive security features and configurable user preferences.

---

## User Settings

Click **Settings** (the gear icon with your first name, in the top-right corner) to configure your preferences. The Settings page uses a sidebar navigation on desktop (or a section picker on mobile) to organize sections, making it easy to jump directly to the area you need. Some entries in the sidebar open a page of their own; the rest scroll to their section.

![The Settings page, with the section sidebar on the left](images/settings-overview.png)

### Settings Sections

| Section | What it covers |
|---------|----------------|
| **Profile** | Your name and email address (see [Profile](#profile)) |
| **Preferences** | Language, appearance, dates and numbers, investments, transactions, default views, application behaviour (see [Preferences](#preferences)) |
| **Notifications** | Email, browser push, per-notification delivery and cooldown (see [Notifications](#notifications)) |
| **Security** | Password, two-factor authentication, backup codes, trusted devices |
| **Connected Apps** | Apps you allowed on the OAuth consent screen, each with **Revoke** (see [Connected Apps](#connected-apps)) |
| **Shared Access** | Delegated users (see [Shared Access](shared-access.md)) |
| **Emergency Access** | Dead-man's switch for trusted contacts (see [Emergency Access](emergency-access.md)) |
| **API Access** | Personal access tokens and the MCP server URL (see [Personal Access Tokens](#personal-access-tokens-pats)) |
| **AI Settings** | AI providers, the floating chat bubble, AI trivia, and usage (see [AI](ai.md)) |
| **Bank Sync** | Import booked transactions straight from your bank (see [Bank Sync](#bank-sync)) |
| **Email Receipts** | A mailbox for order confirmations and the profiles that read them (see [Email Receipts](email-receipts.md)) |
| **Payee Lookup** | Where a payee's contact details come from (see [Payee Lookup](#payee-lookup)) |
| **Documents** | Every file you have uploaded, with where it is stored and what it is attached to (see [Documents](#documents)) |
| **Backup & Restore** | Your own manual export and restore (see [Backup and Restore](backup-and-restore.md)). Scheduled backups are configured by an administrator on [Admin > Backups](#automatic-backups-admin) |
| **Help & Support** | Documentation links and the support backup (see [Help and Support](#help-and-support)) |
| **Guided Tours** | Every walkthrough Monize offers (see [Guided Tours](#guided-tours)) |
| **About** | Version, update status, release notes, licence (see [About](#about)) |
| **Danger Zone** | Delete data or delete your account (see [Danger Zone](#danger-zone)) |

> **Delegates:** While you are acting as a delegate for someone else, the Settings page shows only the **Security** section, which manages *your own* password and 2FA. Every other section would reflect or alter the account owner's settings, so it is hidden. See [Shared Access](shared-access.md).

> **Demo mode:** On a demo instance, profile editing, password changes, two-factor authentication and account deletion are disabled, and the sections for them are hidden. The language, theme, UI style and colour theme you pick apply only to your own browser; other changes are shared with everyone using the demo until its daily reset.

### Profile

The **Profile** section holds your **First Name**, **Last Name** and **Email**. Click **Save Profile** to keep a change.

![The Profile section](images/settings-profile.png)

Changing your email address asks for your **Current Password** as well. When the server can send email, the change does not take effect straight away: Monize sends a confirmation link to the new address (and a notice to the old one), and the section shows *"A confirmation link was sent to ... Your email address changes once you follow it."* Follow the link, then sign in again with the new address. A newer request replaces a pending one, so only the latest link works, and changing or resetting your password cancels it. On a server without email, the change applies as soon as you save.

### Preferences

Preferences are grouped into seven blocks. **They save as you change them** -- there is no Save button; each change is written immediately and confirmed with a toast.

![The Preferences section](images/settings-preferences.png)

#### Language & Region

| Setting | Description |
|---------|-------------|
| **Language** | The display language for the Monize interface (see [Language](#language)) |
| **Default Currency** | Primary currency for reporting and dashboard totals |

#### Appearance

| Setting | Description |
|---------|-------------|
| **Theme** | System (follow device setting), Light, or Dark |
| **UI style** | The shape of the interface: Standard, Folio, Pebble or MS Money (see [Theme and Colour Theme](#theme-and-colour-theme)) |
| **Colour theme** | The palette used within your light/dark mode (see [Theme and Colour Theme](#theme-and-colour-theme)) |

#### Dates & Numbers

| Setting | Description |
|---------|-------------|
| **Date Format** | How dates are displayed throughout the application |
| **Number Format** | Decimal and thousands separators: English (US), English (UK), German, French, or **Use browser locale** to follow the browser |
| **Timezone** | Preferred timezone, used for backups and for dating downloaded files. **Use browser timezone** follows the device. |
| **Week starts on** | First day of the week for calendars and weekly views |
| **Tax year starts on** | The month and day your tax year begins, used by the [Tax Summary](reports.md#tax-summary) report. Keep 1 January for a calendar tax year; a UK tax year starts on 6 April. The day list offers only the days the chosen month has; 29 February counts as 28 February in a year without one |
| **Show Create Date in transaction forms** | Displays the date and time a transaction was originally created. This is separate from the transaction date and helps you tell when an entry was actually added to Monize. |
| **Time Format** | 24-hour (14:30) or 12-hour (2:30 PM) |

#### Investments

| Setting | Description |
|---------|-------------|
| **Default Stock Quote Provider** | Yahoo Finance or MSN Money, used when a security has no provider override. If the chosen provider fails, Monize automatically tries the other. MSN does not provide intraday data, so the 1D / 1W / 1M ranges on the Portfolio Value Over Time chart are unavailable for MSN-tracked holdings, and MSN requires `MSN_API_KEY` to be configured on the server (the setting warns you when it is missing). |
| **Preferred Exchanges** | Up to 3 stock exchanges in priority order for security lookups (see [below](#preferred-exchanges)) |

#### Transactions

| Setting | Description |
|---------|-------------|
| **Recent transactions in quick-fill** | Number of entries shown in the history button popover next to the Payee field on transaction forms (3, 5, 10, 15, or 20; default 5). See [Quick Fill from Recent Transactions](transactions.md#quick-fill-from-recent-transactions). |
| **Lock reconciled transactions** | While off, Monize warns you before an edit that would change a reconciled transaction's date or amount, then lets it through. While on, reconciled transactions cannot be edited, deleted or unreconciled at all -- turn it off again to make a correction. |

#### Default Views

How tables and pages first look in a browser that has no view settings of its own -- a new device, or a private window. A change you make on a page itself (say, the density of the register) is remembered by that browser and takes priority over these defaults.

| Setting | Description |
|---------|-------------|
| **Row density** | Normal, Compact or Dense rows in the registers |
| **Hide the year in register dates** | Shows dates without the year in the transaction register |
| **Start with the chart on the Transactions page collapsed** | Opens the Transactions page with its chart folded away |
| **Start with the account, payee and category info collapsed** | Opens a filtered register with the account, payee or category panel folded away |
| **Default Account View** | What clicking an account on the Accounts page or in Favourite Accounts on the dashboard opens: **Show its transactions** (the register) or **Show its dashboard** |
| **Columns shown** | One checkbox per optional column of the **Transactions**, **Investment holdings** and **Investment transactions** tables. Clear a box to hide that column by default; a table's own **Columns** menu changes it in that browser only. |

**Use these defaults in this browser** clears the view settings the current browser has saved, so the defaults above take effect there too.

#### Mobile Navigation

The tabs on the bar at the bottom of a phone or tablet. Choose up to three (**Tab 1** to **Tab 3**, Home, Transactions and Accounts by default); set one to **None** to remove it, and the tabs after it move up to fill the gap. The **+** button and **More** are always on the bar, and everything you leave off it stays under **More**. The choice follows your account to every device.

**The + button opens** chooses what the **+** button does where it starts a new transaction: **Quick Add** (the default) or the **New Transaction form**. It applies on the Transactions page, and on any page whose **+** has no action of its own, where it takes you to the Transactions page and opens your choice. A page whose **+** does something else, such as adding a bill, is unchanged. Quick Add has a **Full Form** button for the entries it cannot save. See [Quick Add](transactions.md#quick-add).

#### Application

| Setting | Description |
|---------|-------------|
| **Map provider for addresses** | Which map service opens when you click an address in a desktop browser: Automatic (OpenStreetMap), Apple Maps, Bing Maps, Google Maps, OpenStreetMap, or Waze. Phones and tablets always open their own map app whatever you choose here. |
| **Show What's New after an upgrade** | Shows a summary of the release notes the first time you sign in after Monize updates to a new version. You can always reopen it from the version number in the [About](#about) section or on the login screen. |

> **Email notifications moved.** The email on/off switch, the weekly budget digest and the per-notification delivery matrix now live in their own [Notifications](#notifications) section rather than under Preferences.

### Language

Monize is built for multiple languages. Choose your preferred display language from the **Language** picker under **Language & Region**, and the interface -- menus, labels, buttons, messages, and email notifications -- is shown in that language.

#### How It Works

- **Pick once, applied everywhere** -- Your language is saved to your account preferences, so it follows you across devices and browser sessions when you sign in.
- **Automatic detection** -- Before you set a preference, Monize detects a suitable language from your browser's settings. If your browser's language is not available, it falls back to the default language.
- **Locale-aware formatting** -- Your language drives how dates, numbers, currency amounts, and percentages are formatted throughout the app, so they read naturally for your region. (Date and number formats can also be overridden independently -- see **Date Format** and **Number Format** above.)
- **Right-to-left support** -- The layout adapts automatically for right-to-left languages.
- **Email notifications** -- All transactional emails -- password reset, email verification, delegation invites, admin notifications, and bill reminders -- are sent in the recipient's stored language.

#### Notes

- AI assistant responses, insights, and forecasts are written in your chosen language; data values (account/category/payee names, currencies, numbers) are left as-is.
- The set of available languages grows over time. Whichever languages are installed appear in the **Language** picker; if a particular language is not yet listed, the interface falls back to the default language.

### Theme and Colour Theme

Appearance is three independent settings.

**Theme** decides light or dark: **System** follows your device setting and switches with it, or you can pin **Light** or **Dark**.

**UI style** decides the shape of the interface: its typefaces, the way the dashboard, the transactions register and the entry forms are laid out, and the navigation. It works in both light and dark mode.

| Style | |
|-------|---|
| **Standard** | The familiar Monize look |
| **Folio** | A ledger book: serif headings and figures, the dashboard set out as a statement under ruled headings, the register with Payment and Deposit columns grouped by day and banded on every other row, and the transaction form drawn as a ruled slip |
| **Pebble** | Colour blocks: bold headings, a dark net-worth block beside a "next up" card for the coming bill, rounded panels and pill buttons, and a register that shows the selected transaction in a side panel |
| **MS Money** | After Microsoft Money: Tahoma type, a sky-blue header with Back and Forward buttons and tabs, a strip under the tabs listing the Tools pages when you are on one, a **Common tasks** pane down the left (the page's own "new" actions, Record or pay bills on Transactions, Find anything, Balance an account, Import a statement, then **Related reports**, the built-in reports that read what the page shows, **Related settings**, the pages and settings that set it up (Payees, Categories, Tags, Institutions and Bank Sync beside Transactions; Securities, Currencies and Institutions beside Investments), and help for the page), panels with title bars, bevelled buttons, and gridded tables. The register is laid out as Money's was: **Num**, **Date**, **Payee**, **C** (status), **Payment**, **Deposit** and **Balance**, with the row actions last. In place of the density button it offers **Top Line Only**, one line per transaction with just the payee, and **All Details**, which writes the category under the payee and the memo, tags and attachments under that. A register of several accounts starts with an **Account** column. Its columns are fixed, as Money's were: there is no Columns menu, and columns you hid in another style are shown, and hidden again when you go back to it. A **Transaction Form** button beside them chooses how a transaction is entered: on Money's entry line in the register, or in Money's form beside it (see [Entering Transactions in the MS Money Style](transactions.md#entering-transactions-in-the-ms-money-style)). On a phone the register is the standard one, with its usual **Normal**, **Compact** and **Dense** choice. **Reports** lists its reports in a panel per section, and a report's summary is printed as a Money statement. The strip and the task pane appear on wide screens; on narrower ones MS Money keeps the menus every style has |

![The dashboard in the Folio style, set out as a statement](images/ui-style-folio.png)

![The transactions register in the Folio style, grouped by day like a ledger](images/ui-style-folio-register.png)

![The dashboard in the Pebble style, built from colour blocks](images/ui-style-pebble.png)

![The transactions register in the Pebble style, with the selected transaction in a side panel](images/ui-style-pebble-register.png)

![The dashboard in the MS Money style, with tabs and a Common tasks pane](images/ui-style-money.png)

![The transactions register in the MS Money style, gridded in Num, Date, Payee, C, Payment, Deposit and Balance columns](images/ui-style-money-register.png)

Each style offers the colour themes made for it. Standard offers all of them; Folio starts with **Ledger** and keeps the paper and print palettes; Pebble starts with **Studio** and keeps the clean and dark ones; MS Money starts with **MS Money** and keeps Greenback, Default, Nord and Midnight. **High contrast** and **Colour-blind safe** are offered with every style. Choosing a style switches you to its own colour theme (Default for Standard, Ledger for Folio, Studio for Pebble, the MS Money theme for the MS Money style), unless you use High contrast or Colour-blind safe, which stay.

**Colour theme** decides the palette used *within* that light or dark mode. The picker shows a swatch preview of each palette rendered in your current mode rather than only naming it.

| Palette | |
|---------|---|
| **Default** | Monize's standard palette |
| **Latte**, **Burgundy**, **Forest**, **Nord**, **Midnight** | Warm and cool alternatives |
| **Greenback**, **Newspaper** | Parchment paper with a deep green accent (called MS Money in earlier releases), and a high-legibility print-like palette |
| **Solarized**, **Gruvbox**, **Dracula**, **Tokyo Night**, **Rosé Pine** | Well-known developer palettes |
| **Ledger** | Green-bar ledger paper with deep green ink, turning to gold on a dark green-black page at night; the companion of the Folio style |
| **Studio** | Off-white and ink colour blocks with a lime accent; the companion of the Pebble style |
| **MS Money** | Sky-blue chrome, pale blue paper and navy links, turning to deep navy with periwinkle links at night; the companion of the MS Money style |
| **High contrast** | Maximum separation between foreground and background for low-vision use |
| **Colour-blind safe** | Tinted so that the red/green pairs Monize uses for gains and losses remain distinguishable |

### Preferred Exchanges

When you look up a security by name or symbol, Yahoo Finance may return results from multiple exchanges around the world. The **Preferred Exchanges** setting lets you specify up to 3 exchanges in priority order so that results from your preferred exchanges are ranked first.

For example, if you primarily invest on the London Stock Exchange and the Toronto Stock Exchange, setting your preferred exchanges to **LSE** and **TSX** ensures that when you search for a security, matches from those exchanges appear before results from NYSE or other exchanges.

#### How It Works

- Select up to 3 exchanges using the **Priority 1**, **Priority 2**, and **Priority 3** dropdowns
- Priority 1 has the highest preference, followed by Priority 2 and Priority 3
- Results from preferred exchanges are boosted above all other results
- An exact symbol match on a preferred exchange always wins
- If no preferred exchanges are set, Monize uses its default exchange ranking (major US exchanges first)

#### Where It Applies

Preferred exchanges are used whenever Monize looks up a security from Yahoo Finance:

- **Securities page** -- When adding or editing a security and using the Lookup button
- **Import wizard** -- When mapping securities during a QIF, OFX, or CSV import (both individual lookups and the "Lookup All" bulk operation)
- **Security creation** -- When creating a new security from the import mapping screen

#### Example

Without preferred exchanges, searching for "Barclays" might return `BCS` (NYSE) as the top result. With **LSE** set as Priority 1, the search returns `BARC.L` (London Stock Exchange) instead.

---

## Notifications

The **Notifications** section decides what Monize tells you about and how it reaches you. It has five parts: email, the per-notification delivery matrix, the investment movement alert, browser push devices, and a diagnostics report for when push is not working.

Every notification is always written to the bell in the header, whatever you choose here; these settings decide which ones *also* reach you by email or push.

![The Notifications section with its delivery matrix](images/settings-notifications.png)

### Email Notifications

| Setting | Description |
|---------|-------------|
| **Email Notifications** | The master switch for email. With it off, nothing is sent by email regardless of the matrix below. |
| **Weekly Budget Digest** | A weekly summary of budget alerts and status |
| **Digest day** | Monday or Friday |
| **Send Test Email** | Sends a test message to your account's email address so you can confirm delivery works |

Critical budget alerts (over budget, income shortfall) are sent immediately regardless of the digest settings.

> Email is only available when an administrator has configured SMTP on the server. Without it the section reads *"Email notifications are not available. SMTP has not been configured by the administrator."*

> [!NOTE]
> **Monize for Windows and macOS:** email is never available: the app has no SMTP settings. Notifications reach you in the app, and on Windows as Windows notifications too ([macOS](macos.md#notifications) does not show them yet).

### Security Notices

Monize tells you when somebody new can reach your account. You get a notice when a new application is granted access through the OAuth consent page, and when a connection answers your AI chat for the first time. Each notice reaches the bell, and by default also reaches you by immediate email and browser push. You can change this in the **Security** row of the delivery matrix. The notice about a new application leads with where that application's authorizations go, because its name is whatever it chose to call itself. If it is not from you, revoke the application in [Connected Apps](#connected-apps). If a notice suggests someone knows your password, change it: that revokes the access of every connected application and every API token.

### Browser Push

Monize can deliver notifications to a phone or desktop even when the app is closed, using Web Push. No Firebase, Google Play or Apple Developer account is involved -- the instance generates and holds its own key pair.

#### Registering a Device

1. Navigate to **Settings > Notifications > Browser push**
2. Click **Enable on this device**. Your browser asks for permission to show notifications; nothing is sent until you allow it.
3. Click **Send test notification** to confirm delivery. The result is shown per device under **Last test, per device**.

Monize also offers this from a *"Turn on notifications?"* banner under the header; **Not now** hides it on that device.

Each registered device is listed with the transport that delivers it (Web push or UnifiedPush), the address it registered from, when it was registered, when it was last active, its browser, and its last delivery. **Remove** revokes a device immediately.

Signing out does not turn push off for that browser: the device is held, receives nothing while you are signed out, and resumes when the same account signs in there again. The list marks such a device *"Signed out on this device."*

#### Platform Notes

| Platform | What to know |
|----------|--------------|
| **iPhone / iPad** | Push works only once Monize is installed to the Home Screen. Use **Share > Add to Home Screen** and open Monize from there. If no permission prompt appears, allow notifications in iOS **Settings > Notifications > Monize**. |
| **Android** | A granted browser permission is not always enough -- the system can still hide notifications. Press and hold the Monize icon on your home screen, tap **App info**, then **Notifications**, and make sure they are turned on. |
| **Brave** | Brave blocks the push service by default. Open Brave **Settings > Privacy and security**, turn on *"Use Google services for push messaging"*, restart the browser and try again. |
| **Blocked in the browser** | If notifications are blocked for Monize, allow them in the browser's site settings and reload the page. |

#### Retired Devices

A device can stop being reachable on its own. Monize says which of the three happened, and the repair is the same in each case -- turn push on again in that browser:

| Reason | Meaning |
|--------|---------|
| **No longer reachable** | The browser's push service dropped the subscription |
| **Retired when this instance rotated its push key pair** | An administrator rotated the instance key pair (see [Instance Notification Settings](#instance-notification-settings)) |
| **Retired after repeated delivery failures** | Deliveries kept failing, so the registration was retired |

> Browser push has to be switched on for the whole instance by an administrator before any of this is available, and the server needs `ENCRYPTION_KEY` set so it can store its push key pair.

### UnifiedPush

The same encrypted push can be delivered to a self-hosted UnifiedPush distributor -- **ntfy**, **NextPush** and similar -- instead of Google's or Apple's infrastructure. It shares the instance's push key pair and its on/off switch.

> [!NOTE]
> **Monize for Windows and macOS:** browser push works in a browser on the same computer, opened with **Open in browser** in the menu of the Monize icon. A phone has to be let in first ([Windows](windows.md#using-monize-on-other-devices), [macOS](macos.md#using-monize-on-other-devices)).

To use it, register an endpoint in your UnifiedPush distributor app, then turn on the **UnifiedPush** column for the notification categories you want in the matrix below. Devices delivered this way are labelled **UnifiedPush** in the device list.

### Notification Diagnostics

Under **Notification diagnostics** Monize shows what your browser and device report about notification support -- permission state, service worker registration, transport, and platform quirks. **Refresh** re-reads it after you change a setting, and **Copy report** puts the whole thing on the clipboard to paste into a bug report.

### How to Notify Me

The preference matrix chooses which channel carries each kind of notification, and how often it may interrupt you.

**Categories (rows)**

| Category | What it covers |
|----------|----------------|
| **Bills and scheduled** | Upcoming and overdue bills, scheduled transactions |
| **Budgets** | Budget alerts and digests |
| **System alerts** | Infrastructure problems (backup failures, provider outages, SMTP). **Push channels only** -- its email side is a severity-driven administrator fan-out, not a personal setting. |
| **Account balances** | Balance thresholds and watched accounts |
| **Investment value** | Portfolio movement (see below) |
| **Strategy signals** | Signals from investment strategies |
| **Bank connections** | A [bank sync](#bank-sync) consent that is about to expire or has expired, a daily sync that failed, or possible duplicates a daily sync held back for you. The last two [open the account](#from-a-notification) they are about |
| **Bank sync results** | The outcome of each daily bank sync |
| **Email receipts** | Activity from your [email receipts](email-receipts.md) mailbox |
| **Bonds** | Government bond events: maturity in 14 days, interest paid, a new rate period, a matured series with no redemption, a rate change |
| **AI review proposals** | Proposals waiting in the AI review inbox, and proposals that expire in 3 days |
| **Warranty reminders** | Warranties about to expire (see [Warranties](warranties.md)) |

**Channels (columns)**

| Channel | Behaviour |
|---------|-----------|
| **Email (report)** | The batched/digest email. Live and never suppressed by the cooldown. |
| **Email (alert)** | An immediate email, one per event |
| **Push** | Browser push to your registered devices |
| **UnifiedPush** | Push to your own UnifiedPush distributor |

A cell whose channel does not apply to that category renders as *not applicable* rather than as a dead toggle. A channel that cannot deliver says why: *"Turn on email notifications above to send these by email"*, or *"No device is registered for push, so this channel cannot deliver."*

**Cooldown**

Each category carries its own cooldown: **Off**, 5 minutes, 15 minutes, 30 minutes, 1 hour, 6 hours, or 24 hours. Within the window, a second alert or push from the same group is skipped. It gates the two interrupting channels (alert email and push) and never the report email, and never the bell.

Every cell and cooldown saves as you change it.

### Investment Value Movement

**Investment value movement** sends one notification a day when your investment accounts move beyond a threshold you set. The movement is measured from market changes and dividends only -- deposits and withdrawals are excluded, so moving money in does not read as a gain. Turn it on with **Enable investment movement alerts**, then set the threshold under **Notify when the daily move is at least**; it saves as you change it.

---

## Payee Lookup

Monize can fill in a payee's **website, address, email and phone number** for you. The **Payee Lookup** section decides where those details come from and whether the lookup runs by itself. Looking a payee up is described on the [Categories and Payees](categories-and-payees.md#payee-lookup) page.

![The Payee Lookup section](images/settings-payee-lookup.png)

Two sources can answer:

| Source | What it gives you |
|--------|-------------------|
| **Google Places** | Directory facts, cheaper per lookup. Google holds no email address. |
| **Existing AI Provider** | Can find an email address, and costs a model call for every lookup. Uses a provider you configured under [AI Settings](ai.md). |

Each source has its own on/off switch on its title line (**Use Google Places for payee lookups**, **Use an AI provider for payee lookups**), so you can leave a provider configured for the assistant while switching it off for payee lookups. When both sources can answer, use the **Move up** and **Move down** arrows (or drag) to choose **which source answers first**; if the first source cannot answer -- its monthly limit is spent, or it found nothing -- the next one is tried. With more than one active AI provider you can also pin **which** provider answers a lookup under **Provider to use**, or leave it on *"Any provider, in priority order."*

### Automatic Payee Contact Lookup

Below the sources, **Enable automatic payee contact lookup** looks a new payee up as you create it, instead of waiting for you to ask. The payee's name is sent, along with any notes, website, address, email and phone it already has, so the lookup can tell the right business and the right location apart -- "Starbucks 483 Bay St Toronto" resolves a branch where "Starbucks" alone resolves whichever one ranks first.

With every source switched off the toggle is shown off and disabled: nothing could answer, so it does not claim a behaviour that cannot happen.

### Setting up Google Places

Google Places answers a payee lookup from Google's business directory. You supply an API key from your own Google Cloud project; Monize sends the payee's name (and the address you already have) and stores nothing with Google.

#### 1. Create the key in Google Cloud

1. Sign in to the [Google Cloud console](https://console.cloud.google.com/) and create or select a project. Google requires a **billing account** on the project even to use the free monthly allowance.
2. Enable **Places API (New)** for the project. This is *not* the legacy "Places API" -- Monize calls the new `places:searchText` endpoint, and a project with only the legacy API enabled returns no results.
3. Go to **APIs & Services > Credentials > Create credentials > API key** and copy the key.

#### 2. Restrict the key -- by IP, not by referrer

This is the step that is easiest to get wrong. **Monize calls Google from the server, not from your browser.**

- **Application restriction: IP addresses.** List your deployment's outbound (egress) IP addresses. This is the restriction that actually constrains a server-side key.
- **API restriction:** limit the key to **Places API (New)**.

An **HTTP referrer restriction is the wrong choice here.** A referrer restriction only protects a key that is *public* -- shipped inside browser JavaScript, where the browser sets the `Referer` header and page script cannot forge it. This key lives encrypted in Monize's database and never reaches a browser, so anything holding it can send any referrer it likes; the restriction filters nobody.

If your deployment has **no stable egress IP** (a home server on a dynamic address, a cluster with variable egress), a referrer restriction is still workable as a weak filter: Monize sends the origin of `PUBLIC_APP_URL` as the `Referer` header, so add exactly that origin to the allowed referrers. Note that a pattern like `*.example.com/*` does **not** match a bare `example.com`.

> Google reports a referrer mismatch as `Requests from referer <empty> are blocked`. If the Test button returns that, the allowed referrer does not match the origin Monize sends.

#### 3. Enter the key in Monize

1. Navigate to **Settings > Payee Lookup**
2. On the **Google Places** row, click **Set up**
3. Paste the key into **API key**
4. Click **Test**. Monize runs a real search (for "coffee shop") against Google with that key and reports *"Google accepted the key"* or the error Google returned. A refused test costs nothing against your monthly limit.
5. Click **Save**, then turn on **Use Google Places for payee lookups**

![The Google Places dialog, with the API key and the monthly limit](images/payee-lookup-google-places.png)

Once saved, the key is never shown again -- the field displays a mask, and leaving it blank when you edit keeps the stored key. **Remove key** deletes it.

#### 4. Set the monthly limit

**Limit requests each month** is on by default with a limit of **1,000** (**Requests per month**).

That number is deliberate. A payee lookup asks Google for `websiteUri` and `internationalPhoneNumber`, which puts every call in Google's **Text Search Enterprise SKU**, whose free allowance is **1,000 requests per calendar month**. The widely quoted 10,000 belongs to the Essentials SKU, which returns neither a website nor a phone number and so cannot answer this lookup at all.

- The count resets on Google's calendar month -- the first of the month, midnight **US Pacific** time -- so Monize's counter and Google's allowance roll over together
- Your usage is shown on the Google Places row as *"Used this month: N of 1000"*
- Once the limit is spent, lookups **fall back to your AI provider** if you have one switched on; with no fallback, lookups are unavailable until the month rolls over
- You can raise the limit (1 to 1,000,000) or switch it off entirely, but past the free allowance Google bills you

#### Troubleshooting

| Message | What it means |
|---------|---------------|
| *"The stored API key cannot be read by this server."* | The key is stored but cannot be decrypted -- typically after a backup is restored onto a different instance, or after `ENCRYPTION_KEY` changed. Enter the key again to fix it. |
| *"This server has no encryption key configured, so an API key cannot be stored securely."* | The deployment has no `ENCRYPTION_KEY`. Ask your administrator to set one; a key cannot be saved until then. |
| Test fails with a referrer or IP error | See [step 2](#2-restrict-the-key----by-ip-not-by-referrer) -- the key's application restriction does not match how Monize calls Google. |
| Test succeeds but no results | The project likely has the legacy **Places API** enabled instead of **Places API (New)**. |

### Server-Wide Google Places Key

An administrator can supply one key for the whole deployment instead, through environment variables:

```bash
GOOGLE_PLACES_API_KEY=your-google-places-key
GOOGLE_PLACES_MONTHLY_CAP=1000   # optional, default 1000
```

When this is set, Google Places is available to every user on the instance and the operator's limit is the only one that applies. Users then see only *"Configured by this server's administrator"* and an on/off switch -- they cannot enter or see a key, and cannot change the limit. Every user's lookups spend the operator's allowance.

Leave `GOOGLE_PLACES_API_KEY` unset and each user configures their own key and their own limit, as described above.

---

## Documents

**Settings > Documents** lists every file you have uploaded to Monize, wherever it is attached: receipts on transactions, a warranty's receipt, manual and photos, an account's documents, the files of an account statement, and documents on a shared expense or shared group.

![The Documents page: the summary cards and breakdowns above the list of files](images/settings-documents.png)

### Summary

Above the list, a summary covers all of your documents, not only the page you are looking at:

- **Total items** and **Total size**. The size includes the original photos kept with scanned documents.
- **Scan originals**: how many original photos are kept beside their scans, and how much space they take.
- **Largest file**.
- **By type** (images, PDF, other), **By attached to** (transaction, warranty, account, and so on) and **By storage location**, each a donut sized by storage, with every slice labelled with its number of files and their size. Where a card is too narrow for the labels, they appear as a list under the donut.
- Where **new uploads are stored** on this server.

### The list

Each row shows the file's name, its size, when it was uploaded, what it is attached to and where it is stored. Filter the list by what files are attached to, search by filename, and sort by name, size or upload date.

The **Path** column says where each file is stored. Only an administrator sees the file's actual location; everyone else sees the kind of storage (**Database**, **Local folder** or **S3 object storage**) without the path. For an administrator, the column depends on how the server stores attachments:

| Storage | What an administrator sees |
|---------|----------------------------|
| Database (the default) | *Stored in the database*. The file has no path of its own. |
| Local folder | The file's path on the host, labelled **Host path**, under the folder named by `ATTACHMENT_HOST_DIR` (shown as written, so a relative folder such as `./monize/attachments` is relative to the folder holding your docker-compose file). If that variable does not reach the backend, the path is labelled **Container path**: the path inside the Monize container, under `ATTACHMENT_CONTAINER_DIR`. |
| S3 object storage | The object's address, `s3://bucket/key`. |

Files written by Monize versions that kept every file directly in the attachments folder are still found there, not in the two-level subfolders the path shows.

### Actions

Each row's actions sit at its right-hand end. At the Compact and Dense row sizes they are icons, every one shown; at Normal they are labelled buttons, and those that do not fit are under the row's **More actions** menu. On a phone, press and hold a row (or right-click it) for the same actions.

- **Preview** opens the file in the same viewer the register and the warranty page use.
- **Edit transaction** opens the transaction in its edit window without leaving the page; **View in Transactions** opens the register with the transaction highlighted.
- **Open warranty**, **Open account** and **Open shared group** take you to the item the file is attached to. A statement's file opens its account.
- **Delete** removes the file from the item it is attached to, after you confirm. Deleting a scanned document also deletes the original photo kept with it.

---

## Bank Sync

**Settings > Bank Sync** imports the booked transactions of your bank accounts straight from the bank, so you do not have to download and import statement files. Each bank account is linked to one Monize account, and its transactions arrive there with your import [rules](importing-transactions.md#rules) applied. Access is read-only: Monize can never move money.

Two data providers are offered in the **Data provider** picker:

| Provider | Where it works | What you need |
|----------|----------------|---------------|
| **Enable Banking** | Banks in the European Economic Area, through Open Banking (PSD2) | Your own free Enable Banking application (see below) |
| **SimpleFIN** | Banks you connect in SimpleFIN Bridge | A SimpleFIN Bridge account and a one-time setup token |

Nothing is configured on the server for either one: each person brings their own credentials, which are stored encrypted, so the server needs `ENCRYPTION_KEY`.

![The Bank Sync page, with the guided Enable Banking setup](images/bank-sync-settings.png)

### Setting Up Enable Banking

Enable Banking is a company licensed in the EU as an account information service provider. You sign in at your own bank; neither Monize nor Enable Banking ever sees your bank password. For personal use, a free application in *restricted production* mode is enough.

The page walks you through it under **Show setup help**, with every value to paste into Enable Banking's form shown beside a **Copy** button:

1. Create an account at Enable Banking, sign in to its control panel and open **API applications**
2. Choose **Production** (a **Sandbox** application only shows demo data from test banks) and keep **Generate in the browser** for the private key
3. Paste the values Monize shows -- the application name, the **Redirect URL**, a description, your email, and privacy and terms URLs -- and click **Register**. Your browser saves the private key file (`.pem`); keep it secret.
4. Click **Activate by linking accounts**, choose your country, bank and usage type, and authorize the accounts at your bank
5. Back in Monize, click **Set up credentials**, enter the **Application ID** and load the private key (**Load key file**, or paste the PEM), then **Save**
6. Click **Test connection**. Monize reports that the application works, or that the redirect URL is not registered for it.

![The Enable Banking credentials dialog](images/bank-sync-credentials-dialog.png)

> [!NOTE]
> **Monize for Windows and macOS:** Enable Banking production applications do not work, because the app's address is `http://127.0.0.1`. Use [SimpleFIN](#simplefin) instead.

The redirect URL does not have to be reachable from the internet -- only your browser opens it -- but the Monize server must be able to reach `api.enablebanking.com` over HTTPS. A Production application accepts only an `https` redirect URL, so `PUBLIC_APP_URL` must be an https address.

### Connecting a Bank

1. Click **Connect a bank**
2. Choose the **Country**, search for your **Bank**, and pick the **Account holder** type (Personal or Business, the same as in the control panel). The dialog shows how long this bank allows access before it must be renewed, and for some banks a note on how that bank's data behaves.
3. Click **Continue to bank** and authorize read-only access at your bank. You come back to Monize when it is done.
4. Each bank account the bank reports is listed under **Bank accounts**. Monize links an account automatically when its account number matches one of yours; **Match by account number** tries again later. Otherwise pick the Monize account under **Monize account**, or **Create a new account**, which opens the account form already filled in.
5. When you link an account, choose the date to **Import transactions from**. Transactions the bank booked before that date are never imported; a date earlier than the newest transaction in the account may duplicate entries you already made.

If the bank calls an account a card but the Monize account is not a credit card (or the other way round), Monize warns you before linking.

### Previewing and Syncing

The first import of a newly linked account is always confirmed from a **Preview**: every row the bank reports, with what Monize would do with it -- **New**, **Possible duplicate**, **Already imported**, **Refused** (with the reason, such as no date or another currency), **Pending**, or **Before the start date** -- and the payee and category after your rules. Expand a row to see which rules match it and the bank's operation type. Nothing is written until you click **Import**. Changing an account's Monize account or its start date asks for a preview again.

For each new row you choose:

- **Import** it (the box is ticked)
- **Skip now** (untick it) -- it waits for your decision, and no sync imports it until you make one
- **Add to exceptions** -- it is never imported

The preview compares the bank's balance with the **Monize balance after the import**, and both the balance and the difference follow your choices. Closing the dialog after you changed something asks first.

After the first import, **Sync now** on an account, or **Sync all** for the connection, fetches new rows and imports them. Each connection can also:

- **Sync automatically once a day**
- **Notify after the daily sync** -- after every sync, only when transactions were imported, or never (see the **Bank sync results** category under [Notifications](#how-to-notify-me))
- **Tag transactions with the bank's operation type**, such as *Card payment* or *Incoming transfer*, so rules and reports can use it

A row arrives once: a transaction you delete in Monize is not imported again by a later sync.

### Reviewing Rows That Wait

A row waits when you left it with **Skip now**, or when a sync held it as a [possible duplicate](#possible-duplicates). The account keeps syncing: every other row is imported, and the waiting ones are left alone however long you take. The account shows **Needs review** with the number of waiting rows, and a **Review** button.

![A linked bank account with rows that need review](images/bank-sync-needs-review.png)

**Review** lists only the rows that need a decision, possible duplicates first. The other new rows of the same download need none: they are imported when you confirm, and the review says how many there are. If the bank no longer lists a waiting row, the review says so, and confirming takes it out. If more rows wait than one read of the bank can cover, the review says that more remain and shows them once these are decided.

![The review of the rows that wait for a decision](images/bank-sync-review.png)

<a id="downloaded-transactions"></a>

#### Downloaded Transactions

**Downloaded transactions** on a linked account lists what the last download from the bank held and what happened to each row: **Imported**, **Merged**, **Kept existing**, **Replaced existing**, **Already in Monize**, **Exception**, **Waiting for your decision**, **Not imported yet**, **Refused** or **Before the start date**. It is read-only and asks the bank nothing, so it uses no SimpleFIN request. Its one action is **Remove from exceptions**, after which the row waits for your decision again, or is offered in the first import's preview.

To show this list, Monize keeps what the last download of each linked account held, for both Enable Banking and SimpleFIN, encrypted on your server and never in a backup. There is no time limit: it stays until the next download replaces it, or until you unlink the account, link it elsewhere, disconnect the bank (for SimpleFIN, **Stop syncing** or **Remove SimpleFIN from Monize**) or delete your data.

![The downloaded transactions of a bank account and what happened to each](images/bank-sync-downloaded.png)

#### Every Bank at Once

Once a bank account is linked, an **All banks** card at the top of the page works on all your banks together:

- **Sync all banks** fetches new rows for every linked account. With SimpleFIN this shares one download between your banks, so it uses fewer of the day's requests than **Sync all** on each card.
- **Daily sync time** is when banks with **Sync automatically once a day** turned on are synced, on the clock of the time zone it names. Pick a time your computer is usually on.

If Monize is not running at that time -- the Windows or Mac app on a computer that is switched off or asleep -- the daily sync runs shortly after Monize next starts or wakes. However many days were missed, it runs once, and it skips accounts you already synced yourself since then.

#### Possible Duplicates

A bank row with exactly the same amount as a transaction already in the account, dated up to 10 days before or after it -- 14 days for money coming in on a credit card, such as a refund -- is a **possible duplicate**: typically a bill you entered by hand, or posted from its schedule, before the bank booked it. Each transaction in the account is paired with at most one bank row, the closest date first. Transactions bank sync brought in itself are not compared, and neither are payees. The preview and the review list these rows under **Possible duplicates**, each beside the transaction it looks like. For each one choose:

- **Decide later** (the default) -- nothing is written; the row waits
- **Keep mine** -- your transaction stays as it is, and the bank row is linked to it so it never comes back
- **Merge** -- your transaction keeps its payee, category, splits, tags and memo, and takes the bank's date, reference and **Cleared** status (a transfer or a split keeps its date); the bank row is linked to it
- **Delete mine and import** -- your transaction is deleted and the bank's row imported in its place
- **Import anyway** -- both are kept
- **Add to exceptions** -- the bank row is never imported

A **Reconciled** transaction can only be kept or imported beside, and a transfer or a split cannot be deleted from here. **Merge all exact matches** sets **Merge** on every possible duplicate you have not decided about; nothing is written until you confirm.

**Sync now**, **Sync all** and the daily sync never import a possible duplicate: they import the other rows and hold these back. A daily sync that holds rows it had not held before sends a **Possible duplicates to review** notification (in the **Bank connections** category).

#### Find a Match

A new row or a possible duplicate that belongs to a transaction Monize did not pair it with -- one with a different amount, or dated further away -- has **Find a Match**. It lists the account's transactions from 14 days before to 14 days after the bank's date, closest amount first; **Search Transactions of Any Date** looks further. Transactions already matched to a bank row are not listed. Pick one and choose **Merge** or **Keep Mine**. The amount of your transaction never changes: when the bank's differs, both are shown with the difference, and before you merge, Monize names the date your transaction will move to. A transaction that is reconciled, or booked in [shared expenses](shared-expenses.md), can only be kept.

![Find a Match listing the account's transactions near a bank row](images/bank-sync-find-match.png)

<a id="from-a-notification"></a>

#### From a Notification

A **Possible duplicates to review** notification opens **Bank Sync** on the account and starts its review. When several accounts of a bank are affected, it opens the list of them to work through. A notification about a failed sync opens **Bank Sync** on the account that failed, or lists the failed accounts when there are several; it starts no review and no sync.

#### Let an Assistant Propose Matches

An AI assistant, connected through [MCP](ai.md#mcp-server) or the one inside Monize, can go through the possible duplicates that wait for you and propose what to do with each: **Merge**, **Keep mine** or **Add to exceptions**. Ask it, for example, "look at my bank sync matches and propose what to do". It reads what Monize stored when a sync or a preview found them, so it never downloads anything from your bank and never sees your bank credentials. If a bank account already held possible duplicates before you updated Monize, choose **Review** on it once so they are stored.

A proposal changes nothing. It waits in the [AI review inbox](email-receipts.md#reviewing-and-approving-proposals) (**AI > AI Review Inbox**, the **Bank sync** filter) with the bank's transaction, yours, and the assistant's reason. Approve them one by one, or select several and approve them together. If your transaction changed after the proposal was made, or the bank transaction was decided some other way, the approval is refused and nothing is written.

![A proposal to merge a bank transaction, in the AI review inbox](images/bank-sync-assistant-proposal.png)

An assistant cannot delete a transaction, choose **Delete mine and import** or **Import anyway**, change your bank connections or start a sync.

**Decisions an assistant proposed**, at the bottom of **Settings > Bank Sync**, lists the newest 50 you approved: the bank transaction, which assistant proposed the decision, when you approved it, and the date, reference and status your transaction had before. **Undo** gives your transaction those back, and the bank transaction waits for a decision again. A merge cannot be undone once the transaction was reconciled, deleted, or edited in one of those fields. Only you can undo; an assistant cannot. An undone bank transaction is not offered again when it is dated before the account's start date or its bank account is no longer linked; Monize tells you when that is the case.

![The decisions an assistant proposed, with Undo](images/bank-sync-decision-log.png)

### Consent and Disconnecting

Open Banking access expires after the period the bank allows, which the connect dialog states. The connection shows **Access valid until** and **Expires soon**, and Monize notifies you 30, 14, 7, 3, 2, 1 and 0 days before it ends and once after (the **Bank connections** notification category). **Renew consent** sends you back to the bank; the accounts you linked are kept.

**Disconnect** stops syncing that bank and asks it to end the access. Transactions already imported stay, and connecting the same bank again does not import them a second time. **Remove credentials** deletes your Enable Banking application ID and key from Monize.

### SimpleFIN

Choose **SimpleFIN** in the **Data provider** picker, connect your banks in SimpleFIN Bridge (**Open SimpleFIN Bridge**), then paste the one-time **Setup token** and click **Connect SimpleFIN**. The card shows how many requests remain and when the next one is available. **Refresh accounts** reads the account list again, **Stop syncing** pauses one institution (**Resume syncing** reconnects it), and **Remove SimpleFIN from Monize** stops all SimpleFIN syncing while keeping your history; revoke the app token in Bridge to end remote access as well.

![The SimpleFIN card on the Bank Sync page](images/bank-sync-simplefin.png)

**Refresh accounts** never deletes a bank or an account that you removed in SimpleFIN Bridge. It names it, says what to do, and leaves your other banks syncing:

- **A bank is no longer listed:** click **Stop syncing** on its card. It is not mentioned again, and its transactions stay. If you connected the bank to Bridge again and it appears as a new card, set the old card's accounts to **Not linked** first, then link the accounts on the new card.
- **A linked account is no longer listed:** set it to **Not linked**, then refresh accounts.

**Sync all banks** turns on once at least one linked account has been previewed and imported. Refreshing accounts does not count as a preview. While every account is still waiting, the page lists them by bank.

SimpleFIN allows about 24 requests a day and disables access for apps that ask more often, so Monize does not download the same data twice for one decision. A **Preview** or a **Review**, and the confirmation of it, use what Monize downloaded from SimpleFIN in the last 24 hours when it covers the account's dates; the dialog says when that was. While rows wait, their review opens from the stored download for up to 30 days, so closing and reopening it spends no further requests. When the dialog shows an earlier download, **Download again** asks SimpleFIN for fresh data (one request). A **Sync now** that imports directly, **Sync all** and the daily sync always download fresh data. The downloads a preview or a review reads are kept encrypted on your server, never in a backup, and are deleted after 24 hours, or after at most 30 days while rows wait, or when you remove SimpleFIN. For Enable Banking no download is stored for a review to reuse: its review reads the bank each time. The [Downloaded Transactions](#downloaded-transactions) list is stored separately, without that time limit.

When a request limit stops a preview or a sync, the message says which one: Monize's own limit of 24 SimpleFIN requests in any 24 hours, or SimpleFIN refusing because too many were made. It says when the next request can be made, and quotes SimpleFIN's own error text when SimpleFIN sent one.

> Bank sync is disabled in demo mode. An administrator can set `BANK_SYNC_LOG_RAW=true` to log the raw data the bank sends while diagnosing a problem; the log then contains bank data, so turn it off afterwards.

---

<a id="remember-me"></a>
## Keep Me Signed In

The sign-in page includes a **Keep me signed in** checkbox that extends your session duration from the default 1 day to a configurable period (default 30 days).

Closing the browser or quitting the Windows or macOS app does not end the session: open Monize again within that time and you are still signed in. **Signing out does end it**, whether or not the box was ticked, and the next visit asks for your password again.

### Sharing a browser

When more than one person signs in to Monize on the same browser, the filters, search text, selected accounts and periods the pages remember are kept separately for each user. Someone else who signs in does not see yours, and yours are back the next time you sign in there. Display settings such as the theme, row density and hidden columns belong to the browser and are shared.

### The desktop app remembers your email address

In a browser, the browser's own password manager can fill in the sign-in page. The Windows and macOS apps have none, so there a sign-in with **Keep me signed in** ticked also remembers your email address, and fills it in the next time you sign in on that computer. Your password is never stored.

To make the app forget the address, sign in once with the box cleared. Monize in a browser never stores it, and that includes **Open in browser** and your other devices.

### How It Works

| Setting | Box cleared | Box ticked |
|---------|--------------------|--------------------|
| **Access token** | 15 minutes | 15 minutes |
| **Refresh token** | 1 day | 30 days (configurable) |

- When the box is ticked, the refresh token cookie is set with a longer expiry
- The access token still expires every 15 minutes and is silently refreshed using the refresh token
- Both tokens rotate on refresh (old tokens are revoked)
- Tokens are stored as httpOnly cookies and are never accessible to JavaScript

### Configuration

The duration can be configured via the `REMEMBER_ME_DAYS` environment variable:

```bash
REMEMBER_ME_DAYS=14  # 14-day sessions instead of the default 30
```

If not set or set to an invalid value, the default is 30 days.

### 2FA Integration

When two-factor authentication is enabled, the "Keep me signed in" choice is preserved through the 2FA verification step. After entering your TOTP code, the extended session duration is applied as expected.

---

## Two-Factor Authentication (2FA)

Monize supports Time-based One-Time Password (TOTP) authentication for an additional layer of security. It lives in **Settings > Security**.

![The Security section before two-factor authentication is turned on](images/settings-security.png)

> **SSO accounts:** Two-factor authentication is not available for accounts that sign in through an identity provider -- authentication security is managed by that provider. See [Single Sign-On](#single-sign-on-oidc). The exception is a deployment that lets SSO accounts keep a fallback password (`OIDC_ALLOW_PASSWORD_LOGIN`): there 2FA is offered, and recommended, to protect that password.

### Setting Up 2FA

1. Navigate to **Settings > Security**
2. Click **Enable 2FA**
3. Re-enter your **Current password** and click **Continue**
4. Scan the QR code with your authenticator app (Google Authenticator, Authy, 1Password, etc.). If you cannot scan it, **Can't scan? Enter key manually** shows the key to type in.
5. Enter the 6-digit code from your app and click **Verify and Enable**
6. **Save your backup codes** in a secure location (see [Backup Codes](#backup-codes) below), tick **I have saved these backup codes** and click **Done**

![The 2FA setup dialog with the QR code to scan](images/2fa-setup.png)

New accounts are also offered 2FA right after registering (**Secure Your Account**), with **Skip for now** unless the administrator requires it.

### Logging in with 2FA

After enabling 2FA:

1. Enter your email and password as normal
2. You will be prompted for a 6-digit **Verification Code**
3. Enter the code from your authenticator app, or click **Use a backup code instead**
4. Optionally check **Don't ask again on this browser** to skip 2FA on this device for future logins (see [Trusted Devices](#trusted-devices))
5. Click **Verify**

![The second sign-in step, asking for the authenticator code](images/2fa-login.png)

### Backup Codes

When you enable 2FA, Monize generates **12 single-use backup codes**. These are your fallback if you lose access to your authenticator app.

![The backup codes shown once after 2FA is enabled](images/2fa-backup-codes.png)

- Each code is two groups of four hexadecimal characters (for example `a1b2-c3d4`)
- Codes are displayed **only once** at generation time -- **Copy codes** or **Download** them and keep them somewhere safe
- Each code can only be used once; after use, it is permanently removed
- During 2FA verification, click **Use a backup code instead** to enter one. After signing in with a backup code Monize reminds you to replace a lost authenticator with **Reset 2FA**.
- To regenerate backup codes, navigate to **Settings > Security > Backup Codes** and click **Regenerate codes**. You must enter a current 6-digit code to confirm, and regenerating invalidates every existing code.

> **Security Note:** Backup codes are hashed with bcrypt before being stored in the database. The plain-text codes are never stored on the server.

![The Security section with 2FA enabled, backup codes and trusted devices](images/settings-security-2fa.png)

### Resetting 2FA

**Reset 2FA** replaces your authenticator. Use it if your authenticator app or backup codes may have been exposed, or if your authenticator codes stopped working (for example after a server secret changed). Enter your **Account Password** and a code from your authenticator -- or a backup code if the authenticator no longer works. Your current authenticator, backup codes and trusted devices stop working, you are signed out on every other device, and you set up a new authenticator straight away.

If you have lost both your authenticator and your backup codes, an administrator can reset 2FA for you from [User Management](#user-management).

### Disabling 2FA

1. Navigate to **Settings > Security**
2. Click **Disable 2FA**
3. Enter your current 6-digit code, or one of your backup codes, to confirm

### Required 2FA

An administrator can make two-factor authentication mandatory for the whole deployment (not on [Monize for Windows](windows.md#what-the-windows-app-cannot-do) or [macOS](macos.md#what-the-mac-app-cannot-do), which have no server settings):

```bash
FORCE_2FA=true
```

With this set, a new account must set up 2FA before using Monize, the Security section shows **Required by administrator**, and 2FA cannot be disabled (it can still be reset). For OIDC logins the requirement is pushed up to the identity provider: a sign-in is rejected unless the provider actually asserts that multi-factor authentication happened (via the `amr`/`acr` claims), because app-level 2FA does not apply to an SSO account.

The sign-in screens show a screenshot of the app, labelled **Sample data**, beside the form on wide screens. To hide the whole panel, for example on a shared instance, set `AUTH_BRAND_PANEL=false`; the sign-in screens then show the form alone, in one column.

---

## Trusted Devices

When logging in with 2FA, you can mark a device as "trusted" to skip the TOTP prompt on future logins from that device.

A device is trusted by checking **"Don't ask again on this browser"** during a 2FA login. A device stays trusted for 14 days; the list shows when each one expires.

### Managing Trusted Devices

1. Navigate to **Settings > Security**
2. Scroll to the **Trusted Devices** section
3. View all currently trusted devices, with the address they signed in from and when each was added, last used and expires -- the one you are using is marked **Current**
4. Click **Revoke** to remove trust for a single device, or **Revoke All** to clear every one

Revoking all devices means you will be asked for your 2FA code on your next login from any device.

![The Trusted Devices list](images/trusted-devices.png)

> **Security Note:** Trusted device tokens are stored as SHA-256 hashes in the database. The actual token is stored only in the browser cookie.

---

## Password Management

### Changing Your Password

1. Navigate to **Settings > Security**
2. Enter your **Current Password**
3. Enter and confirm your new password (**New Password**, **Confirm New Password**)
4. Click **Change Password**

A password must be at least 12 characters and contain an uppercase letter, a lowercase letter, a number, and a special character.

Password changes immediately revoke all existing refresh tokens, logging you out of all other sessions.

When an administrator has given you a temporary password, Monize asks you to change it (**Change Your Password**) before you can continue.

### Password Breach Checking

Monize checks new passwords against the [Have I Been Pwned](https://haveibeenpwned.com/) database to prevent you from using passwords that have appeared in known data breaches.

- Checked during **registration** and **password reset**
- Uses the HIBP k-anonymity API -- only the first 5 characters of the password hash are sent, so your full password is never transmitted
- If the password has been found in a breach, you will see: *"This password has been found in a data breach. Please choose a different password."*
- If the HIBP service is unavailable, the password is allowed (availability over security)

### Forgot Password

> [!NOTE]
> **Monize for Windows and macOS:** password reset by email is not available, because the app cannot send email. An administrator can set a new password for another user under **Admin > User Management**; keep your own password in a password manager.

1. On the login page, click **Forgot your password?**
2. Enter your email address and click **Send reset link**
3. Check your email for a reset link
4. Click the link and set a new password

> **Security Note:** Password reset tokens are hashed with SHA-256 before being stored in the database. The token expires after a set time period.

---

## Account Lockout

Monize protects against brute-force login attacks with automatic account lockout.

| Setting | Value |
|---------|-------|
| **Max failed attempts** | 5 consecutive failures |
| **Base lockout duration** | 30 minutes |
| **Escalation** | Doubles with each further lockout (30 min, 60 min, 120 min), up to 4 hours |

### How It Works

1. After **5 consecutive failed login attempts**, the account is locked
2. The lockout duration doubles with each subsequent lockout cycle, up to a ceiling:
   - 1st lockout (5 failures): 30 minutes
   - 2nd lockout (10 failures): 60 minutes
   - 3rd lockout (15 failures): 120 minutes
   - 4th and later lockouts: 4 hours
3. The escalation is forgotten 24 hours after a lockout has expired, so the next failure after that counts as a first one again
4. If email is configured, a lockout notification is sent to the account owner
5. A successful login resets the failure counter and clears any lockout
6. The counter belongs to the account, not to a network address, so guesses sent from many addresses count together

Ten wrong two-factor codes in a row also lock the account for 30 minutes.

### Signing in during a lockout from a browser you already use

Anyone who knows your email address can cause a lockout by entering wrong passwords. So that this cannot keep you out, each browser you sign in with remembers your account for 180 days. While your account is locked because of wrong passwords, you can still sign in from such a browser with your correct password. Your sign-in does not clear the lockout for everyone else.

- This browser gets 10 wrong passwords per day during a lockout. After that, it is locked out too, until a full day passes with no sign-in attempt from it.
- Changing or resetting your password makes every browser forget your account.
- A lockout caused by wrong two-factor codes applies to every browser.

> **Note:** Login attempts for non-existent accounts return a generic "Invalid credentials" message and do not reveal whether the account exists.

---

## Single Sign-On (OIDC)

> [!NOTE]
> **Monize for Windows and macOS:** single sign-on is not available, because it is configured with server settings. Use a password with two-factor authentication.

Monize supports OpenID Connect (OIDC) for single sign-on integration with identity providers.

### Supported Providers

- Authentik
- Authelia
- Pocket-ID
- Any OpenID Connect-compatible provider

### Configuration

OIDC is configured via environment variables:

```bash
OIDC_ISSUER_URL=https://your-identity-provider.com   # the provider's base URL, not its .well-known URL
OIDC_CLIENT_ID=monize
OIDC_CLIENT_SECRET=your-client-secret
OIDC_CALLBACK_URL=https://monize.example.com/api/v1/auth/oidc/callback
```

When OIDC is configured, a **Sign in with SSO** button appears on the login page (and **Sign up with SSO** on the registration page). Set `OIDC_PROVIDER_NAME` to name your provider on those buttons instead: `OIDC_PROVIDER_NAME=Pocket-ID` shows **Sign in with Pocket-ID**.

![OIDC Login](images/oidc-login.png)
<!-- Screenshot: The login page showing the "Sign in with SSO" button below the standard login form -->

| Variable | Default | Effect |
|----------|---------|--------|
| `LOCAL_AUTH_ENABLED` | `true` | Set to `false` for SSO-only sign-in, with no email and password form |
| `REGISTRATION_ENABLED` | `true` | Set to `false` to stop new accounts being registered |
| `OIDC_PROVIDER_NAME` | unset | Names your provider on the SSO buttons (up to 40 characters) instead of "SSO" |
| `OIDC_ALLOW_PASSWORD_LOGIN` | `false` | Lets an SSO account that also has a local password sign in with it when the identity provider is down. Enable 2FA on those accounts, or the password is a single factor. An account that still has an unchanged temporary password must change it once this is on; if it is forgotten, use the emailed reset link or **Reset Password** in user management (a delegate-only login is not listed there and needs the link). |
| `OIDC_REQUIRE_VERIFIED_EMAIL` | `true` | Trusts the provider's email only when it asserts `email_verified`; an SSO sign-in then joins an existing password account only after an email confirmation (needs SMTP). Turn off only if you trust your provider to verify email ownership. |

An administrator can turn an SSO account back into a local one with **Unlink SSO** in [User Management](#user-management).

---

## Personal Access Tokens (PATs)

Personal Access Tokens provide API access for external integrations: MCP clients, and your own scripts calling the Monize REST API. Tokens are managed in **Settings > API Access**.

![The API Access section, with the MCP server URL](images/settings-api-access.png)

### Token Scopes

Each token is created with one or more scopes that control what operations it can perform:

| Scope | Description |
|-------|-------------|
| **Read** | View accounts, transactions, categories, payees and financial reports |
| **Write** | Create transactions, payees and categories, and update or delete resources |

Scopes are enforced by the server on every request: a token without the **Write** scope cannot change anything, and the **Write** scope does not include **Read**, so a token that must do both needs both. The same two scopes are used for OAuth/MCP clients, so a token cannot be granted a scope the server does not define.

### Creating a Token

1. Navigate to **Settings > API Access**
2. Click **Create Token**
3. Give it a **Token Name** (for example, *Claude Desktop*), choose at least one scope, and pick an **Expiration**: **30 days**, **90 days** (the default), **1 year**, or **No expiration** (a deliberate choice, since the token then works until you revoke it)
4. Click **Create Token**. Because a token can reach your account without signing in, Monize first asks you to confirm it is you -- with your password, your authenticator code, or a fresh sign-in at your identity provider.
5. Copy the token from the **Token Created** dialog -- it is not shown again

![The Create API Token dialog](images/settings-api-token-dialog.png)

The section also displays the **MCP Server URL** for this instance, with a **Copy** button, for configuring MCP clients such as Claude Code or Claude Desktop. Each token in the list shows when it was created, when it expires, and when it was last used.

### Token Lifecycle

- Tokens are prefixed with `pat_` for easy identification
- The full token is displayed **only once** at creation time
- Tokens are stored as SHA-256 hashes in the database
- Tokens expire after 90 days unless you choose another expiration; **No expiration** is available but never the default
- **Revoke** a token at any time from the settings page; it stops working immediately and any MCP connection using it is disconnected
- Tokens are rejected if the owning user account is locked or disabled

### Using a Token with the REST API

A token also signs a script in to the REST API, with no interactive sign-in. This works the same whether your account uses a password, a password with two-factor authentication, or single sign-on or a passkey. Send the token as a bearer header:

```bash
curl -H "Authorization: Bearer pat_..." https://monize.example.com/api/v1/portfolio/summary
```

- A **Read** token can fetch data (GET requests). A **Write** token can create, change and delete (POST, PUT, PATCH, DELETE). A few POST requests only calculate an answer, such as a search or a preview, and work with **Read**.
- A request the token's scope does not allow, or to an area tokens cannot use, is refused with `403`. A token that is wrong, expired or revoked is refused with `401`.
- No CSRF header is needed, and a token always acts as you, never as someone you have shared your accounts with.
- Using a token does not count as you being active, so a script cannot postpone the [emergency access](emergency-access.md) timer.
- A list that comes back in pages (transactions, investment transactions, deleted transactions, warranties) takes `page` and `limit`. `limit` is the page size, any whole number from 1 to 10,000: leave it out for the usual 50 rows a page, or ask for more to read a long history in fewer requests. A larger `limit` is refused with `400`; for more rows than one page holds, ask for the next `page`. The response's `pagination` block says which page you got, the page size, how many rows match in total and whether there are more.

Tokens cover your financial data: accounts, transactions, categories, payees, tags, securities and investments, budgets, reports, scheduled transactions, currencies, imports, attachments, warranties, notes, rules, notifications and the AI assistant's questions and insights. They do **not** work for sign-in and credentials, your profile and settings, administration, shared access (delegation), emergency access, backup, restore and export, the MCP relay, push subscriptions, AI provider settings and AI action approval, bank sync, mailbox credentials, shared expenses or connecting apps. Those need you signed in. A few single actions inside the covered areas need you signed in too: bulk edits and bulk deletes of transactions, undo and redo, approving an email receipt parser, changing which notifications you receive, dismissing every notification at once, starting a Microsoft Money import, AI contact lookup for a payee, and the administrator-only price and rate backfills.

> **Security Note:** Treat a token like a password. It works without a second factor. Create one token per script or application so you can revoke one without breaking the rest, give it only the scope it needs (**Read** unless the script must change data), keep it out of source control and shared chats, and revoke it when you stop using it.

For MCP integration details, see [AI > MCP Server](ai.md#mcp-server).

## Connected Apps

**Settings > Connected Apps** lists every application you have allowed into your account on Monize's consent screen, such as Claude Desktop or another MCP client added as a connector. Applications register themselves with Monize, so their names are not checked. Each line therefore starts with the address the application's authorizations are sent to, and then the name it calls itself.

![The Connected Apps section, listing one app with its address, name, scopes and Revoke button](images/settings-connected-apps.png)

Each app shows:

- **Address:** where the application receives its authorizations, for example `https://claude.ai`, or `http://127.0.0.1:...` for an application on your own computer. *Registration expired* means the application has been idle long enough that Monize forgot its registration; it registers again the next time it connects.
- **Calls itself:** the name the application gave when it registered.
- **Scopes:** **Read**, **Write**, or both.
- When you connected it, when it was last used, and when its access ends unless you allow it again.

Click **Revoke** and confirm to end an application's access right away. Its tokens stop working immediately, and to use it again you connect it again from the application. Revoking one app leaves the others, your API tokens and your password alone.

> **Not sure about an app?** If you do not recognize the address, revoke it. A link that opens Monize's consent screen when you did not start connecting an application yourself is a phishing attempt, whatever name it shows.

---

## Guided Tours

Monize ships short in-app walkthroughs of its features. **Settings > Guided Tours** lists every tour in one place, grouped by area (Getting started, Transactions, Investments, Reports, Settings): how many steps it has, which release added it, and whether you have taken it, left it early, or not seen it yet.

![The Guided tours page](images/settings-guided-tours.png)

- **Start** runs a tour; **Retake** runs one you have already finished
- Press **Escape** to leave a tour at any point, and pick it up again from this page
- A tour that needs data you do not have yet says so instead of failing -- for example, *"Add an account first -- this tour walks through recording a transaction."*
- **Reset tour progress** (under **Start over**) clears every recorded tour so they are offered again from the dashboard and after an update

Tours are also offered from the dashboard, from the Getting Started flow, and from the What's New notes after an upgrade.

Under Getting started, **Getting the most out of Monize** follows the introduction. It takes you to features that are easy to miss and lets you try each one where it lives: the **Payee Lookup** section of Settings, where Google Places is switched on (with its 1,000 free lookups a month); the **Email Receipts** page and its tabs; the abbreviation fields of a new payee and a new category; the **Date** field of a new transaction, where you type a date such as *Apr 5* and try the date-field keys, quick fill and the amount calculator; **Quick Add**, where you type a line such as *12.50 coffee yesterday*; the **Rules** page; the recent changes behind the header's clock, with **Undo** and **Redo**; and the command palette, opened from the header's search or with **Ctrl+K**. Nothing you type is saved unless you save it, and the tour moves on once you close each form or dialog. Without an account the transaction form cannot open, so its tips are shown as cards instead, and Quick Add is left out. The tour ends here, beside **Guided Tours**. A tip with more to it carries a link that opens its guide section in the help panel, or starts that feature's own tour; following a link ends this tour, and you can take it again from this page.

---

## Help and Support

**Settings > Help & Support** collects the places to get help:

![The Help & Support card in Settings](images/settings-help.png)

| Link | What it is |
|------|------------|
| **Create a support backup** | A de-identified, encrypted copy of your data for a maintainer (see below) |
| **GitHub** | The source code |
| **Open an Issue** | Report a bug or request a feature |
| **Discussions** | Ask questions and share ideas with the community |
| **Documentation** | These guides, opened in the help panel (see [Getting Help in the App](getting-started.md#getting-help-in-the-app)). **Open on monize.net** beside it opens the same guides in a new browser tab |

Most pages also carry a help icon beside their title that opens the matching part of this documentation in the help panel.

### Support Backup

A **support backup** lets you hand a maintainer a file that reproduces your bug without handing over your finances. It is a normal backup with the identifying content removed:

- **Names are masked** -- the first and last two characters are kept
- **Notes, descriptions and account numbers are removed**
- **The record of deleted transactions is left out**, because it holds free text and a full copy of each row
- **Every private amount is multiplied by a single hidden factor**, while public values (exchange rates, security prices, interest rates) are left intact so the data still behaves correctly
- **Dates, frequencies and structure are preserved**, which is what makes bugs still reproduce
- The file is **always encrypted** with the password shown in the dialog, and restores like any other backup

![The support backup dialog](images/settings-support-backup.png)

Options before generating:

| Option | Description |
|--------|-------------|
| **What to include** | Investments, scheduled transactions, budgets, reports and projections, import column mappings, auto-backup settings |
| **Include security price and split history** | Off by default -- a full price series, or the dates of its splits, matches public market data and can identify a masked ticker. Turn it on only when the bug concerns prices, splits or valuations |
| **Limit to specific accounts** | Leave everything unchecked to include every account. Picking a subset also pulls in the accounts and payees they reference. |
| **Date range** | Optional. Opening balances are adjusted so the trimmed file still reconciles. |
| **Amount multiplier** | Any non-integer greater than 1. **Regenerate** picks a new one. |
| **Encryption password** | Filled in for you; **Regenerate** picks a new one, or type your own of at least 8 characters. Monize asks you to confirm you saved it before generating -- it is stored nowhere and cannot be recovered. |

**Preview** shows a before/after sample of the masking so you can see exactly what a maintainer would receive.

> **Do not share the multiplier.** It is the key that reverses the hidden amounts. Send the encryption password through a separate channel from the file itself.
>
> This protects against casual exposure, not against someone who already knows you -- dates, frequencies and structure are preserved.

---

## About

**Settings > About** reports what this instance is running:

![The About section](images/settings-about.png)

| Item | Description |
|------|-------------|
| **Version** and **API version** | The web app's and the backend's versions. Click the version to read its release notes. If the two differ, Monize warns you -- it usually means an upgrade only partly rolled out and the lagging service needs a restart or redeploy. |
| **Updates** | Whether a newer release exists, with a link to it. Controlled by `UPDATE_CHECK_ENABLED` on the server. |
| **What's new** | This version's release notes, read without leaving the app |
| **All releases** | Every release and its notes on GitHub |
| **Licence** | Monize is free software under the GNU AGPL v3 |
| **Security policy** | How to report a vulnerability privately |
| **Copy diagnostics** | Copies version, browser and locale details to paste into a bug report |

---

## Backend Connectivity

If the Monize backend becomes unavailable (e.g., during a server restart or network issue), the frontend automatically detects the outage and displays a notification banner.

### How It Works

1. When any API call receives a **502 status** or **no response** (network error), the frontend enters "backend down" mode
2. A red banner appears at the top of the page: *"Connection Lost -- Unable to reach the server. Retrying automatically..."*
3. The frontend polls the backend health endpoint (`/health/live`) every **5 seconds**
4. When the backend responds successfully, the page reloads automatically to restore normal operation

This prevents false logouts during temporary backend outages -- instead of being redirected to the login page, you see a clear status message and automatic recovery.

---

## Security Architecture

Monize implements comprehensive security measures:

### Authentication

| Feature | Implementation |
|---------|---------------|
| **Password Hashing** | bcrypt with salt rounds |
| **Password Breach Check** | HaveIBeenPwned k-anonymity API on registration and password reset |
| **Account Lockout** | 5 failed attempts triggers lockout with exponential backoff, capped at 4 hours |
| **Access Tokens** | JWT with 15-minute expiry |
| **Refresh Tokens** | Rotating tokens with family-based replay detection. 1 day by default, or `REMEMBER_ME_DAYS` (default 30) with "Keep me signed in". |
| **TOTP Encryption** | Per-user unique salt (not shared secret) |
| **2FA Backup Codes** | 12 single-use codes, bcrypt-hashed, generated on 2FA setup |
| **Trusted Devices** | 14-day device trust, SHA-256 hashed, revocable |
| **Personal Access Tokens** | Scoped (read/write), 90-day default expiry, SHA-256 hashed, revocable; usable on the REST API's data routes but not on sign-in, admin, backup or sharing routes |
| **Rate Limiting** | 100 req/min global, 3-5 per 15 min on auth endpoints |
| **Forced 2FA** | `FORCE_2FA=true` makes 2FA mandatory; OIDC logins must assert MFA at the provider |
| **Step-Up Re-Authentication** | High-sensitivity actions (creating an access token, emergency access) re-prompt for your strongest factor (password, TOTP, or a fresh OIDC sign-in) and issue a short-lived token scoped to that action alone |
| **Secrets at Rest** | `ENCRYPTION_KEY` encrypts AI provider keys, Google Places keys, bank sync credentials, mailbox credentials, emergency-access credentials, the push key pair, and the key automatic backups are encrypted with |

### Data Protection

| Feature | Implementation |
|---------|---------------|
| **User Isolation** | All database queries filter by userId |
| **Input Validation** | DTO validation with whitelist mode (rejects unknown fields) |
| **SQL Injection** | Parameterized queries via TypeORM |
| **Row-Level Security** | Optional database-enforced per-user isolation beneath the app-level filtering (`RLS_MODE=off\|shadow\|enforce`) |
| **XSS Protection** | No dangerouslySetInnerHTML, HTML escaping in emails |
| **CSRF** | Token validation with httpOnly cookies |

### HTTP Security Headers

| Header | Value |
|--------|-------|
| **Content-Security-Policy** | Restrictive CSP with style-src and script-src whitelist |
| **Strict-Transport-Security** | max-age=31536000; includeSubDomains |
| **X-Content-Type-Options** | nosniff |
| **X-Frame-Options** | DENY |
| **Referrer-Policy** | strict-origin-when-cross-origin |
| **Cross-Origin-Opener-Policy** | same-origin |
| **Cross-Origin-Resource-Policy** | same-origin |
| **Permissions-Policy** | Restrictive policy |

#### Plain HTTP Deployments

If you are running Monize over plain HTTP without a reverse proxy such as Traefik, set the `DISABLE_HTTPS_HEADERS` environment variable to `true`:

```bash
DISABLE_HTTPS_HEADERS=true
```

This disables two headers that require HTTPS to function correctly:
- **Strict-Transport-Security (HSTS)** -- Forces browsers to use HTTPS; invalid over HTTP
- **Cross-Origin-Opener-Policy (COOP)** -- Can cause issues with HTTP-only deployments

It also disables the `Secure` flag on authentication cookies so they work over plain HTTP.

> **Do not use in production with HTTPS.** Only set this when HTTPS is not available at the application level.

### Encryption Key

> [!NOTE]
> **Monize for Windows and macOS:** the key is created on first start and kept encrypted for your user account; you never set it. Save a copy with **Export recovery key...** in the menu of the Monize icon ([Windows](windows.md#the-recovery-key), [macOS](macos.md#the-recovery-key)).

Everything Monize stores encrypted at rest -- AI provider API keys, Google Places API keys, bank sync and mailbox credentials, emergency-access credentials, the instance push key pair, and the key that automatic backups are encrypted with -- is protected by a single deployment secret:

```bash
ENCRYPTION_KEY=  # minimum 32 characters; generate with: openssl rand -hex 32
```

This is **strongly recommended and will be required in a future release**. Today the backend starts without it and warns on every boot; while it is unset, automatic backups are written **unencrypted**, AI and Google Places keys and bank sync credentials cannot be stored, emergency access cannot be enabled, and browser push cannot be configured.

> **Keep this value safe, and keep it the same.** Changing or losing it does not re-encrypt anything -- every secret already stored becomes unreadable, and automatic backups stop until each user signs in again. Back it up wherever you keep your other deployment secrets.

`ENCRYPTION_KEY` was formerly called `AI_ENCRYPTION_KEY`. The old name is still read (and still wins if both are set), so an existing deployment upgrades without re-keying anything; set `ENCRYPTION_KEY` to the *same* value to move over.

---

## Shared Access (Delegated Users)

Monize lets you grant another person scoped access to your accounts without sharing your password. Delegates have their own login and see only the accounts, sections, and shared data you have explicitly granted. While viewing your data, a delegate sees an always-visible "Viewing: [Your Name]" banner with a context switcher.

Navigate to **Settings > Shared Access** to invite a delegate, configure per-account and section permissions, reset a delegate's password, or remove access.

For complete documentation -- including the invitation flow, permission tabs, the delegate's view, and how Shared Access interacts with two-factor authentication -- see the dedicated [Shared Access](shared-access.md) page.

---

## Emergency Access

Emergency Access is a "dead-man's switch" that automatically grants designated trusted contacts the ability to take over your account if you do not sign in for an extended period. It is intended for incapacitation or worst-case scenarios where a partner, family member, or executor needs access to your financial records on your behalf.

Navigate to **Settings > Emergency Access** to enable the feature, add contacts, set the inactivity thresholds, and write an optional encrypted message that contacts will see when they claim access.

For complete documentation -- including how grants work, the claim flow for contacts, the encrypted message and step-up authentication, and how to clear an accidental grant -- see the dedicated [Emergency Access](emergency-access.md) page.

---

## Backup and Restore

**Settings > Backup & Restore** covers your own manual export and restore. Scheduled automatic backups are an administrator setting on [Admin > Backups](#automatic-backups-admin). For complete documentation, see the dedicated [Backup and Restore](backup-and-restore.md) page.

---

## Danger Zone

The Danger Zone section at the bottom of **Settings** provides options to delete your financial data or your entire user account. These actions are irreversible.

![The Danger Zone section](images/settings-danger-zone.png)

### Delete Data

**Delete Data** removes your financial data while keeping your user account intact. This is particularly useful when migrating from [Quicken](importing-from-quicken.md) or [Microsoft Money](importing-from-microsoft-money.md) -- if an import did not go as expected, you can wipe the data and start over without recreating your user account or reconfiguring your settings.

Navigate to **Settings**, scroll to **Danger Zone**, and click **Delete Data...**. The section expands to show what will be deleted and asks you to confirm.

![The Delete Data confirmation with its optional deletions](images/settings-delete-data.png)

#### What Is Always Deleted

The following data is always removed when you delete data:

- All transactions and transaction splits
- All scheduled/recurring transactions
- All securities, security prices, holdings, and investment transactions
- All budgets, budget periods, budget categories, and budget alerts
- Monthly account balance summaries (net worth snapshots)
- Custom reports
- [Saved filters](transactions.md#saved-filters)
- Tags
- Import column mapping presets
- Action history (undo/redo)
- The record of [deleted transactions](transactions.md#deleted-transactions)
- AI insights and usage logs
- Transaction rules
- Financial institutions

#### Optional Deletions

You can optionally choose to also delete:

| Option | What It Does |
|--------|-------------|
| **Accounts** | Deletes all financial accounts, and the investment reports and Monte Carlo scenarios that name an account (one that names none stays). If unchecked, accounts are kept but their balances are reset to the opening balance, and their reconciliation statements and the statements' files are deleted. Account documents are kept. |
| **Categories** | Deletes all categories. References to categories on payees and accounts are cleared first. |
| **Payees** | Deletes all payees and payee aliases. |
| **Currency preferences** | Deletes saved exchange rate preferences. |

> **Migration Tip:** If you are re-doing an import from Quicken or Microsoft Money, check all four optional boxes to get a completely clean slate. If you only want to re-import transactions but keep your account structure, leave "Accounts" unchecked -- account balances will be reset to their opening balance automatically.

#### Confirmation

- **Password users:** You must enter your password to confirm the deletion, then click **Confirm Delete Data**
- **SSO (OIDC) users:** You must re-authenticate with your identity provider (**Re-authenticate and Delete**)

The operation runs inside a database transaction -- if an error occurs, no data is deleted.

Once the data is deleted, this browser also forgets the filters, selected accounts and other choices it remembered for your pages (for example the payee and category filters on **Bills & Deposits**), so every page starts fresh. Your theme, row density, hidden columns, sort order and other display settings are kept. **Start fresh** on an import does the same.

### Delete Account

**Delete Account** permanently deletes your entire user account and all associated data. After deletion, you are logged out and redirected to the login page. The automatic backups the server holds for your account in its current backup location are deleted too. Copies already sent to an off-machine destination, and backups left in a location the administrator has since moved away from, are not deleted; the administrator removes those.

Navigate to **Settings**, scroll to **Danger Zone**, and click **Delete Account**.

To confirm:
1. Type **DELETE** in the confirmation field
2. Enter your password (or re-authenticate via SSO)
3. Click **Confirm Delete**

> **Note:** You cannot delete your account if you are the last admin user. Assign the admin role to another user first.

> **Note:** You cannot delete your account while you own a shared-expense group that other members have joined. Transfer the ownership of the group first.

> **If you are a delegate of another account:** deleting removes your own data, but your login and the shared access others granted you are kept so the delegation keeps working -- you become a delegate-only user. To end that access, ask the owner to remove you from their [Shared Access](shared-access.md) list first.

---

## Admin Features

Users with the **admin** role have an **Admin** menu in the header with three pages: **User Management**, **Notification Settings** and **Backups**. The first account registered on an instance becomes its administrator.

### User Management

Navigate to **Admin > User Management** to manage application users.

![The User Management page listing every account](images/admin-user-management.png)

Each user is listed with their **Role**, sign-in **Provider** (Local or SSO), **Status**, **Last Login**, and how much storage their **Backups** and **Attachments** take. Sort by any of the first five columns.

Admin capabilities:

- **Add a user** (see below)
- **Change a role**: pick **Admin** or **User** in the user's **Role** list and confirm (**Promote to Admin** / **Demote to User**). You cannot change your own role.
- **Disable or enable** an account: click its **Active** / **Disabled** status. A disabled user cannot sign in, and every session, access token and connected app of theirs stops working.
- **Reset Password**: sets a temporary password, shown to you once, which the user must change at their next login. Offered for accounts that sign in with a password.
- **Reset 2FA**: switches off the user's two-factor authentication, deletes their backup codes and trusted devices, and signs them out everywhere, for someone who has lost their authenticator and backup codes. They can then sign in with their password and set up 2FA again.
- **Unlink SSO**: turns an SSO account into a local one with a temporary password, shown to you once. A later SSO sign-in with the same email address can link it again.
- **Delete** an account and all its data. If the user is also a delegate of someone else, their own data is removed but their login and delegate access remain.

Your own row shows **(you)** and offers none of these actions.

### Adding Users

Admins can create new user accounts directly from the User Management page. Click **+ New User** to open the **Add User** form.

![The Add User dialog](images/admin-add-user.png)

#### Required Fields

| Field | Description |
|-------|-------------|
| **Email** | The new user's email address (must be unique) |

#### Optional Fields

| Field | Description |
|-------|-------------|
| **First name** | The user's first name |
| **Last name** | The user's last name |
| **Role** | **User** (default) or **Admin** |

#### Credential Methods

Under **Credentials**, choose one of three methods for setting the new user's initial credentials, then click **Create User**:

| Method | Description |
|--------|-------------|
| **Send an email invite to set a password** | Sends the user an invite link to set their own password. The link expires after 24 hours and can only be used once. Requires SMTP to be configured. |
| **Set a password now** | You provide a password at creation time. The password must be at least 12 characters and include an uppercase letter, a lowercase letter, a number, and a special character. |
| **Generate a temporary password** | A temporary password is generated and displayed to you once after creation. Share it with the user out-of-band (e.g., in person or via a secure message). The user will be required to change it on first login. |

> **Note:** The email invite option is only available when SMTP is configured on the server. If SMTP is not configured, it will be greyed out and the default will be "Set a password now".

#### Upgrading Delegate-Only Users

If a user already exists as a [delegate](shared-access.md) (someone who was granted shared access but never created a full account), creating an account with the same email address will upgrade them to a full user while preserving all existing delegations. The password and sessions they had as a delegate stop working: they sign in with the password you set, or choose one through the invite link. Two-factor authentication on the delegate login is switched off, and they can set it up again from Settings.

### Instance Notification Settings

Navigate to **Admin > Notification Settings** to configure the delivery channels this Monize instance offers and the push identity behind them. Devices, test notifications and per-notification preferences belong to each account and are managed in Settings -- an administrator configures the instance and never sends to, or sees, another person's notifications.

![The admin Notifications page with the delivery channels and the Web Push identity](images/admin-notifications.png)

#### Delivery Channels

Each channel shows whether it is **On**, **Off** or **Unavailable**.

| Channel | Notes |
|---------|-------|
| **In-app notifications** | The bell in the header. Always on and cannot be switched off: it is where a notification lives even when every other channel fails. |
| **Browser push** | Notifications delivered to a phone or desktop even when Monize is closed. Needs no Firebase, Google Play or Apple Developer account. Turn it on or off for the whole instance with **Enable browser push for this instance**. |
| **Email** | Bill reminders, budget digests and system alerts. Unavailable until the SMTP environment variables are set. |
| **ntfy and UnifiedPush** | The same encrypted push, delivered to a self-hosted UnifiedPush distributor instead of a browser vendor's service. It shares the instance's push key pair and switch, so it is unavailable while browser push is off. |

#### Web Push Identity

The page shows the instance's push **Key fingerprint**, when it was **Generated**, and how many **Registered devices** there are (active and retired).

**Rotate key pair** replaces the instance's key pair. Every registered device stops being reachable and has to turn push on again, so rotate only if the key may have been exposed -- or to recover from a key pair the server can no longer decrypt.

| Message | What to do |
|---------|-----------|
| *"This instance has no push key pair. Set `ENCRYPTION_KEY` and restart."* | Monize generates the pair itself on the next start once the key is present |
| *"This instance cannot decrypt its stored push key pair."* | Usually `ENCRYPTION_KEY` changed under a live database, or a backup was restored onto a different instance. Rotate the key pair to recover; every device registers again. |
| *"This instance has no `ENCRYPTION_KEY`, so it cannot open the push key pair it stored."* | Rotating will not help. Set `ENCRYPTION_KEY` in the deployment and restart, and push works again with the existing devices. |

<a id="automatic-backups-admin"></a>

### Automatic Backups

Navigate to **Admin > Backups** to configure scheduled backups for the whole deployment: one schedule, storage location and three-tier retention policy that applies to every account, each into a folder of its own. The page also offers **Validate** for the folder, **Back Up Every Account Now**, and the status of the last run. What the scheduler writes is a compressed per-user backup of each account's own records, not a full PostgreSQL dump. Full documentation of every field is on the [Backup and Restore](backup-and-restore.md#automatic-backups) page.

> **Note:** The admin section only appears in the navigation if your user account has the admin role.

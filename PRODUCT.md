# Product

<!-- impeccable:product-schema 1 -->

Product facts that design work must preserve. The primary user, the positioning and the accessibility target were confirmed by the maintainer on 2026-12-26; the rest is taken from the repository, and the document named beside a fact is its source.

## Platform

web

One responsive web app, also installable as a PWA. Monize for Windows and Monize for Mac are Electron shells around the same web app (`desktop/README.md`), not native interfaces.

## Users

**Primary: the meticulous record-keeper.** Someone coming from Microsoft Money or Quicken who enters, categorizes and reconciles every transaction, often with decades of history. They know where each amount went, forecast months ahead, and notice when a balance is off. When needs conflict, dense registers and exact figures win over guidance and simplicity.

**Secondary:**

- Self-hosters who run Monize on their own server with Docker or Kubernetes.
- Households: people who share accounts, or who give someone else access to theirs.
- People with one PC or Mac and no server, who use the desktop download.

## Product Purpose

Monize replaces Microsoft Money and Quicken. It exists because the maintainer used Money from 1995 and found no replacement that covered every account type, several currencies, a phone and self-hosting (`README.md`, "Why This Exists?").

Success is a user who retires their old software: the full history is in Monize, the balances match the source, and daily entry and reconciling happen here.

## Positioning

**Complete in one place.** Banking, investments, loans and mortgages, budgets, bills, taxes and warranties live in one self-hosted ledger, where other products cover only part of that.

Supporting facts, in no confirmed order:

- It reads a complete Microsoft Money `.mny` file, a KMyMoney file or a Quicken QIF export. For Money and KMyMoney files it then reconciles every balance against the source.
- The data stays in the user's own database. There is no telemetry, no analytics and no crash reporting (`PRIVACY.md`).
- The code is open source under the AGPL-3.0.

## Operating Context

- **Long sessions at a desktop:** entering transactions one after another, reconciling against a statement, importing files, working through reports.
- **Short sessions on a phone:** adding a transaction, scanning a receipt, checking a balance or an upcoming bill.
- **Surfaces:** the app (`frontend/`), the marketing site and the user guide (`website/`, the guide also opens inside the app), and a public demo at `demo.monize.net` that resets daily.
- **Materials users bring:** bank and brokerage exports, Money, Quicken and KMyMoney files, receipts, statements and order-confirmation emails.
- **Several people on one instance:** administrators, users, delegates with limited permissions, and joint accounts.

## Capabilities and Constraints

- **Reference screens:** Transactions, Investments, Securities, Currencies, Accounts and the New/Edit Transaction dialog. A new screen follows the reference screen of its kind, not the most recently merged one (`docs/frontend/screens-and-dialogs.md`).
- **Four UI styles:** Standard, Folio, Pebble and MS Money. A style decides shape and a palette decides colour, each in light and dark. A change to a shared component has to work in all four (`docs/frontend/theming.md`).
- **User-chosen colours are data.** Themes never recolour tags, categories or payees.
- **Every user-facing string is translated,** so layouts must hold longer text. Numbers and dates follow the reader's own preference.
- **Phone layouts are designed, not shrunk:** tables become cards, and a bottom tab bar replaces the header navigation.
- **An unknown figure is shown as unknown.** A partial sum is never labelled a total, and the screen says what is missing and how to supply it (`docs/financial-calculation-contract.md`).
- **The browser talks only to the Monize server.** The app loads no third-party fonts, scripts or images from the browser (`PRIVACY.md`).
- **AI is optional.** The user or the administrator supplies the provider, and the user confirms changes the assistant proposes.

**Terminology:** register, reconcile, payee, split, transfer, bills and deposits, institution, security, holding. "UI style" and "colour theme" are separate settings. "MS Money" names the UI style and a palette; "Microsoft Money" names the original software.

**Undecided:**

- Whether the marketing site follows the app's look or keeps its own.
- The order of the supporting facts under Positioning.

## Brand Commitments

- **Name:** Monize.
- **Logo:** `frontend/public/icons/monize-logo.svg`, with a transparent version beside it.
- **Voice in the app:** plain, short and literal. Labels name the field, buttons name the action, and errors start with "Failed to" (`docs/frontend/screens-and-dialogs.md`, "Wording"). No emojis.
- **Voice on the marketing site:** more playful and opinionated ("Everything a finance nerd asked for"), but specific and factual.
- **Candour about how it is made:** the README says openly that the project is written by AI and what that means for risk. Do not soften or hide this.

## Evidence on Hand

- **Screenshots and recordings:** `docs/images/readme/` for the README, `website/docs/images/` for the guide.
- **Live demo:** `demo.monize.net`, with sample data.
- **Migration story:** the maintainer moved more than 30 years of their own Microsoft Money data into Monize and reports no errors or discrepancies (`README.md`). It is one person's account, not a benchmark.
- **Release history:** `docs/release-notes/`.
- **Counts** (reports, languages, widgets, AI tools) change with releases. Take them from the current source, never from this file or from older copy.

**Not available, so never invent:** customer testimonials, user numbers, press quotes, performance benchmarks, security certifications.

## Product Principles

1. **Serve the record-keeper first.** Density, exact figures and fast entry win when they conflict with simplicity. Help stays one step away, in tooltips and the guide.
2. **One ledger, not a set of tools.** A new area works from the same accounts, transactions and categories, and looks like it belongs with the rest.
3. **Never present a guess as a fact.** Show what is known, name what is missing, and say how to supply it.
4. **Familiar beats novel.** Follow the reference screens and the shared components before designing something new.
5. **The data belongs to the user.** Keep it on their server, exportable, and out of third-party hands unless they choose otherwise.

## Accessibility & Inclusion

**Target: WCAG 2.2 AA for new and changed screens.** This is a goal for future work, not a claim that the whole app conforms today; no full audit is on record.

Already in place, and not to be lost:

- High contrast and Colour-blind safe palettes in every UI style. Changing style never switches a reader off them.
- Clickable table rows and the calendar work from the keyboard, with visible focus for keyboard users.
- Help that opens by touch and keyboard, not only on hover.
- Animations that respect the reduced-motion setting.
- The interface in many languages, chosen at sign-in or in Settings.

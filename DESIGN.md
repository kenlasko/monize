---
name: Monize
description: A working ledger for personal finance, dense, exact and quiet, in four styles and many palettes.
colors:
  accent-blue: "oklch(54.6% 0.245 262.881)"
  accent-blue-hover: "oklch(48.8% 0.243 264.376)"
  accent-blue-pressed: "oklch(42.4% 0.199 265.638)"
  accent-blue-fill-dark: "oklch(62.3% 0.214 259.815)"
  accent-blue-text-dark: "oklch(70.7% 0.165 254.624)"
  accent-blue-tint: "oklch(93.2% 0.032 255.585)"
  income-green: "oklch(52.7% 0.154 150.069)"
  income-green-dark: "oklch(79.2% 0.209 151.711)"
  expense-red: "oklch(57.7% 0.245 27.325)"
  expense-red-dark: "oklch(70.4% 0.191 22.216)"
  caution-amber: "oklch(55.5% 0.163 48.998)"
  caution-amber-dark: "oklch(82.8% 0.189 84.429)"
  chart-income: "#10b981"
  chart-expense: "#ef4444"
  chart-warning: "#f59e0b"
  card: "#ffffff"
  card-dark: "oklch(27.8% 0.033 256.848)"
  page: "oklch(98.5% 0.002 247.839)"
  page-dark: "oklch(21% 0.034 264.665)"
  control-tint: "oklch(96.7% 0.003 264.542)"
  hairline: "oklch(92.8% 0.006 264.531)"
  hairline-dark: "oklch(37.3% 0.034 259.733)"
  field-edge: "oklch(87.2% 0.01 258.338)"
  ink: "oklch(21% 0.034 264.665)"
  ink-dark: "oklch(96.7% 0.003 264.542)"
  muted-ink: "oklch(55.1% 0.027 264.364)"
  muted-ink-dark: "oklch(70.7% 0.022 261.325)"
typography:
  display:
    fontFamily: "Inter, system-ui, sans-serif"
    fontSize: "3rem"
    fontWeight: 800
    lineHeight: 1
    letterSpacing: "-0.025em"
    fontFeature: "tnum"
  headline:
    fontFamily: "Inter, system-ui, sans-serif"
    fontSize: "1.875rem"
    fontWeight: 700
    lineHeight: "2.25rem"
    letterSpacing: "-0.025em"
  title-dialog:
    fontFamily: "Inter, system-ui, sans-serif"
    fontSize: "1.5rem"
    fontWeight: 700
    lineHeight: "2rem"
  title:
    fontFamily: "Inter, system-ui, sans-serif"
    fontSize: "1.125rem"
    fontWeight: 600
    lineHeight: "1.75rem"
  control:
    fontFamily: "Inter, system-ui, sans-serif"
    fontSize: "1rem"
    fontWeight: 500
    lineHeight: "1.5rem"
  body:
    fontFamily: "Inter, system-ui, sans-serif"
    fontSize: "0.875rem"
    fontWeight: 400
    lineHeight: "1.25rem"
    fontFeature: "tnum"
  label:
    fontFamily: "Inter, system-ui, sans-serif"
    fontSize: "0.75rem"
    fontWeight: 500
    lineHeight: "1rem"
    letterSpacing: "0.05em"
rounded:
  sm: "4px"
  md: "6px"
  lg: "8px"
  pill: "9999px"
spacing:
  "1": "4px"
  "2": "8px"
  "3": "12px"
  "4": "16px"
  "6": "24px"
  "8": "32px"
components:
  button-primary:
    backgroundColor: "{colors.accent-blue}"
    textColor: "{colors.card}"
    typography: "{typography.control}"
    rounded: "{rounded.md}"
    padding: "8px 16px"
  button-primary-hover:
    backgroundColor: "{colors.accent-blue-hover}"
  button-primary-active:
    backgroundColor: "{colors.accent-blue-pressed}"
  button-outline:
    backgroundColor: "{colors.card}"
    textColor: "oklch(37.3% 0.034 259.733)"
    typography: "{typography.control}"
    rounded: "{rounded.md}"
    padding: "8px 16px"
  button-outline-hover:
    backgroundColor: "{colors.page}"
  button-ghost:
    textColor: "oklch(37.3% 0.034 259.733)"
    typography: "{typography.control}"
    rounded: "{rounded.md}"
    padding: "8px 16px"
  button-ghost-hover:
    backgroundColor: "{colors.control-tint}"
  button-danger:
    backgroundColor: "{colors.expense-red}"
    textColor: "{colors.card}"
    typography: "{typography.control}"
    rounded: "{rounded.md}"
    padding: "8px 16px"
  field:
    backgroundColor: "{colors.card}"
    textColor: "{colors.ink}"
    rounded: "{rounded.md}"
    padding: "8px 12px"
  nav-link-current:
    backgroundColor: "{colors.accent-blue-tint}"
    textColor: "{colors.accent-blue-hover}"
    rounded: "{rounded.md}"
    padding: "8px 12px"
  segmented-group:
    backgroundColor: "{colors.control-tint}"
    rounded: "{rounded.md}"
    padding: "2px"
  segment-on:
    backgroundColor: "{colors.card}"
    textColor: "{colors.ink}"
    rounded: "{rounded.sm}"
    padding: "4px 12px"
  card:
    backgroundColor: "{colors.card}"
    rounded: "{rounded.lg}"
    padding: "24px"
  table-header:
    textColor: "{colors.muted-ink}"
    typography: "{typography.label}"
    padding: "12px 16px"
  table-cell:
    textColor: "{colors.ink}"
    typography: "{typography.body}"
    padding: "12px 16px"
  badge:
    backgroundColor: "{colors.control-tint}"
    rounded: "{rounded.pill}"
    padding: "2px 8px"
---

# Design System: Monize

This file covers the app in `frontend/`, not the marketing site, which has its own stylesheet (`website/assets/css/styles.css`). The frontmatter holds the Standard style on the default palette, the look a new user sees. Names ending in `-dark` are the dark-mode values. The rules behind each component live in `docs/frontend/`; this file says what the result looks like.

## Overview

**Creative North Star: "The Working Ledger"**

Monize is a tool people keep open and write in every day. Rows, columns and aligned figures come first, and everything else is there to help someone read them or add the next one. Decoration stays out of the way. A screen is good when a person with thousands of transactions can find one, trust the number beside it, and move on.

One set of components carries four UI styles. **Standard** is the plain, modern look. **Folio** is a ledger book, with serif titles, ink rules and banded rows. **Pebble** is blocks of colour with heavy type and pill controls. **MS Money** follows Microsoft Money's later releases, with a sky-blue header, section tabs and a task pane. Each is the same ledger, set differently, so a change that works in one style has to work in all four.

The look rejects three things. It isn't consumer fintech gloss: few rows, oversized numbers, celebrations and mascots. It isn't a stat-card template, where rows of identical cards push the table aside. And it doesn't borrow marketing-site effects such as gradient text, blurred orbs, hover-lift buttons and glow shadows.

**Key Characteristics:**

- Dense, scannable tables with three row densities
- Aligned digits everywhere, and money set plainly
- Neutral surfaces, with one accent used for action and position
- Green and red reserved in figures for direction, always with a sign
- Shape set by the UI style, colour set by the palette, both chosen by the user

## Colors

A cool neutral page and white cards with one strong blue, so the only loud colours on a screen are the ones carrying meaning.

### Primary

- **Accent Blue** (`oklch(54.6% 0.245 262.881)`, #155dfc, `--color-blue-600`): the primary button, the add button, links, the selected tab and a switch that is on. It deepens on hover (#1447e6) and again when pressed (#193cb8). In dark mode fills use #2b7fff and text uses #51a2ff.
- **Accent Blue Tint** (#dbeafe, `--color-blue-100`): the current section in the main navigation, with #1447e6 text.

### Secondary: money and status

- **Income Green** (#008236, `text-green-600`; #05df72 in dark mode): gains, deposits and success.
- **Expense Red** (#e7000b, `--color-red-600`; #ff6467 in dark mode): losses, payments, negative balances, errors and destructive buttons.
- **Caution Amber** (#bb4d00, `text-amber-600`; #ffb900 in dark mode): something the reader should check, such as a total that leaves out an amount it could not convert.
- **Chart colours** are separate tokens (`--chart-income` #10b981, `--chart-expense` #ef4444, `--chart-warning` #f59e0b and `--chart-1` to `--chart-10`), read through `frontend/src/lib/chart-colors.ts`.

### Neutral

- **Page** (#f9fafb; #101828 in dark mode) and **Card** (#ffffff; #1e2939 in dark mode): the two surface levels.
- **Hairline** (#e5e7eb; #364153 in dark mode): card edges, row dividers and tab rules. **Field Edge** (#d1d5dc) is one step stronger, for inputs.
- **Ink** (#101828; #f3f4f6 in dark mode): body text and ordinary amounts. **Muted Ink** (#6a7282; #99a1af in dark mode): labels, table headers and secondary text.
- **Control Tint** (#f3f4f6): the track of a segmented control, and hover on the page.

### Palettes

A palette redefines the gray and blue ramps, the card surface and the chart tokens, in light and dark (`frontend/src/app/themes.css`). Each UI style opens on its own companion palette: Standard on the default, Folio on `ledger`, Pebble on `studio` and MS Money on `moneyblue`. High contrast and Colour-blind safe are offered in every style.

### Named Rules

**The Two Axes Rule.** A style decides shape and a palette decides colour, and neither names the other's values. A component or style sheet uses ramp tokens, never a hex value, so every style works on every palette it offers.

**The Status Text Rule.** Write status text as `text-green-600`, `text-amber-600` or `text-red-600` and let the theme choose the shade. In light mode `frontend/src/app/globals.css` darkens those steps for text only: green and amber by one step on the default palette and two on every other, red by one step on every palette except the default. Fills, borders and charts keep the stock step.

**The Sign Rule.** Colour never carries direction alone. A negative amount keeps its minus sign or its Payment column, on screen and in charts. A balance stays in Ink until it is negative; only a gain or loss takes green.

**The User's Colour Rule.** Colours people pick for tags, categories and payees are their data. No palette or style changes them.

### Known gaps against WCAG 2.2 AA

Measured on the default palette against the 4.5:1 needed for text of this size, and 3:1 for graphics. Don't copy these pairs into new work, and don't cite them as precedent.

| Pair | Ratio |
|---|---|
| White label on the dark-mode primary button | 3.76:1 |
| White label on the dark-mode danger button | 3.81:1 |
| White label on a solid green or amber button (`bg-green-600`, `bg-amber-600`), light | 3.22:1, 3.20:1 |
| Small text written as `text-red-500`, light | 3.81:1 |
| Placeholder text (#99a1af) in a field, light | 2.60:1 |
| `--chart-income` on a card, light | 2.54:1 |
| `--chart-warning` on a card, light | 2.15:1 |
| Field Edge around an input on a card, light | 1.47:1 |

`frontend/src/test/theme-contrast.test.ts` lists the chart colours and the primary button as known debt. It also holds status text at 4.5:1 on every palette's light card and page. It doesn't check text at the 500 steps, placeholders, field edges, or the danger, green and amber buttons.

## Typography

**Display and Body Font:** Inter, falling back to the system sans. It is neutral and compact, and stays readable at 12 to 14 pixels, where most of the app lives.

**Label Font:** Inter in small, widely spaced capitals for table headers.

| Style | Headings and large figures | Body |
|---|---|---|
| Standard | Inter | Inter |
| Folio | Bodoni Moda | IBM Plex Sans, with IBM Plex Mono for marks |
| Pebble | Bricolage Grotesque | Instrument Sans |
| MS Money | Tahoma, then Verdana | the same, with the whole interface at 93.75% |

### Hierarchy

- **Display** (800, 3rem, line-height 1, tracking -0.025em; 2.25rem on a phone): the dashboard's headline figure. Folio and Pebble also set the main figure this large on a few other pages, such as Accounts and Investments.
- **Headline** (700, 1.875rem, tracking -0.025em): the page title, one per page. Folio and Pebble raise it to 2.5rem from 640px.
- **Dialog Title** (700, 1.5rem): the title of a dialog.
- **Title** (600, 1.125rem): card, widget and section headings.
- **Control** (500, 1rem): button labels at the default size, and field text. Compact buttons use 0.875rem.
- **Body** (400, 0.875rem, line-height 1.25rem): table cells, descriptions and most of the interface.
- **Label** (500, 0.75rem, tracking 0.05em, uppercase): table headers. Badges and hints use the same size without capitals.

### Named Rules

**The Tabular Rule.** Digits have equal width everywhere (`font-variant-numeric: tabular-nums` on the body). Amounts, rates, quantities and their headers align right, so a column can be compared at a glance.

**The One Headline Rule.** A screen has at most one display-size figure, and it is the number the screen is about. Pebble's dashboard, which also enlarges the next bill due, is the existing exception.

## Layout

Pages run the full width of the window, because a register needs its columns. Settings pages are the exception, capped at 56rem and centred.

- **Page frame:** one left and right margin for the header, the pinned bar and every page (`--page-gutter`: 4px, 6px from 640px, 12px from 1024px), with 24px above the content and 32px below.
- **Rhythm:** a 4px base. 8px sits between related controls, 12 to 16px between form fields and grid items, and 24px between sections and inside cards (16px on a phone).
- **Breakpoints:** 640, 768, 1024, 1280 and 1536px. Below 640px, tables become cards and forms use one column. Below 1280px, a bottom tab bar replaces the header navigation.
- **Dashboard:** one column, then 12 columns from 1024px, with 24px gaps. The user arranges and resizes the widgets.
- **List page, top to bottom:** page header with the primary action last, an optional summary row, a toolbar with search first, then the table. The summary supports the table and never replaces it.
- **Row density:** Normal (16px above and below each cell), Compact (8px) and Dense (4px), remembered for each view.

## Elevation & Depth

Nearly flat. Two surface levels and a hairline do most of the separating, a card adds a very soft shadow, and real shadows are kept for things that float. Folio, Pebble and MS Money remove the card shadow altogether.

### Shadow Vocabulary

- **Card, light** (`0 1px 2px 0 rgb(0 0 0 / 0.04), 0 2px 6px -1px rgb(0 0 0 / 0.07)`): every card, through `--shadow-card`.
- **Card, dark** (`inset 0 1px 0 0 rgb(255 255 255 / 0.05), 0 1px 2px 0 rgb(0 0 0 / 0.3), 0 2px 6px -1px rgb(0 0 0 / 0.3)`): a faint light along the top edge, through `--shadow-card-dark`.
- **Menu** (`0 10px 15px -3px rgb(0 0 0 / 0.1), 0 4px 6px -4px rgb(0 0 0 / 0.1)`): dropdowns, popovers, tooltips and the phone add button.
- **Dialog** (`0 20px 25px -5px rgb(0 0 0 / 0.1), 0 8px 10px -6px rgb(0 0 0 / 0.1)`): over a dimmed and slightly blurred page.

The app header and the phone tab bar are translucent and blur what scrolls beneath them, edged by a hairline instead of a shadow. A faint wash of the accent sits behind the page header and fades out before any table begins.

**The Lit From Above Rule.** In dark mode a card is raised by a light top edge over a dark drop, never by a glow around it.

## Shapes

Gently rounded in Standard. Corner size follows what the element is, and each UI style resets the whole set through the `--ui-radius-*` tokens. Sizes below assume a 16px root; MS Money's scale down with the rest of its interface.

| Element | Standard | Folio | Pebble | MS Money |
|---|---|---|---|---|
| Card | 8px | 2px | 24px | 4px |
| Button | 6px | 3px | pill | 3px |
| Field | 6px | 2px | 14px | square |
| Dialog | 8px | 2px | 28px | 4px |
| Badge | pill | 2px | pill | 2px |

- **Borders** are 1px hairlines. Folio adds 2px ink rules above and below its registers and under its titles.
- **Icons** are Heroicons outline, usually 16 to 24px. An account or payee shows its own logo in a round badge.
- **Radii are read from tokens** (`rounded-(--ui-radius-card)` and its siblings). The bare `rounded` and `rounded-full` utilities have fixed values that a style cannot reshape.

## Components

### Buttons

Solid, compact and quick to answer.

- **Shape:** 6px corners. Three sizes: small (6px 12px, 0.875rem), the most used, medium (8px 16px, 1rem) and large (12px 24px, 1.125rem).
- **Primary:** Accent Blue with white text. A screen or dialog has one, for the action that saves or creates.
- **Outline:** a white face with a Field Edge border. This is the everyday button and by far the most common.
- **Ghost, Secondary, Danger:** no fill until hover; solid gray (#4a5565); Expense Red for deleting.
- **States:** colours change over 150ms. A pressed button shrinks by 2%. Keyboard focus shows a 2px ring with a 2px offset. Disabled buttons drop to 50% opacity, and a loading button shows a spinner and cannot be pressed.
- **By style:** Pebble's buttons are pills with a heavier label. MS Money's are gray, bevelled Windows buttons.

### Inputs / Fields

- **Style:** white, a Field Edge border, 6px corners, 8px 12px padding and 1rem text. The label sits above in 0.875rem medium. Optional fields say "(optional)"; required fields have no marker.
- **Focus:** the border and a 1px ring turn accent (#2b7fff in light mode).
- **Error:** a red border, with the message below in 0.875rem red.
- **Disabled:** a gray fill with muted text.
- **On/off settings** use the toggle switch, not a checkbox.

### Cards / Containers

- **Style:** the card surface, 8px corners, a hairline edge and the card shadow. Padding is 16px on a phone and 24px above.
- **Use:** a card groups a chart, a widget, a form or a table. Records people scan and compare go in a table, not in a grid of cards.
- **By style:** Folio drops the box and opens the section with a serif title on an ink rule. Pebble makes it a borderless block. MS Money gives a dashboard widget a blue title bar.

### Tables and Registers

The signature component. Everything else on a list page exists to serve it.

- **Header:** Label type in Muted Ink. Sortable headers show an arrow and work from the keyboard.
- **Rows:** Body type, a hairline between rows and a light tint on hover. Row actions sit at the far right.
- **Phone:** at Normal density each row becomes a card with the date, the payee and the amount on its first line.
- **By style:** Folio bands alternate rows, groups them under tinted dates and rules the money columns from top to bottom. MS Money draws a full grid and stacks payee, category and memo.

### Navigation

- **Desktop:** a 64px translucent header with text links. The current section is a tinted pill in Standard, an accent underline in Folio, a raised segment in Pebble and a lit tab in MS Money.
- **Below 1280px:** a 64px bottom bar with up to three tabs the user picks, a raised 56px round add button and More.
- **Tabs** move between views of one page, with a 2px accent underline. A **segmented control** filters one list and shows counts. The two look different on purpose and are not interchangeable.

### Badges and Pills

- **Badge:** a small status label in a pale tint with dark text of the same hue, in gray, blue, green, red, amber or purple.
- **Category pill:** the user's own colour mixed at 15% for the fill and 85% for the text, with the category's icon if it has one.

### Dialogs

- **Style:** a large bold title at the top of the content, one primary button, and Cancel or Close in the button row. There is no corner X, no full-width divider and no introductory paragraph; help goes in a tooltip beside the title.
- **Motion:** the dialog fades in and grows from 95% over 200ms.

### Partial Totals

A figure that leaves something out carries an amber marker and an explanation beside it, naming what is missing. The caption changes too, so a partial sum is never shown as a total.

## Do's and Don'ts

### Do:

- **Do** start from the reference screens: Transactions, Investments, Securities, Currencies, Accounts and the New Transaction dialog.
- **Do** check every visual change in all four UI styles, in light and dark, at phone and desktop widths.
- **Do** use the shared components in `frontend/src/components/ui/` and the ramp tokens before writing any new style.
- **Do** align amounts right and keep their sign beside them.
- **Do** keep one primary button on a screen or dialog.
- **Do** respect reduced motion: pair every new transition or animation with its `motion-reduce` form.
- **Do** reach 4.5:1 for text and 3:1 for graphics and control edges on new and changed screens.

### Don't:

- **Don't** make it consumer fintech gloss: no celebration animations, no mascots, and no second display-size figure on a screen.
- **Don't** build a stat-card template. A summary row of cards may introduce a table; it never stands in for one.
- **Don't** bring in marketing-site effects: gradient text, blurred orbs, hover-lift buttons or glow shadows. The sign-in panel and the Trivia widget have a soft blurred glow today; don't add a third.
- **Don't** write a hex colour in a component or a chart.
- **Don't** theme the colours users chose for tags, categories and payees.
- **Don't** use a tooltip, a hover state or colour as the only way to learn something.
- **Don't** cite the most recently merged screen as precedent when it disagrees with a reference screen.

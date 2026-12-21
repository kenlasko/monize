---
title: "The MS Money style's type is 93.75% of the root, measured as the largest step that keeps the register's payees whole"
author: Node
date: 2026-12-21
branch: claude/issue-3181
cost: { minutes: 24, tokens: 147357 }
id: l-629d9228
scope: repo
status: active
src: agent
touches:
  - website/docs/images/settings-preferences.light.png
  - website/docs/images/settings-preferences.png
  - website/docs/images/ui-style-money-entry-form.png
  - website/docs/images/ui-style-money-entry-inline.png
  - website/docs/images/ui-style-money-register.png
  - website/docs/images/ui-style-money.png
  - frontend/src/app/ui-styles-money.css
  - frontend/src/components/settings/UiStyleSelector.test.tsx
  - frontend/src/components/settings/UiStyleSelector.tsx
  - frontend/src/i18n/messages/de/settings.json
---

## Decided
- Issue #3181: the Money UI style (now labelled "MS Money") used `font-size: 87.5%` on html, which read noticeably smaller than the other styles. It is now 93.75% (15px against 16px).
- One scale for every page. Settings could have used 100% through a page marker and `html:has(...)`, but the root font size drives the header and the Common tasks pane too, so they would change size on every navigation into or out of Settings.
- Issue #3181 renamed the Money UI style's label to "MS Money". The review flagged that the first pass updated only the user guide's two tables and left "Money" in image captions, the colour-theme paragraph, a Transactions section heading, its link text and a caption. Everything a reader sees in the guide now matches the picker; code comments and internal docs/specs may keep the old name.

## Tried and ruled out
- 100%: the register never overflows (its columns are fixed), but at 1280-1600px the Payee / Category / Memo column clips 5-6 cells of the demo register, against 1 at 93.75% and 0 at 87.5%. The clipped count is the measure, not table overflow, which stayed 0 at every scale.

## Watch out
- The README capture context (e2e/readme/settings.ts DESKTOP_CONTEXT) is colorScheme "dark", but the user guide's ui-style-money*.png pictures are light. Retake them with that context switched to "light" for the run, and do not commit the switch.

In the code: frontend/src/app/ui-styles-money.css (html[data-ui-style='money'] font-size); e2e/readme/03-desktop-features.spec.ts "the money UI style".
- Renaming a heading in website/docs/*.md changes its anchor. Grep the repo for the old anchor (website docs, frontend help links) and fix every link, then run `npm run docs:build` (regenerates *.html and search-index.json) and `npm run docs:check` in frontend/.

In the code: website/docs/transactions.md ("Entering Transactions in the MS Money Style", anchor #entering-transactions-in-the-ms-money-style), website/docs/settings-and-security.md (the one link to it); frontend/src/test/help-links.guard.test.ts and website-docs.test.ts cover the links.

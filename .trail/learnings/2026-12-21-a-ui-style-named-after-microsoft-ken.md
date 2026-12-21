---
title: "A UI style named after Microsoft Money can't be renamed by search and replace: read each bare \"Money\" to tell the style from the app"
author: Ken
date: 2026-12-21
branch: main
cost: { minutes: 5, tokens: 189196 }
id: l-3b296140
scope: repo
status: active
src: agent
touches:
  - README.md
  - docs/frontend/forms-and-formatting.md
  - docs/frontend/screens-and-dialogs.md
  - docs/frontend/tables-and-registers.md
  - docs/frontend/theming.md
  - docs/release-notes/1.24.0.md
  - docs/release-notes/README.md
  - website/docs/search-index.json
  - website/docs/settings-and-security.html
  - website/docs/settings-and-security.md
---

## Decided
After #3181 renamed the Money UI style to "MS Money", four places in the user guide and five in docs/frontend still used the old name, even though the earlier learning said the guide matched the picker. Each was a bare "Money" that reads like a mention of Microsoft Money ("Pebble or Money", "on narrower ones Money keeps the menus", "the Money register"). They were fixed by reading every hit in context, not by replacing text.

## Tried and ruled out
Replacing every bare "Money": the same pages use it for Microsoft Money itself ("laid out as Money's was", "printed as a Money statement"), for the Money In / Money Out cards, and for currency amounts (the "Money entry" section in docs/frontend). Changing those would make them wrong.

## Watch out
The style and its companion colour theme now share the name "MS Money", so a sentence that names both ("MS Money for Money") has to say which is the theme and which is the style. Plan and spec documents (docs/future-plans/ui-styles.md, docs/specs/money-transaction-entry.md) still say "the Money style"; they were left as they were.

In the code: find the hits with a lookbehind that skips "MS ", "MSN " and "Microsoft ", e.g. python re `(?<!MS )(?<!MSN )(?<!Microsoft )Money\b` over website/docs/*.md and docs/frontend/*.md, then judge each one. Rebuild with `npm run docs:build` in frontend/.

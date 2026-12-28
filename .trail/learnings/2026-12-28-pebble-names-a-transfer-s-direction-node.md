---
title: "Pebble names a transfer's direction in words on wide screens but keeps the arrow on phones"
author: Node
date: 2026-12-28
branch: claude/issue-3384
cost: { minutes: 1, tokens: 934 }
id: l-fa9aeb14
scope: repo
status: active
src: agent
---

## Decided
Pebble's transaction list names a transfer's direction in words because its category column has room for them. On phones it keeps the arrow the other styles use, which Ken asked for (no reason given) after hearing that the words cut account names short there.

In the code: `phoneTransferLabel` in `PebbleRegister.tsx` (below `sm`), `list.pebble.transferLabel` for the wider row and the side panel, `transferArrowLabel` in `transfer-label.ts`.

## Tried and ruled out
- The words at every width: on a 390px phone the category shares its line with the status, so "Transfer From: Primary Chequing" was cut to "Transfer From: Primar...".

## Watch out
- Both labels are in the DOM at once and CSS picks one, so a test has to check the visibility classes, not just the text.

---
title: Pebble transaction inspector fields live in PebbleRegister.tsx
author: Node
date: 2026-12-11
branch: claude/issue-2988
cost: { minutes: 2, tokens: 63289 }
touches:
  - frontend/src/components/transactions/TransactionList.uiStyles.test.tsx
  - frontend/src/components/transactions/variants/PebbleRegister.tsx
---

## Decided
The Pebble sidebar's field rows are in the Inspector function of frontend/src/components/transactions/variants/PebbleRegister.tsx (PebbleInspectorRow list). PebbleInspectorDetails.tsx holds only splits, attachments and warranties. Reference number reuses the existing transactions list.header.refNumber label, so no new locale strings.

## Tried and ruled out
A new "Reference Number" key: would force translating every locale for no gain.

## Watch out
A fresh worktree needs npm ci --ignore-scripts in frontend/ before vitest runs. Test with TZ=UTC.

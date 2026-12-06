---
title: "Account icon (#2843): AccountLogo is the one account mark; icon overrides the institution logo"
author: Node
date: 2026-12-06
branch: claude/issue-2843
cost: { minutes: 21, tokens: 196250 }
touches:
  - frontend/src/i18n/messages/de/accounts.json
  - frontend/src/i18n/messages/es/accounts.json
  - frontend/src/i18n/messages/fr/accounts.json
  - frontend/src/i18n/messages/hi/accounts.json
  - frontend/src/i18n/messages/id/accounts.json
  - frontend/src/i18n/messages/it/accounts.json
  - frontend/src/i18n/messages/ja/accounts.json
  - frontend/src/i18n/messages/ko/accounts.json
  - frontend/src/i18n/messages/nl/accounts.json
  - frontend/src/i18n/messages/pl/accounts.json
---

## Decided
- `accounts.icon` VARCHAR(50), a Lucide name like categories.icon; update DTO takes null or "" to clear (service stores `|| null`); propagated across a linked investment pair like institutionId; support-backup rule `keep`.
- `AccountLogo` (frontend/src/components/accounts/shared/AccountLogo.tsx) draws the icon in BrandLogo's round grey chip, else delegates to `InstitutionLogo`. `AccountPickerIcon` / `useAccountPickerIcon` take `icon`, so every picker built on them gets it free.
- Form: IconPicker in a `grid grid-cols-2` with Account Type; clear label "No icon". Edit sends null when emptied, create omits it.

## Tried and ruled out
- Adding an `icon` prop to `InstitutionLogo`: it also draws institutions themselves (InstitutionList, InstitutionAccountsManager header), which must never show an account's icon.

## Watch out
- Account marks are drawn in many places that do NOT go through AccountPickerIcon: AccountRow (two densities), AccountIdentity, AccountDetailShell, favourites (Standard `AccountMark`, Pebble `AccountAvatar`, Folio reuses AccountMark), and the option builders `accountSelectOption`, `toReceiptAccountOptions`, TradeAccountRulesFields, useAccountSwitcherItems, use-rule-options. Grep `institutionLogos.get(` / `institutionsById.get(` for any new site.
- Pebble keeps its letter disc and Standard/Folio the star when there is neither icon nor logo.

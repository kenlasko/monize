---
title: "An investment account can be closed with securities in it, and its shares are then held still"
author: Node
date: 2026-12-26
branch: claude/issue-3299
cost: { minutes: 1, tokens: 3314 }
id: l-899e8eb0
scope: repo
status: active
replaces: l-3a1a33
src: agent
---

## Decided
The maintainer asked on issue #3299 that every account type can be closed with a non-zero balance, investment accounts included, so the refusal over held securities is gone. What a closed account still holds keeps counting in every total (his 2026-11-17 rule), because the charts already read closed accounts and a valuation without them would disagree with the chart beside it. Lists and pickers still offer open accounts only.
A close must only stop the account moving afterwards. The cash checks cannot do that for shares, so every investment write compares the closed accounts' share ledger before and after and is refused if it changed.
Excluding an investment account from net worth covers both the brokerage and its paired cash account, because a user sees one account.
In the code: `loadValuedInvestmentAccounts`, `beginClosedLedgerGuard`, `accountCarriesBalanceSql`, migration `20261226165412_investment_pair_net_worth_exclusion.sql`.

## Tried and ruled out
Refusing every write that names a closed account: an old split bought from an open bank account must stay editable, and a dividend paid into an open account moves no shares.
Comparing rows without their replay order: saving a split again rewrites its rows later than a same-day stock split, and the share count changes although every row looks the same.
Reading only the accounts already closed when the write starts: a close that commits while a split delete waits for the lock was missed.

## Watch out
A new investment write path has to take the guard; `closed-ledger-guard.guard.spec.ts` fails for one that forgets it, but cannot see SQL whose table name is computed.
A repeat KMyMoney sync still writes to a closed account, because the sync was designed that way.
A stock split on a closed account needs the account reopened first.
The user's "delete all investment transactions" is not guarded on purpose.
Holdings of 0.0001 shares or more still count as held; a smaller residue does not.

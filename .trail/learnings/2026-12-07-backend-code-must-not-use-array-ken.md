---
title: "Backend code must not use Array.prototype.at: CI's type check rejects it even when a local check passes"
author: Ken
date: 2026-12-07
branch: main
cost: { minutes: 9, tokens: 26883 }
id: l-2464ba8e
scope: repo
status: active
src: agent
touches:
  - backend/src/transactions/transactions.service.spec.ts
---

## Decided
In backend source and specs, read the last element by index (`arr[arr.length - 1]`) rather than `arr.at(-1)`, and avoid other ES2022+ library methods (findLast, Object.hasOwn).

## Watch out
PR #2883 passed `npx tsc --noEmit` and `npm run typecheck` in a local worktree, then failed CI twice on the same line with TS2550 ("Property 'at' does not exist on type 'unknown[][]' ... change the 'lib' compiler option to 'es2022'"): in "Backend Lint & Type Check" (step `npx tsc --noEmit`) and in "Test Images" (the image build compiles the specs). Why the local run passed was not established; do not take a green local tsc as proof for these methods.

In the code:
- failing line was in backend/src/transactions/transactions.service.spec.ts: `build.mock.calls.at(-1)?.[2]`
- fix: `build.mock.calls[build.mock.calls.length - 1]?.[2]`
- read the job's error: gh api --allow-escape-sequences repos/kenlasko/monize/actions/jobs/<id>/logs | sed 's/\x1b\[[0-9;]*m//g' | grep 'error TS'

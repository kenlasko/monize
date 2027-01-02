---
title: "Bank sync end-to-end tests run against a stub SimpleFIN Bridge on the test stack, and each test claims its own client address"
author: Node
date: 2027-01-02
branch: claude/issue-3497
cost: { minutes: 8, tokens: 356378 }
id: l-486f3bd1
scope: repo
status: active
replaces: l-df618646
src: agent
touches:
  - e2e/stubs/simplefin-bridge.cjs
  - e2e/helpers/simplefin.ts
  - e2e/tests/bank-sync.spec.ts
  - docker-compose.e2e.yml
---

## Decided
- The maintainer agreed on issue #3497 to a test-only stub bank in the e2e compose stack, with no production change. The real provider code, including its host, certificate and public-address checks, runs against it.
- The stub builds its own throwaway certificate at start-up, so no private key is committed and no new image is needed.
- A held-duplicates notification is written only by the daily sync, which runs every five minutes, so the spec hands the bell one notification; everything behind it is real.

## Tried and ruled out
- A production setting overriding the provider's address: it would loosen the checks that protect the SimpleFIN credential.
- Stubbing Monize's own API in the browser: it cannot show that a skipped row stays out of the next sync.
- Relying on the raised test rate limit: several bank routes have fixed per-address limits it does not raise, so a fourth SimpleFIN connect within a minute got 429.

## Watch out
- The stub's network must use a public-looking subnet and be internal, or the client refuses the address or traffic could leave the host.

In the code: `e2e/stubs/simplefin-bridge.cjs`, `e2e/helpers/simplefin.ts`, `e2e/tests/bank-sync.spec.ts`, the `simplefin-stub` service and `bank-network` in `docker-compose.e2e.yml`.

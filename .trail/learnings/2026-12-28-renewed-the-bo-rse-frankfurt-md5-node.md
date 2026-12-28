---
title: Renewed the Börse Frankfurt MD5 exceptions after probing the live API; only the trace id is checked by the server
author: Node
date: 2026-12-28
branch: claude/issue-3382
cost: { minutes: 3, tokens: 71791 }
id: l-9f625562
scope: repo
status: active
src: agent
touches:
  - backend/src/securities/deutsche-boerse-finance.service.ts
  - ".github/workflows/ci.yml"
---

## Decided
Renewed both exceptions for issue #3382 instead of dropping the X-Security header. The code is unchanged and Bearer v2.1.1 still reports both ids. The trace id MD5 is really required: with a wrong one the venue answers 200 with an empty object, not 401.

## Tried and ruled out
Removing X-Security to retire the second exception. On 2026-12-28 the data sheet, currency and search endpoints answered the same with it wrong or absent, but the token endpoint could not be judged, and the page is documented as sending it, so removal was left as a separate decision for the owner.

## Watch out
On 2026-12-28, from the worker's network, the token endpoint answered 200 with an empty object even when signed correctly, and the currency endpoint answered 404 for SAP and Siemens. The salt was accepted elsewhere, so a stale salt does not explain it. A probe that looks only at the status code cannot tell a refusal from an answer: compare bodies.

In the code: backend/src/securities/deutsche-boerse-finance.service.ts (boerseSecurityHeaders, mintToken, fetchCurrency); .github/workflows/ci.yml bearer-scan exclude-fingerprint; ids dc1e615df30fcceb5a3cd2fd3ccd4c32_0 and _1.

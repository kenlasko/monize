---
title: "A server address that does not match the browser is refused with a clear message, not accepted automatically"
author: Node
date: 2026-12-30
branch: claude/issue-3446
cost: { minutes: 11, tokens: 136252 }
id: l-22532d58
scope: repo
status: active
src: agent
touches:
  - ".env.example"
  - README.md
  - docs/backend/modules-and-runtime.md
  - frontend/src/app/forgot-password/page.test.tsx
  - frontend/src/app/forgot-password/page.tsx
  - frontend/src/app/login/page.test.tsx
  - frontend/src/app/login/page.tsx
  - frontend/src/app/register/page.test.tsx
  - frontend/src/app/register/page.tsx
  - frontend/src/i18n/messages/de/auth.json
---

## Decided
- Issue #3446: a new install opened over an HTTPS reverse proxy with the sample PUBLIC_APP_URL could load pages but not create an account. The refusal stays; it now says which setting to change, on login, registration and forgot password.
- Configured addresses are reduced to their origin, so a trailing slash or a default port no longer breaks the match.
- The backend message is English with an error code, and the client translates it: CORS runs before any request locale exists.

In the code: backend/src/common/http/cors-policy.ts (ORIGIN_NOT_ALLOWED), frontend/src/lib/errors.ts (isOriginNotAllowed).

## Tried and ruled out
- Accepting any Origin that matches the forwarded Host: it would make the allow-list depend on a header the caller or a proxy controls, and weakens it against DNS rebinding. Not built; the agent's choice, not yet confirmed by Ken.

## Watch out
- `new URL("host:3001").origin` is the string "null", which is what a sandboxed page sends as Origin. Only http(s) addresses may be parsed into the list.
- Same-origin GETs carry no Origin, so a wrong address shows up only on the first submit.

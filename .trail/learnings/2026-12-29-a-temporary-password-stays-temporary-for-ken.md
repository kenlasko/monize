---
title: "A temporary password stays temporary for an SSO user, and everything asked for with an old password ends when it is replaced"
author: Ken
date: 2026-12-29
branch: fix/session-recovery-gaps
id: l-20570dc5
scope: repo
status: active
src: agent
touches:
  - backend/src/auth/oidc/oidc-password-login.ts
  - backend/src/auth/credential-revocation.ts
  - frontend/src/lib/api.ts
---

## Decided
- The "must change password" flag is never cleared by an SSO sign-in or an SSO link. Whether it counts is worked out each time: only while the password can actually sign in. Clearing it let a password an administrator had seen become a permanent one if password sign-in for SSO accounts was turned on later.
- The accepted cost: turning that option on holds an SSO user who never changed their temporary password, in their SSO sessions too. An emailed reset link or an administrator's reset gets them out; a delegate-only login has only the link.
- Making a delegate login an account replaces its password with one nobody knows, not with none, because an account without a password cannot ask for another link once the invite expires.
- A pending email change ends wherever a password is replaced, in the one shared function, not path by path.

## Tried and ruled out
- Clearing the flag at the SSO sign-in (the first version): see above.
- Ending the session on any failed renewal after a refused CSRF token: a short outage signed the reader out and lost the form. Only a refusal ends it.

## Watch out
- The CSRF cookie lasts days and the access token minutes, so an expired CSRF cookie nearly always comes with an expired access token. A CSRF retry that does not renew the session fixes nothing in practice.
- The ordinary 401 path still signs out on any failed renewal, and the server still clears the cookies on its own errors.

In the code: passwordChangeDue (backend/src/auth/oidc/oidc-password-login.ts), revokeStandingCredentials (backend/src/auth/credential-revocation.ts), recoverFromForbidden and renewSession (frontend/src/lib/api.ts). INV-AUTH-005, INV-AUTH-007.

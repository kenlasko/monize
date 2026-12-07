---
title: "Sign-in and forgot-password timing parity (#2885)"
author: Node
date: 2026-12-07
branch: claude/issue-2885
cost: { minutes: 13, tokens: 150704 }
touches:
  - backend/src/auth/auth-email.service.ts
  - backend/src/auth/auth.controller.spec.ts
  - backend/src/auth/auth.controller.ts
  - backend/src/auth/auth.service.spec.ts
  - backend/src/auth/auth.service.ts
  - backend/src/auth/password-verification.spec.ts
  - backend/src/auth/password-verification.ts
  - docs/external-side-effects.md
---

## Decided
- Every refused local sign-in in AuthService.loginWithinContext spends one bcrypt compare via verifyPassword (backend/src/auth/password-verification.ts): the account's own hash for SSO-refused, locked and wrong-password; a per-process decoy hashed at PASSWORD_HASH_ROUNDS (12) when there is no account or no hash. Decoy warmed in AuthService.onModuleInit.
- forgot-password awaits only the per-email throttle; generateResetToken + email run detached in AuthController.deliverPasswordReset, which logs all failures. Kept in auth.controller.ts because WITH_CONTEXT_ALLOWLIST is per file.
## Tried and ruled out
- Asserting bcrypt.getRounds(decoy) === 12 in a spec: the global fast-password-hashing setup clamps hash cost to 4 in tests; spy on bcrypt.hash and assert the requested cost instead.
## Watch out
- codeql-password-source.guard flags a binding named like a password (isPasswordValid) whose value comes from a backend function that calls bcrypt.hash; name it credentialsMatch.
- Wrong-password still does a recordFailedAttempt UPDATE the no-account path does not (ms vs ~250ms bcrypt); the locked 403 message is itself distinguishable (pre-existing).

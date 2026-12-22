---
title: "A Koa upgrade does not fix the host header advisory, so the OAuth provider is only given the public URL's host"
author: Node
date: 2026-12-22
branch: claude/issue-3230
cost: { minutes: 5, tokens: 89931 }
id: l-39f5a546
scope: repo
status: active
src: agent
touches:
  - backend/src/oauth/oidc-provider-request.ts
  - backend/src/main.ts
---

## Decided
Overwrite the request host with the PUBLIC_APP_URL host before oidc-provider sees it, and also upgrade Koa (issue 3230). Upstream had no patched version for CVE-2026-142247.

## Tried and ruled out
Upgrading alone: koa 3.3.1 leaves the host, hostname and href getters as they were, yet falls outside the advisory's "<= 3.3.0" range, so Dependabot closes the alert while the flaw remains. It only tightens X-Forwarded-Proto.

## Watch out
An absolute-form request line replaces ctx.href whatever the Host header says, so the pin rewrites req.url and originalUrl too. Do not remove the pin because the alert is closed.

In the code: backend/src/oauth/oidc-provider-request.ts, createProviderHostPin, called in backend/src/main.ts.

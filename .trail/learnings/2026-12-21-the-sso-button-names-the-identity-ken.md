---
title: "The SSO button names the identity provider from a setting, because Monize cannot detect which product it is"
author: Ken
date: 2026-12-21
branch: feat/oidc-provider-name
cost: { minutes: 4, tokens: 105604 }
id: l-1944c2ac
scope: repo
status: active
src: agent
touches:
  - ".env.example"
  - README.md
  - backend/src/auth/auth.controller.spec.ts
  - backend/src/auth/auth.controller.ts
  - backend/src/auth/oidc/oidc-provider-name.spec.ts
  - backend/src/auth/oidc/oidc-provider-name.ts
  - backend/test/auth.e2e-spec.ts
  - frontend/src/app/login/page.test.tsx
  - frontend/src/app/login/page.tsx
  - frontend/src/app/register/page.test.tsx
---

## Decided
On 2026-12-21 Ken chose an optional setting, OIDC_PROVIDER_NAME, to put the provider's name on the SSO buttons ("Sign in with Pocket-ID"). Left unset, the buttons keep saying "SSO".

## Tried and ruled out
- Detecting it from standard OIDC discovery: no field in it names the product. The only clue is the optional `service_documentation` URL (Pocket-ID gives https://pocket-id.org/docs). Many providers leave that field out, and matching on URLs breaks when a vendor moves its docs.
- Pocket-ID's own `/api/application-configuration` `appName`: only Pocket-ID has that endpoint, and the admin can change the name (it reports "Pocket ID", with a space).
- Guessing from the issuer's hostname, such as auth.example.com: it says nothing about the product.

## Watch out
docker-compose*.yml and helm list each backend env var one by one. Until a variable is added there, Docker Compose and Helm installs cannot set it.

In the code: backend/src/auth/oidc/oidc-provider-name.ts (trimmed, whitespace collapsed, cut to 40 characters); GET /auth/methods `oidcProviderName` (null while OIDC is off); i18n keys auth.signIn.ssoButtonNamed and auth.register.ssoButtonNamed, written with {provider}.

---
title: "The SSO button names the identity provider from a setting, because Monize cannot detect which product it is"
author: Ken
date: 2026-12-21
branch: feat/oidc-provider-name
cost: { minutes: 2, tokens: 14007 }
id: l-be73e5df
scope: repo
status: active
replaces: l-1944c2ac
src: agent
touches:
  - docker-compose.dev.yml
  - docker-compose.ha.yml
  - docker-compose.prod.yml
  - helm/templates/configmap-backend.yaml
  - helm/values.yaml
  - ".env.example"
  - README.md
  - backend/src/auth/auth.controller.spec.ts
  - backend/src/auth/auth.controller.ts
  - backend/src/auth/oidc/oidc-provider-name.spec.ts
---

## Decided
On 2026-12-21 Ken chose an optional setting, OIDC_PROVIDER_NAME, to put the provider's name on the SSO buttons ("Sign in with Pocket-ID"). Left unset, the buttons keep saying "SSO". Docker Compose and Helm pass it through next to the other OIDC settings. In Helm, the ConfigMap's OIDC section now also appears when only the name is set, because the issuer URL can come from a Secret, and the name would otherwise be silently dropped.

## Tried and ruled out
- Detecting it from standard OIDC discovery: no field in it names the product. The only clue is the optional `service_documentation` URL (Pocket-ID gives https://pocket-id.org/docs). Many providers leave that field out, and matching on URLs breaks when a vendor moves its docs.
- Pocket-ID's own `/api/application-configuration` `appName`: only Pocket-ID has that endpoint, and the admin can change the name (it reports "Pocket ID", with a space).
- Guessing from the issuer's hostname, such as auth.example.com: it says nothing about the product.

## Watch out
Each docker-compose*.yml lists backend env vars one by one, and so does Helm's backend ConfigMap. A new backend setting reaches neither until it is added there too. `docker compose config` fails on docker-compose.demo.yml (an overlay, with no image of its own) and on dev without JWT_SECRET; both failures existed before this change.

In the code: backend/src/auth/oidc/oidc-provider-name.ts (trimmed, whitespace collapsed, cut to 40 characters); GET /auth/methods `oidcProviderName` (null while OIDC is off); i18n keys auth.signIn.ssoButtonNamed and auth.register.ssoButtonNamed, written with {provider}; helm values backend.oidc.OIDC_PROVIDER_NAME.

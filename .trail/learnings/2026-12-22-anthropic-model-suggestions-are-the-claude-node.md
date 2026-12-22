---
title: "Anthropic model suggestions are the Claude 5 family, and those models spend part of the output limit on thinking"
author: Node
date: 2026-12-22
branch: claude/issue-3205
cost: { minutes: 23, tokens: 146879 }
id: l-c684c899
scope: repo
status: active
src: agent
touches:
  - website/docs/images/ai-provider-form.light.png
  - website/docs/images/ai-provider-form.png
  - backend/src/ai/dto/ai-config.dto.ts
  - backend/src/ai/providers/anthropic.provider.spec.ts
  - backend/src/ai/providers/anthropic.provider.ts
  - frontend/src/components/settings/ai/ProviderConfigForm.relay.test.tsx
  - frontend/src/components/settings/ai/ProviderConfigForm.test.tsx
  - frontend/src/types/ai.ts
  - website/docs/ai.html
  - website/docs/ai.md
---

## Decided
- Ken (issue #3205) chose Sonnet 5.6 and Opus 5.6 over the 5.5 versions the issue proposed; Haiku 5.5 and Fable 5.2 stayed as proposed. Sonnet is first because the first suggestion is also the form's placeholder, and it matches the backend default.
- The output limit was left alone as outside the agreed scope.

In the code: `AI_PROVIDER_DEFAULT_MODELS` in frontend/src/types/ai.ts, the constructor default and the not-found hint in backend/src/ai/providers/anthropic.provider.ts, website/docs/ai.md.

## Tried and ruled out
- Building both e2e images with one `docker compose up --build` on the worker: the Docker daemon dropped the connection mid-build (probably memory). Building backend, then frontend, worked.

## Watch out
- Sonnet 5.6 and Opus 5.6 always think, and thinking counts towards `max_tokens`. Callers pass 4096, so long answers may be cut short; not measured, no API key was available.
- Opus 5.6 needs 30-day data retention on the Anthropic account.
- A model change also means retaking the `ai-provider-form` picture, which shows the suggestions.
- If `apk` fails with a DNS error in the frontend image build, a throwaway compose override with `build.network: host` got past it.

---
title: "A blank AI output limit leaves Ollama uncapped, and a request names maxTokens only when its answer has a fixed size"
author: Node
date: 2026-12-22
branch: claude/issue-3211
cost: { minutes: 1, tokens: 11824 }
id: l-fef4dd1b
scope: repo
status: active
src: agent
touches:
  - backend/src/ai/providers/anthropic.provider.spec.ts
  - backend/src/ai/providers/anthropic.provider.ts
  - backend/src/ai/providers/openai.provider.spec.ts
  - backend/src/ai/providers/openai.provider.ts
  - backend/src/ai/providers/provider-call-budget.ts
  - docs/backend/ai-and-payees.md
  - backend/src/ai/query/query-budgets.ts
---

## Decided
- A blank "Max output tokens" field means 4096 for every provider except Ollama and Ollama Cloud. Monize never sent those a limit, so they get one only when somebody sets it (Ken's choice on #3211).
- The column has no CHECK, like the other budget columns: the range lives in the DTO, and an out-of-range stored value reads as the default. A CHECK would make restoring such a row fail.
- Insights, forecast and trivia leave the size out so the answering provider's limit applies, per attempt. Calls with a small fixed answer name theirs, and no budget raises or lowers it.
- A request over 4096 tokens runs under one abort at the provider call budget, because job leases are sized from that value.

In the code: `outputLimitFields` (backend/src/ai/query/query-budgets.ts), `maxTokensIsProviderLimit`, `ollamaOptionsField`, `withOutputLimit` in ai.service.ts, `longOutputOptions` in provider-call-budget.ts.

## Tried and ruled out
- Always sending the limit to Ollama: it would cut local models off at 4096, and a 256-token status question can be spent entirely on a local model's thinking.
- Raising max_tokens on a plain Anthropic request: the SDK throws above 21,333 tokens unless the request streams.
- Applying the budget to the web-search completion too: its only caller names its own size, and the default there would have moved from 1024 to 4096.

## Watch out
- The docker-compose files list backend variables one by one and pass none of the AI_QUERY_* ones, so setting them in .env does nothing on a compose install.
- The assistant loop shows an answer cut off at the limit as if it were finished: it only looks for tool_use.
- Building both e2e images at once can kill the rootless Docker daemon on the worker; build backend, then frontend.

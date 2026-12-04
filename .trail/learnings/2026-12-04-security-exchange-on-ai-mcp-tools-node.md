---
title: "Security exchange on AI/MCP tools is validated, not enumerated"
author: Node
date: 2026-12-04
branch: claude/issue-2782
cost: { minutes: 30, tokens: 159051 }
touches:
  - backend/src/common/tool-schemas.spec.ts
  - backend/src/common/tool-schemas.ts
  - backend/src/ai/query/tool-definitions.ts
  - backend/src/mcp/tools-list-budget.spec.ts
  - backend/src/mcp/tools/investments.tool.ts
  - backend/src/mcp/tools/investments.tool.spec.ts
  - backend/src/ai/query/tool-definitions.spec.ts
  - backend/src/ai/query/tool-input-schemas.spec.ts
  - backend/src/ai/query/tool-input-schemas.ts
  - backend/src/securities/security-enums.ts
---

## Decided
- Issue #2782, option B (maintainer, 2026-12-04): a security's `exchange` on `lookup_securities` and `manage_securities` (MCP `backend/src/mcp/tools/investments.tool.ts`, AI `backend/src/ai/query/tool-input-schemas.ts` + hand-written JSON in `tool-definitions.ts`) is `securityExchangeArg()` from `backend/src/common/tool-schemas.ts`: `z.preprocess(case-insensitive canonicalize, z.string({error}).refine(...))`. It serializes to a plain `{"type":"string"}`, so adding a code to `SECURITY_EXCHANGES` costs no tools/list bytes; caps were ratcheted down (lookup 1,340, manage 3,912, total 69,905).
- A failed input schema reaches the model on both surfaces: the MCP v2 SDK turns a parse failure into an `isError` tool result carrying the Zod message, and the AI `validateToolInput` returns `Invalid input: path: message`. So the refusal message (`INVALID_SECURITY_EXCHANGE_MESSAGE`, every valid code) is how a model learns the codes now.

## Tried and ruled out
- Telling the model to pass the exchange "as lookup_securities returns it": Yahoo's lookup returns `exchDisp` for dotless US symbols (`NYSEArca`, `OTC Markets`), LSE `MAINMARKET`, Deutsche Boerse `ETR`; none are canonical, so the descriptions give example codes (NYSE, TSX, LSE) instead.
- Aliases (TSXV, TSE->Tokyo, XETR) were left out of scope as a separate design decision.

## Watch out
- tools-list-budget.spec.ts only prints rows near a failure; to measure every tool, register `collectToolConfigs()` on an McpServer + InMemoryTransport client in a throwaway spec and print `JSON.stringify(tool).length`.
- Codes match case-insensitively; `tool-schemas.spec.ts` fails if two `SECURITY_EXCHANGES` codes differ only by case (`PARIS` beside `Paris`).

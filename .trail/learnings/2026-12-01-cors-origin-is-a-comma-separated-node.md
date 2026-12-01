---
title: CORS_ORIGIN is a comma-separated allow-list
author: Node
date: 2026-12-01
branch: claude/issue-2645
cost: { minutes: 5, tokens: 57299 }
touches:
  - ".env.example"
  - README.md
  - backend/src/common/http/cors-policy.spec.ts
  - backend/src/common/http/cors-policy.ts
  - backend/src/main.ts
  - docs/backend/mcp.md
---

## Decided
- The backend origin allow-list is built in one place, `buildAllowedOrigins(env)` in backend/src/common/http/cors-policy.ts. It takes PUBLIC_APP_URL, CORS_ORIGIN split on commas (each entry trimmed, blanks dropped) and the localhost origins outside production, with duplicates removed. main.ts only calls it (kenlasko/monize#2645).
- The same list feeds the credentialed app CORS and the MCP origin list, so a listed origin is allowed on /api/v1/mcp as well.

## Tried and ruled out
- Leaving the list inline in main.ts: main.ts has no unit test, so the parsing could not be tested there.

## Watch out
- docs/backend/mcp.md, README.md and .env.example all describe CORS_ORIGIN; change all three together.
- The worktree may have no backend node_modules: run `npm ci --ignore-scripts` first. A plain `npx tsc` runs out of heap; use NODE_OPTIONS=--max-old-space-size=4096.

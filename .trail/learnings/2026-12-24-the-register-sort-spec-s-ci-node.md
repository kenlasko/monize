---
title: "The register sort spec's CI timeouts were Postgres JIT compilation, not a stalled runner; the integration harness now runs with JIT off"
author: Node
date: 2026-12-24
branch: claude/issue-3268
cost: { minutes: 1, tokens: 2819 }
id: l-1b19acff
scope: repo
status: active
replaces: l-6707b40b
src: agent
touches:
  - backend/test/helpers/integration-setup.ts
  - backend/test/integration/rls-harness.integration.spec.ts
---

## Decided
- The integration suites connect with JIT off, because production already does (db-init sets it on the runtime role) and the suites mostly connect as the table owner, which that role default never reaches.
- The cause: the register listing joins about 18 tables. On freshly built tables without statistics the planner uses default row estimates, puts the cost near 3.8 million, and compiles 128 functions, about 7 seconds per call for ten rows. A test making a dozen such calls passes 60 seconds. It is intermittent because it depends on when autovacuum analyzes some of the tables and not others.
- To check an integration spec locally, use a throwaway Postgres container, never the dev database: the specs truncate every table.

## Tried and ruled out
- "A stalled runner, re-run the job" (the learning this replaces) and raising the timeout (issue #1749): both hid it. The test takes under 2 seconds when JIT stays out.
- Running the spec as it is, locally: it passes, since autovacuum rarely lands in the window.

## Watch out
- To reproduce this kind of stall, make autovacuum frequent and log slow plans; the JIT section in the plan names the cause.
- The backup-restore specs build their own connection options and do not get this setting.

In the code: `extra.options: "-c jit=off"` in INTEGRATION_TYPEORM_OPTIONS (backend/test/helpers/integration-setup.ts), matching APP_ROLE_SETTINGS_SQL (backend/src/common/db/app-role.ts). Reproduce with `docker run ... postgres:18 -c autovacuum_naptime=2s -c session_preload_libraries=auto_explain -c auto_explain.log_min_duration=500ms -c auto_explain.log_analyze=on` and the deep-linked row test repeated 25 times.

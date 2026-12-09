---
title: "CodeQL taint through Map.get came from a spec that assigned map.get"
author: Node
date: 2026-12-08
branch: claude/issue-2951
cost: { minutes: 35, tokens: 120000 }
touches:
  - backend/src/database/demo-seed-budget.spec.ts
  - backend/src/database/demo-seed-rules.spec.ts
  - backend/src/common/codeql-map-method.guard.spec.ts
  - docs/backend/modules-and-runtime.md
---

## Decided
- js/path-injection at help-images.ts and js/loop-bound-injection at portfolio.service.ts both ran request value -> Map.get key -> value. The hop was a spec, demo-seed-budget.spec.ts, assigning `map.get = (name) => `${kind}-${name}``: CodeQL then treats every Map.get as possibly calling it. Filling the fixture map instead cleared both alerts (local CodeQL: 0 results).
- A guard (codeql-map-method.guard.spec.ts) fails an assignment to a method of a same-file Map/Set/WeakMap/WeakSet binding; a failing lookup uses jest.spyOn.

## Tried and ruled out
- Sanitising the sinks (startsWith containment, Array.isArray guards), considered and not tried: it would have hidden the symptom and left every other Map.get tainted.

## Watch out
- A local CodeQL run over a copy of backend/src (bundle, --ram=4096, two queries) takes ~5 minutes and its SARIF codeFlows name the odd hop (here a line in an unrelated spec).
- The guard is scope-aware: names like `result` are a Map in one method and a record in the next.

---
title: "E2E runs against the production frontend, registers users over the API, and runs in parallel; Firefox only on main"
author: Ken
date: 2026-12-04
branch: perf/e2e-speed
cost: { minutes: 91, tokens: 273851 }
id: l-745c58b6
scope: repo
status: active
replaces: l-6e8bd6de
src: agent
touches:
  - docker-compose.e2e.yml
  - frontend/next.config.js
  - e2e/tests/failed-load-followups.spec.ts
  - scripts/e2e-playwright.sh
  - e2e/fixtures.ts
  - e2e/helpers/api.ts
  - e2e/playwright.config.ts
  - ".github/workflows/ci.yml"
  - AGENTS.md
  - docs/verification-contract.md
---

## Decided
- The e2e stack's frontend is the production image (target: production), not `next dev`. Under dev each shard compiled every page on first visit and ran React dev checks; that, Turbopack cache stalls and the 10s service-worker fallback were most of the suite's time and its first-attempt flakes. `next build` adds ~2 min per stack in CI.
- The `user` fixture registers over the API (registerViaApi) and seeds the `auth-storage` localStorage key ({state:{isAuthenticated:true},version:0}) with an init script, written only while the key is absent. The page is left on about:blank. Only auth.spec.ts registers through the UI.
- fullyParallel with 2 workers in CI. zz-danger-zone deletes only its own fresh user, so it never needed to run last; the old one-worker rule rested on a wrong reading of it.
- Pull requests run Chromium only; pushes to main/develop (release gate) and PRs labelled `e2e:firefox` run both. Firefox was ~52% of E2E time. The label is read from the event payload, so push after labelling.
- One job builds the E2E backend and frontend images, saves them as a zstd tarball artifact, and every shard loads it and starts the stack without building. The job needs nothing, so it runs beside the unit tests and costs no wall-clock time.
- An artifact, not a registry push: pull requests from forks cannot write packages, and an artifact expires with the run (retention 1 day) instead of leaving tags to prune.

## Tried and ruled out
- A tour coach-mark locator filtered on the Next button: interactive steps have no Next. Filter on the "N of M" counter.

## Watch out
- Concurrent registrations can fail with a SERIALIZABLE serialization error that the backend returns as a 500 (AuthService register). registerViaApi retries 500s; the backend bug itself is open.
- Tests that touch localStorage before their first goto break on about:blank (SecurityError). dismissNotificationPrompt now uses an init script.
- Faster rendering exposes timing assumptions: failed-load-followups' investment test saw two panels fail instead of one.
- On a WSL host whose /etc/hosts lacks `::1 localhost`, Node's request context in the Playwright container waits 10s on an AAAA lookup for every new context. Locally add `--add-host=localhost:::1` to the docker run in a copy of scripts/e2e-playwright.sh. CI runners are unaffected.
- The production frontend binds HOSTNAME=0.0.0.0 (IPv4 only); its healthcheck must use 127.0.0.1, not localhost.

In the code: docker-compose.e2e.yml (frontend target, healthcheck, postgres tmpfs/fsync off), e2e/fixtures.ts user fixture, e2e/helpers/api.ts registerViaApi retry, e2e/playwright.config.ts fullyParallel/workers, .github/workflows/ci.yml E2E_PROJECTS.
- The application images must keep names without a `/`. The third-party pull script skips slash-free names; a registry-style name would make it try to pull an image that exists only in the artifact.
- The stack must start with `--no-build`, or compose may rebuild over the loaded image.
- The Lighthouse workflow still builds its own images from the same compose file.

In the code: .github/workflows/ci.yml jobs e2e-images and e2e-tests ("Load application images"), docker-compose.e2e.yml image: monize-e2e-frontend:local / monize-e2e-backend:local, scripts/pull-ci-images.sh case "*/*".

# E2E Directory

Playwright suite against the full stack. `e2e/ROADMAP.md` is the plan for what to cover next; this file is what every spec follows today.

## Commands

```bash
npm ci && npx playwright install chromium firefox
docker compose -f docker-compose.e2e.yml up -d --wait   # from the repository root; playwright.config.ts also starts it locally
npm test                                                 # the whole suite, in parallel
npm test -- tests/accounts.spec.ts                       # one file
npm run test:push                                        # push suite (push/*.spec.ts, playwright.push.config.ts); needs no stack
npm run docs:screenshots                                 # website/docs/images from a demo-data instance; website/README.md "Screenshots"

# the two-replica stack, for tests/cluster.spec.ts (its `cluster` project exists only with E2E_CLUSTER=multi)
COMPOSE_PROFILES=cluster E2E_CLUSTER_MODE=multi E2E_INTERNAL_API_URL=http://api-lb \
  docker compose -f docker-compose.e2e.yml up -d --wait
E2E_CLUSTER=multi npx playwright test --project=cluster
```

CI runs every Playwright command inside the official Playwright image, pinned by digest, through `scripts/e2e-playwright.sh` (browsers and their system libraries come with the image; nothing is installed on the runner). The same script works locally: `scripts/e2e-playwright.sh npx playwright test tests/accounts.spec.ts`. When `@playwright/test` changes, update the image as `docs/container-images.md` describes; the script refuses a version mismatch.

The e2e frontend is the production image (`target: production` in `docker-compose.e2e.yml`), not `next dev`: the dev server's on-demand compiles and cache stalls were most of the suite's time and its first-attempt failures. Service workers are blocked (`serviceWorkers: 'block'`) except in `tests/share-target.spec.ts`, because `sw.js` replaces a navigation slower than 10s with its offline page. Tests run `fullyParallel` (two workers in CI), so no test may depend on another's order or state. CI runs Firefox only on pushes to `main`/`develop` and on pull requests labelled `e2e:firefox`; pull requests otherwise run Chromium alone. The UI locale is pinned to `en` so label-based selectors match the base catalog. `e2e/push/README.md` has the push harness recipe.

## Conventions

- **Seed through the API, test through the UI.** `helpers/api.ts` is a CSRF-aware client over the page's cookie jar; `helpers/factories.ts` POSTs to the real endpoints and returns the created record. A new area gets a new factory, never a click-through setup.
- **One fresh user per test** (`fixtures.ts`: `user`, `api`, `authedPage`), registered over the API with the persisted auth flag seeded; `authedPage` starts unnavigated, so `goto` first. Never share mutable state across tests. Global catalogs (currencies) are shared across users, so generate unique codes and names.
- **Prove persistence.** After acting in the UI, reload and re-assert; optimistic UI lies.
- **Selectors.** Prefer `getByRole('heading' | 'button', { name, exact })` and `getByLabel`; scope list rows by a unique seeded name; `{ exact: true }` for short labels. Never guard with `isVisible()`, which does not auto-wait and silently skips. Scope an alert locator to a region (`page.getByRole('main').getByRole('alert')`): Next mounts a route announcer with `role="alert"` on every page.
- **An API-only login does not authenticate the page by itself.** `authStore` persists only `isAuthenticated` (key `auth-storage`) and re-fetches the profile through the cookie on load; the `user` fixture seeds that key with an init script. Only `tests/auth.spec.ts` registers through the UI.
- **CSRF cookie values are URL-encoded** (`:` becomes `%3A`); the header value must be `decodeURIComponent`'d.
- **Randomness is `crypto.randomInt(n)`**, never `Math.random()` or a biased `bytes % n`; CodeQL and Bearer both scan this directory.
- **Account fields are not native selects** (`AccountSelect`): pick with `chooseIconSelectOption` (`helpers/select.ts`), never `selectOption`.
- **Custom comboboxes** (the transaction payee field) swallow `fill()`; identify a row by a distinctive seeded amount and click a cell that does not stop propagation.
- **A bank sync spec uses the stack's made-up SimpleFIN Bridge, never a real bank**: `StubBank` (`helpers/simplefin.ts`) over the `simplefin-stub` service (`stubs/simplefin-bridge.cjs`). Its routes are limited per client address, so each test sets its own `X-Forwarded-For` (`tests/bank-sync.spec.ts`).
- **Push tests observe only through `push/fixture.ts`.** Never call `deliverPushMessage` or `registration.getNotifications()` from a spec; `frontend/src/test/e2e-conventions.test.ts` scans for both, and for the bare alert locator above.
- **A control renamed or removed in the app has consumers here that no unit suite loads.** Grep this directory for the accessible name in the same commit.
- **Leave a test out of a project it cannot run in; do not skip it there.** A Firefox-impossible block takes `{ tag: '@chromium-only' }`, which the firefox project's `grepInvert` drops. A test that needs a deployment no run starts (a `DEMO_MODE=true` stack, say) is not written as an always-skipped E2E test; cover it in the unit suites.
- **A documentation screenshot is a test in `docs-screenshots/` named after its PNG**, opened with `openDocsSession` and taken with `docShot(page, name, element?)` from `docs-screenshots/capture.ts`, so it runs in both the dark and light projects; never a hand-taken picture.
- **`tests/cluster.spec.ts` runs only against the two-replica stack**, in the `cluster` project that `playwright.config.ts` defines only under `E2E_CLUSTER=multi`; chromium and firefox ignore the file. `cluster/api-lb.conf` round-robins with no affinity and labels each answer with `X-E2E-Upstream`. One CI shard starts that stack; the other three are unchanged.

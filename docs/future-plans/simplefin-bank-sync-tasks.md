# SimpleFIN bank-sync tasks

- [x] Adapt the existing provider framework for setup tokens without changing Enable Banking setup.
- [x] Add encrypted credentials, durable request budget and paired schema migrations.
- [x] Add bounded transport, account discovery and reviewed import through the existing planner/writer.
- [x] Add opt-in daily batching and truthful provider balance timestamps.
- [x] Add translated settings controls and active-linked-account provider defaults with regression coverage.
- [x] Verify backend/frontend lint, types, changed tests and builds on the current upstream base.
- [x] Verify serial database integration, migration lint and schema replay.
- [x] Verify locale parity, pseudo-locales, repository manifests and contribution scope.
- [x] Complete author review and the PR template linked to discussion #1796.

No private deployment files, financial records or investment-holdings changes belong in this contribution.

## Verification results

Full backend lint, both backend type checks, all 367 backend changed spec files and the backend production build pass. Frontend lint, types, locale checks, all 799 changed-test files (14,943 tests) and the production build pass. All 157 serial database integration suites pass (1,741 tests; eight pre-existing skips). Schema replay passes twice, and migration lint and repository documentation checks pass. No guard or test is disabled.

## Author review

The feature merged to `main` as pull request #1840 (discussion #1796), with follow-up fixes for the cache key, the credential lock order and the fixture secrets. Reviewed against the plan on 2026-12-06:

- **Encrypted credential storage.** `SimplefinCredentialsService.storeClaimedAccessUrl` validates the access URL, refuses to store without a configured `ENCRYPTION_KEY`, and writes only `EncryptionService.encrypt` ciphertext to `bank_sync_credentials.access_url_enc`. `ck_bank_sync_credentials_shape` keeps each provider's columns exclusive, and the status view returns `credentialSet`, never the URL. The client redacts the URL before it reaches the logger.
- **Request budget.** `SimplefinRequestBudgetService.reserve` spends one of 24 slots per rolling 24 hours in `bank_sync_provider_requests` (RLS-isolated, owner-keyed foreign key). It runs in its own committed transaction, locks the owner row and then the credential row, and counts and inserts under that lock. A failed HTTP attempt still spends its slot.
- **Reviewed import path.** SimpleFIN reads go through `fetchAndPlan` into the shared planner and writer. A link that still needs its first preview refuses to sync without the plan fingerprint (`needsPreview`), and a history backfill is reviewed in complete batches of at most 45 days, advancing the cursor after commit.
- **Schema.** The two migrations and `database/schema.sql` agree on the credentials columns, the request table and `bank_balance_at`.

Nothing outstanding was found.

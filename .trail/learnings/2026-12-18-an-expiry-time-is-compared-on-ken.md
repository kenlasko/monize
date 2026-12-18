---
title: "An expiry time is compared on the same clock that wrote it, so the upload sweeper moved to the database clock and the token and insight purges did not"
author: Ken
date: 2026-12-18
branch: fix/attachment-late-write-timezone
id: l-674fcf9b
scope: repo
status: active
replaces: l-4e361b6f
src: agent
touches:
  - backend/src/attachments/attachment-orphan-sweeper.service.ts
  - backend/test/integration/attachment-late-write.integration.spec.ts
  - backend/src/main.ts
---

## Decided
- The attachment orphan sweeper compared upload_lease_expires_at with a JS Date. The database writes that column as CURRENT_TIMESTAMP + interval into a TIMESTAMP. Off UTC, node-postgres sent the Date in the process's zone, so the sweeper skipped leases that had expired less than the offset ago. The predicate is now column < CURRENT_TIMESTAMP, the clock that wrote the lease.
- The rule: compare an expiry on the clock that wrote it. Refresh tokens, trusted devices and AI insights write expires_at from a JS Date (new Date(Date.now() + ms)) and compare with a JS Date, so they stay as they are. ai_review_requests.expires_at is TIMESTAMPTZ, and a Date parameter carries its offset, so MoreThan(new Date()) is exact there.

## Tried and ruled out
- Moving the token, trusted-device and insight purges to CURRENT_TIMESTAMP "for consistency". They are written by JS through main.ts's UTC serializer, so comparing them with the database clock would break wherever the database session's TimeZone is not UTC. That is the same bug, reversed.
- Setting process.env.TZ inside a Jest spec. Jest sandboxes process.env, so the zone does not change. The guard instead swaps pg's Date serializer for what a UTC-11 process sends.

## Watch out
- Integration tests do not load main.ts, so they run with pg's default local-zone Date serializer and parser. A TIMESTAMP column read in a spec is a local-time Date there; compute ages in SQL instead.

In the code:
- backend/src/attachments/attachment-orphan-sweeper.service.ts (Raw(col => `${col} < CURRENT_TIMESTAMP`))
- backend/test/integration/attachment-late-write.integration.spec.ts ("a process whose clock is not UTC")
- backend/src/main.ts lines 64-86 (pg TIMESTAMP parser and Date serializer pinned to UTC)

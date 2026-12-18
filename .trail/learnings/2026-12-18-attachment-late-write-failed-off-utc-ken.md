---
title: "attachment-late-write failed off UTC: sweeper compared a JS Date with a database-written TIMESTAMP"
author: Ken
date: 2026-12-18
branch: fix/attachment-late-write-timezone
id: l-4e361b6f
scope: repo
status: active
src: agent
touches:
  - "backend/src/attachments/attachment-orphan-sweeper.service.ts#AttachmentOrphanSweeper.sweep"
  - backend/test/integration/attachment-late-write.integration.spec.ts
---

decided: AttachmentOrphanSweeper.sweep's candidate query compared upload_lease_expires_at (TIMESTAMP, written as CURRENT_TIMESTAMP + interval) with LessThan(new Date()). node-postgres serialises a Date in the process's local zone unless main.ts's UTC prepareValue patch is installed (integration tests do not install it), so a host west of UTC skipped every lease that expired less than its offset ago; 6 of 12 cases failed on an EST host, all passed under TZ=UTC. Now Raw(col => col < CURRENT_TIMESTAMP), matching the claim. The spec's own reads now compute lease/quarantine ms-left in SQL instead of Date.getTime() - Date.now().
ruled out: setting process.env.TZ inside a Jest spec to exercise a non-UTC zone. Jest sandboxes process.env, so Date and pg serialisation stay in the start-up zone (probed: getTimezoneOffset unchanged). The guard instead swaps pg/lib/utils prepareValue for Date params to what a UTC-11 process sends, with a self-check case; it fails against the old sweeper under TZ=UTC.
watch out: LessThan(new Date()) against a TIMESTAMP column also appears in token.service, two-factor.service and ai-insights.service; same class if those columns are written by CURRENT_TIMESTAMP.

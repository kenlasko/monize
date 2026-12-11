---
title: "Register Description column is measured, not tiered (issue 2992)"
author: Node
date: 2026-12-11
branch: claude/issue-2992
cost: { minutes: 77, tokens: 334515 }
touches:
  - e2e/scratch2992/compact-long-1600.png
  - e2e/scratch2992/debug.png
  - e2e/scratch2992/debug.spec.ts
  - e2e/scratch2992/measure.spec.ts
  - e2e/scratch2992/out-after.txt
  - e2e/scratch2992/out-after2-compact.txt
  - e2e/scratch2992/out-after2-dense.txt
  - e2e/scratch2992/out-after2-normal.txt
  - e2e/scratch2992/out-after3-compact.txt
  - e2e/scratch2992/out-after3-dense.txt
---

## Decided
- Description has its own `fits` tier (900px of register) in register-columns.ts; above that `useRegisterDescriptionFit` measures the rows on screen (layout effect before paint + ResizeObserver on the @container wrapper) and folds a squeeze into TransactionList's `tableHidden` set, like Folio's memo. A squeeze is "cell text < 96px OR table overflows the wrapper".
- The overflow test is the one that matters at Normal: the DESCRIPTION header label holds the column at ~148px even though the cells are `w-full max-w-0`, so content width alone never squeezes.
- The Compact/Dense payee priority share (`REGISTER_PAYEE_PRIORITY_SHARE`) applies only while the row draws Description: `registerPayeeLayout(density, isVisible('description'))`.
## Tried and ruled out
- "A long description elsewhere sizes the column": it cannot; the yield classes give Description only what the others leave. The real cause was the fixed 1536px tier.
- Applying the payee share from 900px unconditionally: cut payees to 20cqw with no Description to outrank.
## Watch out
- The fit is not monotonic in width: Tags (1280) and Ref #/Attachments (1536) appearing take the room back, so a squeeze retries on a 32px move either way.
- Measuring in Docker here: `next dev` in a container stalls on HMR; build on the host (`npm run build`, heap 4096) and serve `.next/standalone` from a node:24 container on the compose network. Building the frontend image OOM-killed the Docker daemon. For docs screenshots the backend needs PUBLIC_APP_URL/CORS_ORIGIN set to the frontend's container origin or sign-in fails.

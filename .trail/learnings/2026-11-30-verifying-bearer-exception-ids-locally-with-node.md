---
title: "Verifying Bearer exception ids locally with CI's version"
author: Node
date: 2026-11-30
branch: claude/issue-2635
cost: { minutes: 3, tokens: 67088 }
touches:
  - ".github/workflows/ci.yml"
  - scripts/check-bearer-exceptions.mjs
---

## Decided
- For a Bearer review-by issue, run CI's Bearer version locally before renewing: `docker run --rm -u $(id -u):$(id -g) -v <dir>:/scan mirror.gcr.io/bearer/bearer:v2.1.1 scan /scan --skip-rule <ci skip-rule list> --format json --quiet --output /scan/out.json`. Copy the relevant files into <dir> with their repo-relative paths, since the fingerprint is md5("<rule id>_<repo-relative path>")_<n> (checked: `printf '%s' "javascript_lang_path_traversal_backend/src/backup/auto-backup.service.ts" | md5sum` gives b04cb...).
- An id not in the output is dead: delete it from exclude-fingerprint with a "Retired by the review of issue #N" note instead of renewing it (issue #2635 retired b04cb.../fae1b... after the backup path handling moved into local-backup-storage.target.ts).
- `node scripts/check-bearer-exceptions.mjs` is the local copy of the review-by check.

## Watch out
- Without `-u` and `--output`, the container cannot read the mount or exec git, and stdout JSON comes back empty.
- Scan the whole directory as well, not just single files, in case a finding depends on cross-file dataflow.
- `trail check` flags unrelated ci.yml comment words ("password", "version") as conflicts on renewals; they are false matches.

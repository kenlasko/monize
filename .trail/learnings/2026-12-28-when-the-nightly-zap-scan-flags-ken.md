---
title: "When the nightly ZAP scan flags our own release notes for quoting an error message, reword the notes instead of ignoring the rule"
author: Ken
date: 2026-12-28
branch: docs/zap-release-notes-wording
id: l-120bde1a
scope: repo
status: active
src: agent
touches:
  - docs/release-notes/1.24.3.md
  - docs/release-notes/README.md
  - ".github/zap/rules.tsv"
  - backend/src/updates/release-notes.parser.ts
---

## Decided
- Issue #3371 (ZAP rule 10023, Debug Error Messages, on `/api/v1/updates/release-notes`) was a false positive: `docs/release-notes/1.24.3.md` quoted "Internal server error", and the public What's New endpoint serves the notes of the running version. The sentence was reworded, and `docs/release-notes/README.md` now says to describe a server error instead of quoting it.
- Rule 10023 stays active, because it is the scan's check for real error text in any response it crawls.
## Tried and ruled out
- `10023 IGNORE` in `.github/zap/rules.tsv`: an ignore there covers the whole site, so a real leaked error on another route would go unreported.
## Watch out
- The report gives only the matched words, and Nest's default 500 body has the same text. Before calling it a false positive, compare the served body with ZAP's phrase list (`debug-error-messages.txt` in zaproxy/zap-extensions, matched case-insensitively).
- The "All Changes" list may quote such text: `backend/src/updates/release-notes.parser.ts` leaves that section out of the response.

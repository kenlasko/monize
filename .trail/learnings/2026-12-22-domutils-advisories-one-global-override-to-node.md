---
title: "domutils advisories: one global override to 4.1, including under mailparser"
author: Node
date: 2026-12-22
branch: claude/issue-3236
cost: { minutes: 9, tokens: 57356 }
id: l-c2a2d8bf
scope: repo
status: active
src: agent
touches:
  - backend/package.json
---

## Decided
- All six domutils advisories (fixed only in 4.1.0) are closed by one global npm override rather than a lockfile bump alone, because mailparser and html-to-text pin htmlparser2 10, which carries its own domutils 3.2.2 copies and no 3.x fix exists.
- Forcing 4.x under htmlparser2 10 is safe here: it uses domutils only for getFeed and the DomUtils re-export, and neither mailparser nor html-to-text calls either.

In the code: `"domutils": "^4.1.2"` in backend/package.json overrides.

## Tried and ruled out
- `npm update domutils` alone: moves the top-level copy to 4.1.2 and leaves the two nested 3.2.2 copies vulnerable.

## Watch out
- Drop the override once mailparser and html-to-text depend on htmlparser2 12 or later.
- cheerio 1.2.0 does not work with domutils 4, so adding cheerio to the backend conflicts with this override.
- domutils 4 is ESM-only; the CommonJS copy of htmlparser2 10 loads it through Node's require(esm), so it needs Node 20.19 or later.

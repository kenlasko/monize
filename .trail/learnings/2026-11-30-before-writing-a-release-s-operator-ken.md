---
title: "Before writing a release's operator notes, check which contract migrations are already on main, not what earlier per-feature notes assumed"
author: Ken
date: 2026-11-30
branch: main
cost: { minutes: 8, tokens: 213544 }
id: l-7cd3d375
scope: repo
status: active
src: agent
touches:
  - README.md
  - docs/release-notes/1.22.0.md
  - docs/release-notes/README.md
  - frontend/src/components/whats-new/section-style.ts
  - backend/src/updates/release-notes.parser.ts
---

## Decided
For 1.22.0, the drop of categories.is_income (#2488) had already merged to main even though the per-feature notes (and a pre-written 1.23.0.md) said it would ship one release later. Because a release is cut from whatever is on main, the drop ships in 1.22.0. Its operator and API notes were folded into 1.22.0 and 1.23.0.md was deleted. Any rolling upgrade from 1.21.0 sees 1.21.0 pods fail category requests until the rollout completes, so the notes advise a Recreate rollout.

## Tried and ruled out
Trusting the release-notes files written during feature work: they describe the plan at the time, not what landed. Trusting the `contract-after:` marker in a migration header: it is a claim, and here it named the very release that ships the drop.

## Watch out
What's New picks a section's icon by heading keyword, first match wins, and the investments rule (`securit`) runs before the security rule. A heading such as "Security" therefore gets the investments icon; 1.22.0 used "Sign-in and privacy". The jest parser spec needs backend/node_modules; without them, the parser can be run directly with Node 24 type stripping.

In the code:
- Migrations in range: `git diff --name-status v<prev>..HEAD -- database/migrations`, then grep the new files for `contract-after`
- Icon rules: frontend/src/components/whats-new/section-style.ts (RULES)
- Parser without jest: copy backend/src/updates/release-notes.parser.ts next to a small .mts that imports parseReleaseNotes, then `node --experimental-strip-types run.mts docs/release-notes/<v>.md`

---
title: "A sticky table header paints its cells, and the e2e images must be built one at a time in the sandbox"
author: Node
date: 2026-12-22
branch: claude/issue-3206
cost: { minutes: 22, tokens: 144519 }
id: l-68ac84b6
scope: repo
status: active
src: agent
touches:
  - docs/frontend/ui-conventions.md
  - website/docs/images/security-form.light.png
  - website/docs/images/security-form.png
  - website/docs/investments.html
  - frontend/src/components/securities/SecurityForm.test.tsx
  - frontend/src/components/securities/SecurityForm.tsx
  - frontend/src/components/securities/SecurityLookupPicker.test.tsx
  - frontend/src/components/securities/SecurityLookupPicker.tsx
  - frontend/src/components/securities/security-form-modal.ts
---

## Decided
- The security lookup list's header showed rows through it only in the Folio and Pebble styles, because both make every table header section transparent. The background and stickiness now sit on each header cell, so no style rule needs an exception.
- "About 20% wider" became the next standard dialog size (17% wider) rather than a custom width.

In the code: `STICKY_TH_CLASS` in SecurityLookupPicker.tsx; the transparent rule is in ui-styles-kit.css; `securityFormModalProps` is `4xl`.

## Tried and ruled out
- Building the e2e backend and frontend images together (`up --build`): the Docker daemon died mid-build, most likely on its 6Gi limit. It restarted by itself; building one image, then the other, then `up -d --wait` worked.

## Watch out
- A screenshot of a sticky header proves nothing unless the list is really scrolled: set scrollTop on the table's parent right before the shot and log it. The first attempt scrolled the wrong moment and looked fine.
- `tsc --noEmit` in frontend needs NODE_OPTIONS=--max-old-space-size=4096 here.

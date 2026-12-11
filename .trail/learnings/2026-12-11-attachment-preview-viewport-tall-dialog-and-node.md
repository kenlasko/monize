---
title: "Attachment preview: viewport-tall dialog and Fit/Actual size for PDFs"
author: Node
date: 2026-12-11
branch: claude/issue-2995
cost: { minutes: 9, tokens: 120053 }
touches:
  - docs/frontend/ui-conventions.md
  - frontend/src/components/transactions/AttachmentPreviewDialog.test.tsx
  - frontend/src/components/transactions/AttachmentPreviewDialog.tsx
  - frontend/src/components/transactions/PdfPages.test.tsx
  - frontend/src/components/transactions/PdfPages.tsx
  - frontend/src/components/ui/Modal.test.tsx
  - frontend/src/components/ui/Modal.tsx
  - frontend/src/lib/attachment-preview/pdf-engine.test.ts
  - frontend/src/lib/attachment-preview/pdf-engine.ts
  - website/docs/search-index.json
---

## Decided
- The preview uses `Modal`'s new `fixedHeight="viewport"` (`h-[calc(100dvh-2rem)]`) instead of overriding the height through `className`: two arbitrary `h-[...]` classes on one element resolve by stylesheet order, not by the order they are written in, so an override is unreliable. Every other `fixedHeight` caller keeps `h-[min(90vh,56rem)]`.
- PDF "Actual size" is pdf.js scale 96/72 (`PDF_CSS_UNITS`): CSS px per PDF point, the 100% that browser PDF viewers use. `renderPage` takes a `PdfPageScale` (`{kind:'width',cssWidth}` or `{kind:'actual'}`), so each page in a mixed-size document keeps its own printed size.
- PDF "Fit to screen" stays fit-to-WIDTH (the existing behaviour), not "whole page fits in the height". This was flagged to the user as a possible follow-up.
- `PdfPages` keys drawn pages on a scale key (`'actual'` or `w<width>`). The placeholder layout effect now also resizes pages drawn at another key, so pages released after a switch do not keep a stale box.

## Tried and ruled out
- Making the PdfPages container `w-max min-w-full` in actual mode: its ResizeObserver would then report the canvas width, and switching back to Fit would draw once at that stale width. Kept `w-full`; the canvas overflows (`max-w-none`) and the dialog body scrolls sideways.
- `eslint-disable react-hooks/exhaustive-deps` around a memoised scale object: building the scale inside the effect avoids it.

## Watch out
- This worktree had no `frontend/node_modules`; `npx vitest` silently picked up an npx-cached vite and failed with "Cannot find module 'vitest/config'". Run `npm ci` first.
- `npm run type-check` ran out of memory at Node's default heap; `NODE_OPTIONS=--max-old-space-size=4096` works.
- The docs screenshot `transaction-attachments` shows the form's attachment list, not the preview dialog, so a preview-only change needs no screenshot regeneration.

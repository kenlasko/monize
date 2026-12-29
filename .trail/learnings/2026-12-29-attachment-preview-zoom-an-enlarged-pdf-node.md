---
title: "Attachment preview zoom: an enlarged PDF page is one capped canvas plus a sharp one over the visible part"
author: Node
date: 2026-12-29
branch: claude/issue-3403
cost: { minutes: 16, tokens: 236196 }
id: l-fbea2ff4
scope: repo
status: active
src: agent
touches:
  - frontend/src/components/transactions/AttachmentPreviewDialog.test.tsx
  - frontend/src/components/transactions/AttachmentPreviewDialog.tsx
  - frontend/src/components/transactions/PdfPages.test.tsx
  - frontend/src/components/transactions/PdfPages.tsx
  - frontend/src/components/transactions/PreviewImage.tsx
  - frontend/src/components/transactions/PreviewZoomToolbar.tsx
  - frontend/src/hooks/usePdfPageRenderer.ts
  - frontend/src/hooks/usePreviewZoom.ts
  - frontend/src/i18n/messages/de/attachments.json
  - frontend/src/i18n/messages/en/attachments.json
---

## Decided
- Issue #3403: Fit width, levels from 50% to 400% and Ctrl+wheel, for images as well as PDFs, because the two share one toolbar. "Fit to screen" doubles as the reset.
- A whole page never gets a canvas over 4 megapixels. When that is softer than the screen, a second canvas redraws only the visible part and follows the scroll. A till receipt at Fit width is about 1100 by 11000 pixels, so raising the cap would have cost the tab on a phone, and keeping it alone gave blurred text.
- Pages are drawn off screen and copied over when finished, and a change of scale waits 120 ms, so repeated zooming never shows a blank page.
- The keyboard shortcuts are plain + - 0 inside the viewer. Ctrl and + is left to the browser's own page zoom.

## Tried and ruled out
- Letting the pixel ratio stop at 1, as before: the budget then does not hold for any enlarged page.
- Setting an image's size in the markup: the reader's place has to be read off the old size first, so the size is applied in a layout effect.

## Watch out
- The scroller reserves its scrollbar gutter. Without it, a page fitted to the width can flip between two sizes as the scrollbar comes and goes.
- The real dialog can be checked without the full stack: a small Vite page that renders it with a staged file, run inside the Playwright image already pulled on the worker. The host has no browser libraries.

In the code: `frontend/src/hooks/usePdfPageRenderer.ts`, `frontend/src/hooks/usePreviewZoom.ts`, `frontend/src/lib/attachment-preview/page-scale.ts`, `scroll-anchor.ts`.

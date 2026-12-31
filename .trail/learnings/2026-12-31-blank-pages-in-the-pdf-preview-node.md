---
title: "Blank pages in the PDF preview come from missing pdf.js decoder files, not from the length of the document"
author: Node
date: 2026-12-31
branch: claude/issue-3466
cost: { minutes: 8, tokens: 132066 }
id: l-84dae156
scope: repo
status: active
src: agent
touches:
  - frontend/scripts/copy-vendor.mjs
  - frontend/src/lib/attachment-preview/pdf-engine.ts
---

## Decided
- Issue #3466 (a 28-page PDF showed 28 blank pages) was a scan, or behaves like one: pdf.js decodes CCITT fax, JBIG2 and JPEG 2000 images with WebAssembly files it fetches at run time, and we neither served them nor told it where they were. It logs a warning and finishes the page blank, so our own error message never shows. We now serve the decoders and the character maps for Asian fonts beside the worker.
- The character maps were left out before to save 1.7 MB. They are in now, because the text they cover went missing in the same silent way.

## Tried and ruled out
- Page count or file size as the cause: a 28-page document of JPEG pages, larger than the fax one, always drew correctly.
- Serving the JavaScript fallbacks for browsers without WebAssembly: every script we serve is on a reviewed list, and widening that guard needs its own agreement. Such a browser still sees a blank scan.

## Watch out
- An upgrade of pdf.js can rename or add a decoder. A test runs the copy script and compares it with what the installed worker asks for.
- To reproduce without the full stack: a small Vite page that renders the viewer, driven by the Chromium already on the worker, with PDFs built by Pillow (it writes CCITT group 4 and JPEG 2000).

In the code: `frontend/scripts/copy-vendor.mjs`, `frontend/src/lib/attachment-preview/pdf-engine.ts` (`wasmUrl`, `cMapUrl`), `pdf-vendor-assets.test.ts`.

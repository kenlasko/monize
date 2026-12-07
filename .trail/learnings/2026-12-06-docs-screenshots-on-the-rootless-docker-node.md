---
title: "Docs screenshots on the rootless-Docker worker: three traps and the working recipe"
author: Node
date: 2026-12-06
branch: claude/issue-2843
cost: { minutes: 14, tokens: 46721 }
touches:
  - e2e/docs-screenshots/accounts.spec.ts
  - website/docs/images/account-form-mortgage-fees.light.png
  - website/docs/images/account-form-mortgage-fees.png
  - website/docs/images/account-form-mortgage.light.png
  - website/docs/images/account-form-mortgage.png
  - website/docs/images/create-account-form-crypto.light.png
  - website/docs/images/create-account-form-crypto.png
  - website/docs/images/create-account-form.light.png
  - website/docs/images/create-account-form.png
  - website/README.md
---

## Decided
- Recipe that worked (issue #2843): the website/README.md "Screenshots" steps, with the override file also setting `NODE_OPTIONS: "--max-old-space-size=4096"` on backend, compose project `issue-<n>`; `npm run docs:admin` and the demo seed from the host; captures run in the pinned Playwright image as container root: `docker run --rm --init --ipc=host --network host -e HOME=/tmp -e BASE_URL=http://localhost:3001 -v "$PWD":/work -w /work/e2e <IMAGE from scripts/e2e-playwright.sh> npx playwright test --config playwright.docs.config.ts --project=dark --project=light docs-screenshots/<page>.spec.ts -g "<names>"`.
- Lossless recompress without a host tool: `docker run --rm -v "$PWD/website/docs/images":/img -w /img mirror.gcr.io/library/alpine:3.22 sh -c "apk add --no-cache oxipng && oxipng -o 3 --strip safe <files>"`.

## Tried and ruled out
- Host `npx playwright install chromium`: the headless shell lacks libglib-2.0 on the worker.
- `scripts/e2e-playwright.sh` as is: its `--user $(id -u)` maps to a foreign uid under rootless Docker, so writes to e2e/test-results-* fail with EACCES.

## Watch out
- The e2e backend's boot-time `nest build` dies with heap OOM at the default ~2 GB heap.
- website/docs/*.html embeds each picture's width/height; rerun `npm run docs:build` when a retake changes a picture's size.

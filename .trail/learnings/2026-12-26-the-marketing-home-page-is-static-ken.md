---
title: "The marketing home page is static HTML checked against the source, and its pictures need the demo's holdings rebuilt first"
author: Ken
date: 2026-12-26
branch: feat/website-home-rework
cost: { minutes: 6, tokens: 28133 }
id: l-d0d08d55
scope: repo
status: active
src: agent
touches:
  - website/index.html
  - website/assets/js/app.js
  - website/assets/css/styles.css
  - website/README.md
  - frontend/src/test/website-home-facts.test.ts
  - e2e/readme/01-seed.spec.ts
  - e2e/docs-screenshots/bills-and-deposits.spec.ts
  - backend/src/database/demo-seed.service.ts
---

## Decided
- The marketing home page is complete static HTML and its script only adds behaviour. It used to be drawn from arrays in the script, so it was blank without JavaScript, its menu links stopped short while pictures loaded, and its claims were never compared with the app.
- Every count, report name, install step, quote and picture size on the page is checked against the source by a test. The page had said 46 reports of 48, ten account types of eleven, three looks of four, and gave install steps the server refuses to start with.
- The screenshot gallery, the report tile wall and the feature card wall were removed with Ken's approval (2026-12-26). The site keeps its own calm look and does not imitate the app.
- Before the pictures are taken, the capture seed rebuilds the demo's holdings from its trades. The demo seeder splits each holding into three equal purchases and rounds down, so the trades hold fewer shares than the holdings (VCN 198, not 200). The dashboard replays trades and the account list reads holdings, so they showed net worths $2,906.58 apart.

In the code: `frontend/src/test/website-home-facts.test.ts`, `POST /holdings/rebuild` in `e2e/readme/01-seed.spec.ts`, `Math.floor(sec.quantity / 3)` in `backend/src/database/demo-seed.service.ts` (not fixed here).

## Tried and ruled out
- Treating the two net worths as a recalculation that had not finished, and retaking the pictures: the same gap came back, because the data itself disagreed.
- Taking the pictures in one pass: some captures add data, so the dark and light versions differed. Run them once to let every capture add its data, then again with `--no-deps`.

## Watch out
- `styles.css` is shared with every guide page. Dropping the plain `pre` rule made the Windows guide 843px wide on a 390px phone. Compare a guide page before and after any change to the shared part.
- `import-mny-verification` only passes together with `import-mny-progress`.

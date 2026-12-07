# Email receipts live preview: agent task list

> Companion to [`email-receipt-live-preview.md`](./email-receipt-live-preview.md)
> (the proposal). Do the tasks in dependency order and mark each one done.

## How to use this list (read first, every session)

- Q1 and Q2 in section 7 of the proposal are answered. Do not re-ask them.
- **The preview reads only.** It runs the same dry run as `test`, with the
  matcher skipped. A task that makes the preview write anything, or compute a
  read differently from `test`, is wrong: stop.
- **The frame rule.** Only `EmailPreviewFrame.tsx` may carry
  `sandbox="allow-same-origin"`, and no file may carry `allow-scripts`. Any
  other loosening is a new decision for the maintainer.
- **Definition of done**, per `AGENTS.md` "Required before you push":
  - `backend/`: `npm run lint && npx tsc --noEmit && npm run typecheck`, then
    `npm run test:changed`. B2 adds an endpoint and a query path, so it also
    needs `npm run build && npm run test:integration`.
  - `frontend/`: `npm run lint && npm run type-check && npm run i18n:check`,
    `npm run test:changed`, `npm run build`.
  - Stage new files before running a guard (`git add -N`).

## Task graph

| ID | Task | Depends on | Status |
|----|------|-----------|--------|
| B1 | Capture spans (`ReceiptTraceHit.value`) and `ReceiptTrace.itemSection`, receipt and trade | -- | [x] `matchGlobWithCaptureRanges`, `captureSpan` (side table in `receipt-glob.ts`), `parse-receipt.spans.spec.ts` |
| B2 | `POST /email-receipt-parsers/read`: shared dry run, matcher skipped, throttle 120/min | B1 | [x] `dryRunReceipt(..., { match: false })`, `EmailReceiptParsersService.read`; integration case in `email-receipts-profile.integration.spec.ts` |
| F1 | Frontend types and API client for B1 and B2 | B2 | [x] `ReceiptTraceSpan`, `ReceiptTraceSection`, `emailReceiptsApi.parsers.read` |
| F2 | Highlight model and the input-to-field map (pure lib) | F1 | [x] `lib/email-receipt-marks.ts` (`buildLineMarks`, `fieldForInput`) |
| F3 | Numbered lines with marks and focus scroll | F2 | [x] `MarkedEmailLines` (the detail dialog's `EmailLinesView` is unchanged) |
| F4 | HTML marker, and the contract test with the backend's folding | F2 | [x] `lib/email-html-marks.ts`, `email-html-marks.contract.test.ts` |
| F5 | `EmailPreviewFrame` and the frame guard | F4 | [x] guard in `EmailHtmlFrame.test.tsx` |
| F6 | `useParserLiveRead` and the `ParserLivePreview` pane; the editor split; picker moved; focus tracking | F3, F5 | [x] `useStoredReceiptChoices`; `ParserTestPanel` takes `receiptId` |
| D1 | Docs: `docs/frontend/ui-conventions.md` frame exception, `email-receipts.md` design note, `website/docs/email-receipts.md` section | F6 | [x] text; the editor screenshot is not retaken (needs the e2e docs stack) |
| T1 | Translate every locale | F6 | [x] |

## Tasks

### B1. Spans and section

Files: `backend/src/email-receipts/parsing/receipt-glob.ts`,
`receipt-lines.ts` (`traceMatch`), `parse-receipt.ts`, `parse-trade.ts`,
`receipt-parser.types.ts`.

- Carry `[start, end)` out of `matchGlobWithCaptures` next to the captures.
  Do not change the shape of `GlobCaptures`, because the rule matcher shares
  it. Adjust for the `WRAPPING` trim.
- Acceptance: the backend-unit rows of the proposal's test matrix. Every
  existing parse spec passes unchanged; the new fields are additive.

### B2. The read endpoint

Files: `backend/src/email-receipts/parsers/email-receipt-parsers.controller.ts`,
`email-receipt-parsers.service.ts`, `receipt-dry-run.ts`.

- One code path with a `match: boolean` option. `test` passes `true`.
- Acceptance: the B2 rows of the matrix, including the integration rows.

### F2 to F5. Library and frame

Files: `frontend/src/lib/email-receipt-marks.ts`,
`frontend/src/lib/email-html-marks.ts`,
`frontend/src/components/email-receipts/MarkedEmailLines.tsx`,
`EmailPreviewFrame.tsx`, `EmailHtmlFrame.test.tsx` (guard).

- Acceptance: the frontend lib and guard rows of the matrix.

### F6. Editor

Files: `ParserEditorDialog.tsx` (stays under 800 lines: the pane is its own
file), a new `ParserLivePreview.tsx`, `ParserTestPanel.tsx` (takes
`receiptId` as a prop), and new `hooks/useParserLiveRead.ts` and
`hooks/useStoredReceiptChoices.ts`.

- Grep `e2e/` for the test panel's picker label ("Email to test") and the Test
  button before moving them.
- Acceptance: the component rows of the matrix.

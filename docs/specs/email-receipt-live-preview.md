# Email receipts: live preview while editing a profile

Specification of the live preview in the email receipt profile editor: the
chosen email shown beside the form, with what each pattern reads marked in the
rendered HTML and in the numbered lines as the user types. It shipped in PR
#2912 (merge 824669ea9): the capture spans and item section on the trace
(`backend/src/email-receipts/parsing/`), the read-only
`POST /email-receipt-parsers/read` (`EmailReceiptParsersService.read`, the
same dry run as `test` with the matcher skipped), and on the frontend
`ParserLivePreview.tsx`, `EmailPreviewFrame.tsx` and `MarkedEmailLines.tsx` in
`frontend/src/components/email-receipts/`, with `lib/email-receipt-marks.ts`
and `lib/email-html-marks.ts`. No system invariant moves (section 4); the
frame rule in section 3.7 is held by the guard in `EmailHtmlFrame.test.tsx`.
The maintainer's two decisions are recorded in section 7. The plan is retired
and this document is kept as the specification the code is held to; the one
item left undone is recorded under Follow-ups at the end.

## 1. Goal

Writing a receipt or trade profile by hand is guesswork. Today you edit
patterns, press Test, and read a "Matched by" list of line numbers. The goal is
to show the email next to the form and mark what each pattern reads as you
type it, in the rendered HTML and in the text. The field you are in is drawn
more strongly, and the view scrolls to it. This applies to order receipts and
brokerage trades alike.

Out of scope: changing what a profile can express, the wizard
(`ProfileWizard`), and the AI draft flow. Those can reuse the pane later.

## 2. What existed before this feature

As written before the build; section 3 is what changed.

- `ParserEditorDialog` (`Modal maxWidth="3xl"`, one column) holds the form or
  the JSON editor. At the bottom is `ParserTestPanel`, which has an email picker
  and a Test button.
- Test calls `POST /email-receipt-parsers/test` (`EmailReceiptParsersService.test`,
  `backend/src/email-receipts/parsers/receipt-dry-run.ts`, throttle 30/min). The call reads the
  email, runs the definition, runs the transaction matcher and returns
  `parsed`, `trace`, `match` and `matchTrace`. It writes nothing.
- The trace (`ReceiptTrace` / `ReceiptTradeTrace` in
  `backend/src/email-receipts/parsing/receipt-parser.types.ts`) gives each
  field's entry, glob, 1-based line number and line text (line 0 is the
  subject), the label line of a labelled entry, every line of a multi-line
  pattern, and the lines of each item. It does **not** say where in the line
  the value was captured, and it does not give the item section's bounds
  (`startAfter` / `stopAt`).
- Lines come from `ReceiptSourceLines`. For the `text` source,
  `normalizeReceiptLines` splits the stored text, folds whitespace, drops
  invisible characters and drops empty lines. For the `html` source,
  `scanReceiptHtml` (`imap/html-lines.util.ts`, htmlparser2) breaks a line at
  every block element and table cell, writes `[image: alt]` lines for images
  and `<href>` lines for links.
- `EmailBodyView` shows HTML, Text and Lines views. `EmailHtmlFrame` is an
  `<iframe sandbox="" srcDoc>` whose document starts with a CSP meta. Its test
  pins the empty sandbox and the absence of `dangerouslySetInnerHTML`.

## 3. The design

### 3.1 Layout

On `lg` and wider screens the dialog grows to `6xl` and splits into two
columns. The form stays on the left and scrolls as it does today. A preview
pane sits on the right and stays pinned (`sticky top-0`, capped at the dialog's
height). The pane holds the email picker (moved out of `ParserTestPanel`, which
then tests the email chosen here), an HTML/Text toggle, the email itself and a
one-line summary of what was read (for example, "Order 123, total 45.67, 3
items"). Below `lg` the pane stacks above the form in a collapsible section
that starts open once an email is chosen.

The Test button and its matcher result stay where they are, because matching
against transactions is a separate, heavier question (3.4).

### 3.2 What gets highlighted

The highlight model is a pure function,
`buildLineMarks` in `frontend/src/lib/email-receipt-marks.ts`. From a trace and the
focused field it returns a list of marks, each one
`{ kind, field, start?, end?, tint? }`, keyed by line. Focus is applied where a mark is drawn, so a change of field never rebuilds them:

| kind | from | drawn as |
|---|---|---|
| `value` | a hit's captured value (`span` from 3.3) | strong fill |
| `line` | the rest of the line a hit read; every line of a multi-line hit | light fill |
| `label` | a labelled entry's label line | dotted underline |
| `item` | each item line | light fill, alternating two tints per item |
| `section` | the item section's first and last line (3.3) | a rule above and below |
| `guard` | `requireLine` / `skipIfLine` / `waitIfLine` hits | outline |

The colour depends on whether the mark belongs to the focused field. Every
field is drawn in a cool tint, and the focused field is drawn in amber with a
stronger value fill. The `subjectContains` and `fromDomains`
fields mark the subject and sender header lines shown above the body, which
the client can compute without the server.

Focus is tracked with `onFocusCapture` on the form, mapped from the input's
`id` to the trace key by `fieldForInput` (one table, `INPUT_FIELDS`) that covers
the receipt fields (`parser-order-id` to `orderId`, `parser-total` to `total`
and `paid`, `parser-item-patterns` to `items`, `parser-start-after` /
`parser-stop-at` to `section`, and so on) and the trade fields (the ids in
`ParserTradeFields`, `GUARD_IDS` and `TradeAccountRulesFields`). A field with
no mapping, such as matching windows or category, focuses nothing and leaves
every mark neutral. A test fails when a pattern input's id is missing from the
map.

### 3.3 Backend: spans and a cheap preview read

1. **Capture spans.** `ReceiptTraceHit` gains
   `value?: { line: number; start: number; end: number }`: the
   `[start, end)` character range, in the normalized line, of the capture that
   produced the field's value (the trimmed range, matching `readable()`). The
   glob matcher already computes `begin` and `starts[i + 1]` in
   `matchGlobWithCaptures`. The task is to carry those offsets out alongside
   the frozen captures. They are adjusted for the trim, and the literal-star
   swap does not change lengths. For a multi-line pattern, `line` is the part
   that holds the capture (`capturePart`). Trade hits get the same field.
   The field is optional, so an older client ignores it.
2. **Item section.** `ReceiptTrace` gains
   `itemSection?: { start: number; end: number } | null`, 1-based and
   inclusive, from `itemSectionRange`. It is null when `startAfter` was set and
   never found.
3. **Preview read.** `POST /email-receipt-parsers/read` (`preview` already
   names the saved-parser sample run, `POST :id/preview`) takes the same DTO
   as `test` and runs the same `dryRunReceipt` path with the matcher step
   skipped. It returns `{ outcome, parsed, trade?, links?, component?, trace }`
   with no `match`, `matchTrace`, `candidateCount` or `transaction`. The
   throttle is 120/min, which covers about two calls a second while typing
   once the client debounces. Its body is `ReadEmailReceiptParserDto`, the
   test's without `componentDrafts`, so the read that re-reads other stored
   emails stays at `test`'s rate. It is not `@PatScope("read")`: the editor signs
   in with its session, and a token's read scope stays the reviewed list in
   `pat-access.routes.guard.spec.ts`. Like `test`, it reads only; the component and
   link reads stay because they are reads. Both endpoints share one code path,
   so a preview always reads exactly what a test reads ("a preview computes
   what the commit will do, through the same code").

### 3.4 Live updates on the client

`useParserLiveRead(definition, receiptId, payeeId)` reads 400 ms after the
last change, but only when an email is chosen and the definition is not null.
Each response is kept with its request key (the serialized definition plus the
receipt id) and adopted only if that key is still current
(`docs/frontend/api-and-cache.md`). The read route reads a profile still
being written: `readableDefinition` (`backend/src/email-receipts/parsing/readable-definition.ts`)
sets aside each part the validator refuses, skips the checks that a profile can
book what it reads, and returns the parts it left out as `setAside`, so the
chips of the finished parts appear one by one (issue #2918). The preview lists
no problems while a profile is written (the status line only says that
unfinished parts are not marked); Save names them, in a popup and then the
red list under the form. A refusal from the validator (400), now only for a
draft with nothing readable left, keeps the last marks, dims them and says
they are from an earlier version. Any other failure
is said as a failure with its message, and the last marks stay, dimmed. A
429 is retried once after the server's `Retry-After` (10 s when it names
none); only a second one is a failure. A reading keeps the `source` it read,
and the pane numbers its marks on those lines even when the form's JSON stops
parsing or names the other source. Nothing is read while the preview is
folded away below `lg`. A failed request is never shown as "nothing
matched".

The JSON mode feeds the same hook, because `definition` already comes from
either mode.

### 3.5 Text view

In the editor, the Text view shows the numbered lines of the source the
profile reads (`lines.text` or `lines.html`), which is what the patterns are
matched against. Line numbers match the trace. `MarkedEmailLines` draws them:
a marked line gets its fills, a `value` span is wrapped in a `<mark>`, and the
list (not the dialog) scrolls to the focused field's first line, without
smooth scrolling under reduced motion. The detail dialog keeps `EmailLinesView`
and its three views unchanged.

### 3.6 HTML view

`frontend/src/lib/email-html-marks.ts` (`markEmailHtml`):

1. Parse the email's HTML with `DOMParser` (an inert document: no script
   runs and nothing loads).
2. Walk its text nodes in document order and skip the elements the server
   skips (`head`, `title`, `script`, `style`, `noscript`, `template`). Build
   the folded text stream (the same invisible-character set and whitespace
   folding as `foldWhitespace`) with a map from stream offset to
   `(node, offset)`. Text in two different block elements (the server's
   `BLOCK_TAGS`) is kept apart by a space that belongs to no node, so a
   text-part line spanning two cells of minified HTML is found.
   `email-html-marks.contract.test.ts` holds the invisible characters and the
   block list equal to the backend's.
3. For each marked line, in line order, search the stream forward from the
   previous hit for the line's text. Lines are in document order, so the
   search is linear and a repeated label such as "Total" resolves to the
   right one; a line not found after the previous one is looked for from the
   top. Wrap the found range, or for a `value` mark only its span, in
   `<mark data-mz-*="fields">` elements (one attribute per kind), splitting
   text nodes as needed. A `<style>` in the frame draws them, and a second,
   empty one holds the focus rules.
4. An `[image: X]` line outlines the `<img>` whose `alt` is X. A `<href>`
   line outlines its `<a>`. A line that cannot be found is listed under the
   frame ("Line 14 is in the email's text but not in its HTML; see the Text
   view"). This happens mainly when a text-source profile reads a text part
   that the HTML does not contain.
5. Drop every `<meta http-equiv>` of the email, every `target` on its links,
   areas and forms, and its own `<base>` (a `refresh`, or a click on a
   `target="_self"` link, to one of the app's own addresses would load it in
   the same-origin frame with the reader's cookies), every SVG or MathML link
   (which ignores the HTML base target; unwrapped, not just stripped, since
   an SVG `<set>` can write an `href` back), serialize the document and pass it to the frame as
   `srcDoc`, behind the same CSP meta prefix as `buildEmailFrameDocument`.

When the frame loads, and when the focused field changes, the editor rewrites
the focus `<style>` in `contentDocument` and scrolls the frame's own document
(not `scrollIntoView`, which would scroll the dialog too) to the field's first
mark. This requires `allow-same-origin` (decision Q1). It does nothing when no
field is focused. Marks are recomputed only when the trace changes, so moving
between fields never reloads the frame.

### 3.7 The frame

There is a new component, `EmailPreviewFrame`, used only by the editor. It has
`sandbox="allow-same-origin"` and nothing else: no `allow-scripts`,
`allow-forms`, `allow-popups` or `allow-top-navigation`. The document has the
same CSP meta prefix and `referrerPolicy="no-referrer"`. `EmailHtmlFrame` and
the detail dialog keep `sandbox=""`.

Why this is safe enough here: without `allow-scripts`, no script in the
email runs, so nothing in the frame can use the shared origin. The
same-origin grant lets the parent page read and scroll the frame, not the
other way round. The CSP meta still refuses every remote load, and the app's
own policy still applies to a `srcdoc` document. What changes is that a future
edit adding `allow-scripts` to this frame would be a full XSS. The guard below
holds against that.

Guard (replacing the one in `EmailHtmlFrame.test.tsx`): every `<iframe` under
`components/email-receipts/` has either `sandbox=""` or, in
`EmailPreviewFrame.tsx` only, `sandbox="allow-same-origin"`. No file in the
tree contains `allow-scripts`, and `dangerouslySetInnerHTML` stays banned.
`docs/frontend/ui-conventions.md` (the email frame section) and the design
doc `email-receipts.md` section on the frame record the exception and why.

## 4. Invariants

No INV-RECEIPT entry moves. The preview read writes nothing, the same as
`test`. The new frame exception is a UI security rule, recorded in
`docs/frontend/ui-conventions.md` and held by the guard in 3.7. It is not a
system invariant.

## 5. Test matrix

| Layer | Case |
|---|---|
| backend unit | span of a lazy and a greedy reading; trimmed value (`**$12.34**` gives the span of `$12.34`); literal `{*}`; multi-line pattern (span on the capture's part); labelled entry; trade hit; `itemSection` with both markers, only `startAfter`, only `stopAt`, and a missing `startAfter` (null) |
| backend unit | preview returns the same `parsed` and `trace` as test for the same input and never calls the matcher's candidate query |
| backend integration | preview on another user's receipt is 404; preview writes no row (count before and after) |
| frontend lib | highlight model: every mark kind, a server that sends no `value` (line fill only); `fieldForInput` covers every pattern input id |
| frontend lib | `markEmailHtml`: a value inside a `<td>`; a line split over `<b>` inline elements; NBSP and zero-width characters; a repeated label resolving forward; `[image: X]`; a missing line reported; hostile input (`<script>`, `onerror`, `<meta refresh>`) still inert in the output |
| frontend component | typing in a pattern field fires one preview after the debounce; a stale response is dropped; a 400 greys the marks and shows problems; focus moves the focused tint and scrolls the Text view; HTML view scrolls the frame |
| frontend guard | the frame rule in 3.7 |
| e2e docs screenshot | the editor with an email chosen (not yet retaken: see Follow-ups) |

## 6. Risks

- **Mapping HTML lines back to rendered text is a search, not a stored
  offset.** The server could return source offsets from htmlparser2 instead.
  That was rejected because entity decoding makes in-node offsets fragile and
  would put a second consumer on the one htmlparser2 file. The search is exact
  for html-source profiles (same text, same order) and best effort for
  text-source ones, and every miss is named on screen.
- **Folding rules are copied to the client.** A contract test reads the
  backend's `INVISIBLE` and `BLOCK_TAGS` and fails on any difference.
- **Throttle.** 120/min with a 400 ms debounce is enough for continuous
  typing. If it proves tight, raise it rather than drop the debounce.

## 7. Decisions

- **Q1. Scrolling the HTML view (answered 2026-12-07):** allow-same-origin on
  the editor's preview frame only, with no scripts. The detail dialog keeps
  the empty sandbox.
- **Q2. Layout (answered 2026-12-07):** side by side on wide screens, stacked
  and collapsible below `lg`.
- **Q3. Text view content (default, not asked):** the numbered lines of the
  profile's source, not the raw text part, because those lines are what the
  patterns read and the trace numbers them.

## 8. Follow-ups

Every task of the retired task list was done but one part of D1.

- **The editor screenshot was not retaken.** The website text describes the
  preview, but `website/docs/images/email-receipts-profile-editor.png` (and
  its `.light` twin), taken by the `email-receipts-profile-editor` case in
  `e2e/docs-screenshots/email-receipts.spec.ts`, still shows the editor
  before the pane. Retaking it needs the e2e docs stack; the shot should show
  the editor with an email chosen.

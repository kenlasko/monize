# In-app help

Specification of in-app help: the user guide in `website/docs/` ships inside
each release, the backend serves it through a public, read-only help API, and
the app shows it in a side panel beside the screen it explains, searches it
from any screen, links to it from tooltips, empty states and error messages,
and lets the assistant and MCP clients answer usage questions from it with a
citation. Before this work the guide was published only at
www.monize.net/docs, every link opened a new browser tab, and an instance that
was offline or a version behind got help that did not match it. It shipped as
seven plans: plans 1 and 2 in PR #2047 (merge 78574426a), plan 3 in PR #2064
(df0516117), plan 4 in PR #2066 (f3799f089), plan 5's mechanism in PR #2058
(d4f011bff) with its link batches in PRs #2065, #2062, #2061 and #2867, plan 6
in PR #2067 (b89b1c72a) and plan 7 in PR #2059 (dcde3e7e5). The code is in
`backend/src/help/`, `frontend/src/components/help/` and
`backend/src/mcp/tools/help.tool.ts`. The plans are retired and this document
is kept as the specification the code is held to; what they left open is
recorded under Follow-ups at the end.

Sections 1 to 3 hold what every part shares. Sections 4 to 10 carry, one per
plan, the rules that are not stated elsewhere; the rules a layer index already
states (`docs/frontend/ui-conventions.md` for the panel, the `?` icon, the
global shortcuts, `learnMore`, `HelpLink` and `isGuideUrl`;
`docs/backend/ai-and-payees.md` and `docs/backend/mcp.md` for `search_help`)
are not repeated here.

## 1. Assumptions the design rests on

Verified against the tree in 2026-11, when the plans were written.

- The guide is Markdown in `website/docs/`, one file per page, its order and
  groups in `website/docs/nav.json`. `frontend/scripts/build-website-docs.mjs`
  renders it into the static site and writes `website/docs/search-index.json`,
  one entry per h2/h3 section (`u` URL with anchor, `p` page title, `h`
  heading, `x` plain text). `npm run docs:check` (run by
  `frontend/src/test/website-docs.test.ts`) fails when a generated file is
  stale.
- Every link from the app into the guide is a key in
  `frontend/src/lib/docs-links.ts`; `docs-links.test.ts` fails when a page or
  anchor a key names is gone.
- The app's CSP (`frontend/src/proxy.ts`) is `connect-src 'self'` and
  `img-src 'self' data: blob:`. Anything the app reads has to come from its own
  origin. The frontend proxies `/api/*` to the backend, so `/api/v1/...` is the
  app's own origin.
- The frontend image is built with `./frontend` as its Docker context, so it
  cannot see `website/`. The backend image is built from the repository root
  and already copied `docs/release-notes` into itself so `ReleaseNotesService`
  (`backend/src/updates/release-notes.service.ts`) can serve What's New
  offline. That service and its public `ReleaseNotesController` are the
  precedent this work follows.
- The guide is English only. The app ships about 20 locales.

## 2. Shared decisions

1. **The guide ships inside each release and is served by the backend.** The
   backend image copies `website/docs` (Markdown, `nav.json`,
   `search-index.json`, and since plan 7 the screenshots as WebP) exactly as
   it copies the release notes, and a public, read-only help API serves it.
   Help therefore matches the running version, works on an
   internet-isolated instance and needs no CSP change. Rejected: committing a
   second generated copy into `frontend/` (duplicates about 0.7 MB that must be
   kept in step, and the backend would still need its own copy for the
   assistant); fetching from monize.net (CSP change, version drift, fails
   offline).
2. **Screenshots in both themes, as WebP.** This superseded the first
   decision, "text only" (issue #2057). The backend image converts
   `website/docs/images` to WebP at build time (31 MB of PNG becomes about
   13 MB) and the help API serves it; the panel shows the picture matching the
   app's theme, the dark one where a picture has no `.light` twin, as the
   website does. A picture the bundle lacks still shows its caption and a link
   to the same section on monize.net. Section 10 has the details.
3. **One search, on the server.** The help panel's search, the command palette
   and the assistant tool all call the same backend scorer, so they cannot rank
   differently and no client-side search dependency is added.
4. **A destination is a `docs-links.ts` key.** Every entry point (panel,
   tooltip link, empty state, tour step, citation) names a key, never a URL, so
   the existing anchor check covers all of them.
5. **English content inside translated chrome.** Every control around the help
   text is translated as usual; the content is English, and a reader whose
   locale is not English sees one translated line saying so.
6. **A slug is looked up, never joined into a path.** The API serves only pages
   named in `nav.json` (plus `index`); anything else is a 404. The same holds
   for screenshot names, the rule the website applies to them
   (`website/README.md`).
7. **The help API is public**, usable on the login and 2FA screens like the
   release notes. It takes no user data and answers only safe GETs; the global
   `ThrottlerGuard` still applies.

## 3. The command palette

The overview left one decision to the owner: whether help search would grow
into a full command palette (pages and actions as well as help). It was
settled by building one, in PR #2089 (3076cdefa) and PR #2322. `Ctrl/Cmd+K`
opens the command palette (`frontend/src/components/command-palette/`), which
takes the guide as one of its sources through the same `GET /help/search`
scorer and opens a guide result in the help panel. Help search keeps the bare
`?` outside an editable element. Where the palette cannot open (over another
dialog, where a palette navigation would be undone by the dialog's history
entry, or on a signed-out page, where its reads would fail), `Ctrl/Cmd+K`
opens help search instead.

## 4. Plan 1: the bundled guide and the help API

- **Packaging.** `backend/Dockerfile` copies the guide's Markdown, `nav.json`
  and `search-index.json` into `./help` in the development and builder stages,
  and the production stage copies `./help` on from the builder. This is a
  release-path change and was agreed with the owner before it landed.
- **Directory resolution mirrors `ReleaseNotesService`.** `HelpService` looks
  for the image copy (`help` beside the working directory, then beside the
  compiled module), then the repository's `website/docs` relative to the
  working directory and to the module, so the same code works in the image,
  in `start:dev` and in Jest. A candidate counts only if it holds `nav.json`.
  The location is not configurable.
- **A missing bundle is `available: false`, never a throw.** A missing
  directory logs one warning and the manifest answers `available: false` with
  no pages; the frontend then falls back to the website link, so the help icon
  never becomes a dead button.
- **The bundle is read once.** The guide never changes while the process runs,
  so `HelpService` reads `nav.json`, the search index and every page `nav.json`
  names on first use and answers every later request from memory.
- **The table of contents comes from the search index.** `search-index.json`
  already holds every h2/h3 section of every page in document order, so a
  page's `toc` is its entries in order (depth from the heading level of that
  anchor, found once at load) and the backend parses no headings itself.
- **The endpoints.** `GET /help` returns the manifest (running version,
  groups and pages from `nav.json` with slug, title, summary and group, and
  `available`). `GET /help/pages/:slug` returns
  `{ slug, title, group, markdown, toc, onlineUrl }` or 404 through `tr(...)`;
  the slug's format is checked before the lookup, and the lookup is the
  authority. `onlineUrl` is built from one base-URL constant
  (`backend/src/help/help.constants.ts`), the backend's counterpart of the
  frontend's `DOCS_BASE_URL`. The Markdown is served as written; turning links
  and pictures into panel navigation is the renderer's job, so the website and
  the app keep one source.
- **The client.** `frontend/src/lib/help.ts` reads the API through `dedupe`; a
  failed request is an error state, never an empty page. `helpTarget(link)`
  maps a `DOCS_LINKS` key to `{ page, section }`, so consumers navigate by key
  and never parse `docsUrl`.
- **Why not a frontend bundle.** The frontend's Docker context is `./frontend`,
  so a frontend bundle would be a second committed, generated copy of the guide
  inside `frontend/`, kept in step by another `docs:check` rule. The assistant
  needs the guide on the backend anyway. One copy, served once, is the smaller
  system.
- **Held by** `help.real-docs.spec.ts`, the backend twin of
  `docs-links.test.ts`: every `nav.json` page is served and every toc anchor
  exists in the generated HTML, so the bundle and the website cannot disagree.

## 5. Plan 2: the help panel

The `?` icon in `PageHeader` (`help?: DocsLink`; `helpUrl` is retired) opens
the matching section in `HelpPanel` instead of a new tab, and Settings > Help
opens it at the landing page. The opening rules, the store and the shared
right edge with the assistant sheet are in `docs/frontend/ui-conventions.md`.
The rules held here are the renderer's and the scroller's.

- **`HelpMarkdown` mirrors the website renderer**
  (`frontend/scripts/website-docs/markdown.mjs`) with app components:
  - h2/h3 ids come from the page's `toc`, in order, so the app and the website
    cannot disagree about an anchor. An `<a id="x"></a>` line, the only HTML
    the guide uses, becomes an anchor target through a remark step like the
    website's (`frontend/src/lib/markdown/remark-help.ts`).
  - A `name.md#anchor` link navigates inside the panel and pushes history. An
    absolute link opens in a new tab with `rel="noopener noreferrer"`.
  - `> [!NOTE]`-style callouts render through the app's callout styling;
    tables reuse the `Table.tsx` constants; code uses the app's inline code
    style.
  - Raw HTML other than the anchor is dropped. The website build already
    refuses it, so nothing is lost.
  - A picture renders per section 10, falling back to its caption and "View
    screenshot on monize.net".
- **Scroll by `scrollTop`, never `scrollIntoView`.** Opening at a section
  moves the panel's own scroller; `scrollIntoView` scrolls every ancestor (the
  website's `rewind()` lesson). Focus moves to the heading.
- **A separate lazy chunk.** The panel and its renderer are mounted through
  `HelpPanelLoader`, a dynamic import, and load only when help is opened; the
  chunk is about 21 KB and the first-load bundle does not grow.
- **Held by** a parity test that, for every page in `website/docs`, the ids
  `HelpMarkdown` renders equal those in the generated HTML.

## 6. Plan 3: help search

`HelpSearchDialog` searches the guide from any screen, opened by a bare `?`
outside an editable element (`isEditableTarget`, so a payee with a question
mark still gets one) and by the panel's search field and the Help menu.
`Ctrl/Cmd+K` moved to the command palette (section 3). Results rank the
current screen's page first and open in the panel; with an empty query the
dialog lists "Help for this screen", that page's table of contents.

### The scorer

`backend/src/help/help-search.ts` is a pure function over the loaded index,
used by every search (shared decision 3). About 500 sections answer in well
under a millisecond, so no search library or index build is needed.

- **Normalisation.** Lower case, Unicode NFKD with combining marks removed,
  split on anything that is not a letter or digit. The stop words are `a`,
  `an`, `the`, `is`, `are`, `do`, `does`, `how`, `to`, `for`, `of`, `in`,
  `on`, `my`, `i` and `what`; a query of nothing but stop words keeps them, so
  it still searches on something. The last token matches as a prefix, so
  results appear while the reader is still typing.
- **Weighting.** A heading match counts more than a page-title match, which
  counts more than a body match (6, 3 and 1 per token). Matching every token
  beats matching some (a full-coverage bonus of 3). A section of the current
  screen's page gets a fixed boost of 2: enough to lead among comparable
  matches, never enough to outrank a heading match elsewhere at the same
  coverage. "All tokens beats some" takes precedence, so a full-coverage body
  match on the current page can outrank a heading match elsewhere that covers
  only some tokens. `help-search.spec.ts` pins exactly that comparison. Ties
  keep the index's order, so the same query always answers the same list.
- **Synonyms**, written once in the same file and grown when a real query
  misses: chequing and checking; recurring, scheduled and bills; stock and
  holding; split and splits; import and upload. "Security" is not with stock:
  the guide uses it for account security far more than for an instrument.
  "Two-factor", "2FA" and "TOTP" are folded into one token before splitting,
  not treated as synonyms, because "two" and "factor" alone match unrelated
  sections.
- **The excerpt** is plain text, about 160 characters around the first
  matched word, never HTML; the client highlights the query tokens itself.

### The endpoint

`GET /help/search?q=&context=&limit=`, public like the rest of the help API,
with a whitelisted DTO (`backend/src/help/dto/help-search-query.dto.ts`):

- `q` is required and at most 200 characters after trimming.
- `limit` is 1 to 20, default 10.
- `context` is optional and must have a slug's form; a slug the manifest does
  not list is ignored (no boost) rather than refused, which is the choice the
  plan asked to be pinned.

The dialog debounces about 150 ms, keeps each response with the query that
produced it so an older response never replaces a newer one, and shows a
failed request as an error, never as "no results". A fixture of real questions
("how do I split a transaction", "change my default currency", "restore a
backup", "add a mortgage", "two-factor") must each find its expected section
in the top three; it doubles as the assistant tool's retrieval bar (section 9).

## 7. Plan 4: help menu, tours, release-note links, version stamp, every-page guard

- **Help menu.** A `?` button in the app header (the same entries in
  `MobileNavDrawer` on phones) offers help for this page (hidden when the page
  has no key), search, the keyboard shortcuts dialog, the page's tour (else
  the intro tour), What's New, and the issue and Discussions links.
- **Tours and the guide point at each other.** `TourDefinition.docs?` ends a
  tour with "Read the full guide"; `frontend/src/lib/help-tours.ts` maps a
  guide destination to a tour, shown as "Show me" in the panel. A test fails a
  mapped tour id not in `ALL_TOURS` or a tour's key not in `DOCS_LINKS`.
- **Guide links in release notes and assistant answers open in the panel**
  through `isGuideUrl` and `onGuideLinkClick` (`docs/frontend/ui-conventions.md`).
- **Version stamp.** The panel footer reads "Guide for Monize {version}" from
  the manifest, plus a pointer to the latest guide on monize.net, since the
  website can describe newer features than the instance has.
- **Every page offers help.** `frontend/src/app/page-help.guard.test.ts` fails
  a `PageHeader` without `help`. Its exemptions are a constant with a reason
  each, shrink-only; a screen the guide does not cover is a documentation gap
  to close, not a permanent exemption. Its first run added six `DOCS_LINKS`
  destinations and left one gap (Follow-up H1).

## 8. Plan 5: help where the question arises

The mechanism is `InfoTooltip`'s `learnMore`, `EmptyState`'s `help` and
`HelpLink` for anything else (`docs/frontend/ui-conventions.md`), with the
"a documentation URL is built in one place" scan in
`frontend/src/test/ui-conventions.test.ts`. The links themselves are editorial
work, added in batches by feature area, each its own PR, under two rules:

- **Where no section answers the question, a batch adds one to the guide in
  the same PR (the guide is the fix, not the link).**
- **A batch also checks the existing tooltip text against the guide** and
  fixes whichever is wrong.

The batches that shipped: transactions and currencies (issue #2053, with a new
"Rate Direction" section); investments, bills and deposits, and budgets (issue
#2054, with "Total Amount or Price: Which One Wins", "Cash vs. Investment
Performance" and "Excluded Accounts"); rules, import wizard errors (each Money
and KMyMoney error code chooses its section through one map,
`frontend/src/lib/import-mny-error-docs.ts` and
`frontend/src/lib/import-kmy-error-docs.ts`), backups and security, and empty
first-run screens (issue #2055); and the lists added since, plus a "Government
Bonds" section (issue #2850). An unfiltered empty list takes `help`; a
filtered or failed variant does not.

This is ongoing editorial work, not a finished set. No guard requires `help`
on every empty list or `learnMore` on every tooltip; `docs-links.test.ts`
covers every key a batch adds, and nothing new is needed per batch.

## 9. Plan 6: the assistant answers from the guide

`search_help` is a shared AI tool over `HelpService.getLlmHelp`: the plan 3
scorer with no context boost, each hit's section text capped at about 1,500
characters, its title, heading and monize.net `url`, the guide version and
`language: "en"`. The assistant adapter is in `FINANCIAL_TOOLS` and the MCP
adapter is `backend/src/mcp/tools/help.tool.ts` with an output schema and
read-only annotations. It reads only the public guide (no database, no
`withScopedDb`), which is why it is in `DELEGATE_ALLOWED_AI_TOOLS`. The
`tools/list` budget held without raising the cap: room came from trimming nine
other descriptions. The model cites sections as links to their `url`, and the
assistant's renderer opens those in the help panel. The full entry is
`docs/backend/ai-and-payees.md`; the plan 3 real-question fixture, run
through `getLlmHelp`, is its retrieval bar.

## 10. Plan 7: screenshots in the panel

### Owner decision (issue #2057)

Both themes ship; the panel shows the one matching the app's theme, and a
picture with no `.light` twin shows in both, as on the website. The pictures
are compressed WebP in the backend image, converted at build time from
`website/docs/images`; no second, generated copy is committed.

### Conversion

A `help-images` stage in `backend/Dockerfile` runs
`backend/scripts/convert-help-images.sh`, which converts every PNG in parallel
and fails the build when any conversion fails or the count of WebP files
differs from the count of PNGs.

- **Its own stage, on `$BUILDPLATFORM`.** A picture is the same bytes on every
  architecture, so the stage runs natively once for both platforms instead of a
  second time under QEMU, where `cwebp` is several times slower.
- **The tool is `cwebp` from Alpine's `libwebp-tools`**, in the node:24-alpine
  base the file already pins, so no new base image and no npm dependency.
- **The settings are `-near_lossless 40 -z 6 -metadata none`**, measured over
  the whole folder (4 cores, cwebp 1.6.0):

  | Settings | Size | Time |
  |---|---|---|
  | PNG as committed | 31.4 MB | |
  | `-q 80 -m 6` (lossy) | 16.6 MB | 20 s |
  | `-q 75 -m 6` (lossy) | 14.6 MB | 18 s |
  | `-lossless -z 6` | 16.4 MB | 21 s |
  | `-near_lossless 40 -z 6` | 13.4 MB | 32 s |
  | `-lossless -z 9` | 14.8 MB | 361 s |

  Near-lossless keeps full chroma, so small coloured text does not smear the
  way 4:2:0 lossy does, and it is the smallest of the fast settings.
- The development stage copies the WebP into `./help/images`, so the e2e
  stack serves the format production does. The production stage copies them
  after its `chown -R` step with `COPY --chown`, so the pictures are one layer,
  not two. The root `.dockerignore` re-includes `website/docs/images/*.png` and
  nothing else under `images/`.

### Serving

- `backend/src/help/help-images.ts` lists `<directory>/images` once, keeps
  every file named `^[a-z0-9-]+(\.light)?\.(webp|png)$`, prefers a WebP over a
  PNG of the same name (a PNG alone is the dev stack's mount, which has no
  WebP), reads each picture's width and height from its header (PNG `IHDR`;
  WebP `VP8 `, `VP8L` or `VP8X`) and leaves out a file whose header does not
  parse. No `images` directory is an empty bundle, not an error.
- Each page gains `images`: `{ dark, light }` per picture its Markdown names,
  `light` null without a twin, and a picture the bundle lacks left out. Each
  variant's `revision` (the running version and the file's own size and
  modification time) is the cache key, so it changes with every release and
  whenever the file does; a request is answered with the file's revision as
  read then, so a file changed after the listing is revalidated, not pinned.
- `GET /help/images/:name` looks the name up (`HELP_IMAGE_NAME_RE`), never
  joins it into a path, and answers 404 through `tr(...)` otherwise. It sends
  `Cache-Control: public, max-age=31536000, immutable` when the request's `v`
  is the current revision, else `public, max-age=0, must-revalidate`.
- **Its own throttle, 300 a minute.** The global `ThrottlerGuard` allows 100
  a minute per route and client, and the dashboard page alone references 28
  pictures; a page of pictures is one request each, and immutable caching
  makes a second visit free.
- `HelpMarkdown` renders an `<img>` of the theme's variant with the bundle's
  width and height, lazy and async, then the caption (hidden from a screen
  reader, which has just read the alt text) and the online link. A name not in
  `images`, or a request that fails, keeps the caption and link rather than a
  broken image.

## 11. Follow-ups

Every plan is built. These items are still open:

- **H1: the share page has no help link.** `frontend/src/app/share/page.tsx`
  (Web Share Target intake) is exempt in
  `frontend/src/app/page-help.guard.test.ts` as having no guide page yet, but
  `website/docs/getting-started.md` already has "Sharing Files into Monize"
  (added in 3ffb1a9fa). Closing it needs a `DOCS_LINKS` key for that section,
  `help=` on the share page's `PageHeader`, and the exemption removed.
- **H2: no `docs/backend/` entry describes the help module** (slug lookup,
  the public endpoint), which plan 1's tasks proposed "if a rule emerges".
- **H3: plan 6's manual check on two providers was never run.** The plan asked
  for the model's use of `search_help` to be checked by hand on two providers
  with the transcripts in the PR; the PR #2067 body says it was not done.
- **H4: `docs/backend/ai-and-payees.md` is out of date on citations.** It still
  says guide citations are "ordinary links to monize.net until the assistant's
  renderer opens guide links in the help panel"; that renderer
  (`AssistantMarkdown.tsx`, `onGuideLinkClick`) has shipped.
- **H5: `e2e/tests/help-search.spec.ts`'s header comment** still says
  `Ctrl/Cmd+K` opens help search; it opens the command palette (section 3).

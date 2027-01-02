# monize-site

The marketing / "what is Monize" site and the user documentation at `/docs`. No framework, no
build step on Cloudflare, no dependencies. The marketing page is three files: `index.html`,
`assets/css/styles.css`, `assets/js/app.js`. The documentation is described in
[Documentation](#documentation-docs) below.

* Live app demo: https://demo.monize.net
* Source: https://github.com/kenlasko/monize

## Run it locally

Open `index.html` in a browser, or serve the folder so relative paths and `_headers` behave:

```bash
npx serve .          # or: python -m http.server 8080
```

## Deploy to Cloudflare Pages (free plan)

The site is a Pages project. There is no `wrangler.jsonc` and no Workers build:
a Workers config in this folder makes Cloudflare's Workers Builds pick the site
up and deploy it a second way, alongside Pages. Deploy it through one of the
three options below and leave the folder without one.

### Option A - drag and drop (fastest, ~60 seconds)

1. Cloudflare dashboard -> **Workers & Pages** -> **Create** -> **Pages** -> **Upload assets**.
2. Name the project `monize-site`.
3. Drag this whole folder onto the upload area (not a zip of the folder - the folder itself).
4. **Deploy site**. You get `https://monize-site.pages.dev`.
5. **Custom domains** -> add `monize.net` / `www.monize.net`. If the DNS is already on Cloudflare it wires itself up.

### Option B - Wrangler CLI

```bash
npm i -g wrangler
wrangler login
wrangler pages deploy . --project-name=monize-site
```

### Option C - Git (auto-deploy on push)

Push this folder to a repo, then Pages -> **Connect to Git** -> pick it, and use:

| Setting | Value |
| --- | --- |
| Framework preset | None |
| Build command | *(leave empty)* |
| Build output directory | `/` |

There is nothing to compile, so builds finish instantly and stay inside the free tier.

## Files

```
index.html                     the whole page
404.html                       friendly not-found page
_headers                       security headers + revalidate-always caching
_redirects                     /demo /github /wiki /issues short links
robots.txt, sitemap.xml        change the domain if it is not monize.net
assets/css/styles.css          all styling, light + dark themes
assets/js/app.js               the home page's behaviour; the content is in index.html
assets/css/docs.css            documentation layout, on top of styles.css
assets/js/docs.js              documentation search, page list, on-this-page, copy, zoom
assets/js/theme-boot.js        documentation theme before first paint (blocking, in <head>)
docs/*.md                      documentation source, one file per page
docs/nav.json                  documentation page order and groups
docs/images/                   documentation screenshots, also the home page's
docs/*.html, search-index.json, sitemap.xml   GENERATED from docs/*.md -- never edit by hand
assets/img/                    favicon, header mark, Apple touch icon
```

## Screenshots

The home page shows the user guide's own screenshots, so retaking the guide's pictures
(`npm run docs:screenshots` in `e2e/`) updates the home page too, with no copy to keep in step.
Each one is written like this:

```html
<a class="zoom" href="docs/images/NAME.png" data-zoom="GROUP" data-cap="Caption in the viewer">
  <picture><source media="(prefers-color-scheme: light)" srcset="docs/images/NAME.light.png">
  <img src="docs/images/NAME.png" width="1600" height="1000" alt="What it shows" loading="lazy" decoding="async"></picture></a>
```

- `width` and `height` are the picture's real size. Without them a menu link lands short of its
  section while the pictures above it load.
- The dark picture is the `<img>` and the light one the `<source>`. `app.js` switches the source when
  a reader changes the theme. A UI style picture has only one version and needs no `<picture>`.
- `data-zoom` groups the pictures the viewer steps through. Without JavaScript the link opens the file.
- The figures in the pictures have to agree with each other and with the sample answers in the AI
  section. Some captures add to the demo data, so take the home page's pictures in one run and then
  all of them again with `--no-deps`. The second set shows the same finished data in both themes.
- The four looks (`.slice`) are cuts of whole pictures, placed by the offsets beside them in
  `styles.css`. After retaking one, check that its cut still starts at a column.
- A caption or an `alt` says only what its picture shows, whole, as the viewer opens it. No test can check that, so look at the
  picture after retaking it.

The UI style pictures (`ui-style-folio`, `ui-style-pebble`, `ui-style-money` and their `-register` pairs) are taken
by the README capture (`npm run readme:screenshots`, `e2e/readme/03-desktop-features.spec.ts`) and
shown in the guide's Theme and Colour Theme section, which keeps them past the docs build's
unused-image check.

## Editing

All the copy is in `index.html`. The page is complete without JavaScript, and `assets/js/app.js`
only adds behaviour to what is there: the theme switch, the phone menu, the tour, the picture viewer,
the sample answers, the copy buttons, and the star count and download links from GitHub.

- **A tour screen** is an `<article class="screen" data-name="...">` holding one or more
  `<figure class="shot" data-name="...">`. The list of screens and the buttons under each heading are
  built from those names.
- **A sample answer** is a `.msg.me` paragraph followed by its `.msg.ai` paragraph in `#msgs`.
- **A hint inside a command block**, such as "paste the first key", is marked `data-hint`, and the
  Copy button leaves it out. Commands carry no trailing comment: the Mac terminal passes it on as text.
- **A download link** points at the guide's download page and is upgraded to the installer when GitHub
  answers. A beta is labelled as one.

**A number on the page is a claim about the source.** `frontend/src/test/website-home-facts.test.ts`
compares the counts (reports, account types, UI styles, languages) with the code, the install steps
with what the server needs to start, each report's name with the app's, and each picture with its file.

**The section on how Monize is made (`#made`) says plainly that AI wrote it and that it has no warranty.**
What it says about care has to be true: the same test checks that the README makes the same statement
about AI, and that a release waits for the tests, the package audit and the security scans.

### Rules for the script

Nothing in `app.js` assigns a string to `innerHTML`. A node is built with `el(tag, className, text)`,
and a picture in the viewer is a clone of the one on the page, so no URL is read out of the DOM and
assembled into a new one (CodeQL: "DOM text reinterpreted as HTML"). Randomness is `rnd()`, which is
`crypto.getRandomValues`, not `Math.random`.

Tag names live in the `TAGS` map, which constructs each one from a literal
`document.createElement('div')`. Adding an element the page has not used before
means adding a line there first: `el()` throws on an unknown tag rather than
quietly producing an `HTMLUnknownElement`. A parameterised
`document.createElement(t)` reads as a dynamic HTML sink to any scanner, which
cannot see that every call site passes a hardcoded tag.

This is enforced, not just documented: `frontend/src/test/website-dom-safety.test.ts`
scans every file in `assets/js/` and fails on an `innerHTML`/`outerHTML`
assignment, `insertAdjacentHTML`, `document.write`, `Math.random`, a `.src`
assignment containing a `+`, or a `document.createElement` whose tag is not a
literal. The site has no build step and no framework escaping behind it, so the
DOM-builder shape is the whole defence, and Bearer fails the pipeline on the
alternative.

### Rules for the stylesheet

**The first part of `styles.css` is shared with every guide page**: the tokens, the base elements,
the header, the buttons, code blocks and `<details>`. Look at a guide page, on a phone too, after
changing any of it. A rule that is only for the home page starts with `.home` or uses a class the
guide does not have.

A text colour has to reach 4.5:1 on `--bg`, `--card` and `--card2` in both themes, which is why most
colours have a second value in the light block. The brand teal (`#4fa091`, from the app logo) is
`--teal`; it is for rules and marks, and buttons are `--btn`.

Two sections stand out and the rest stay quiet so that they do. The first screen and the closing line
sit on `--field`, and the section on what Monize covers is alone on solid brand teal (`.ground`). Their
headings are the only ones at the size of the page's headline. The teal section is for the breadth of the
program: the main areas of a person's finances go on it (`.cover`), and what supports them goes in the
`.index` below it.

The site keeps its own look and does not imitate the app: ruled lines, plain surfaces, and no motion
that starts by itself.

## Layout on a phone

A long list of pictures does not collapse to one column below the phone breakpoint: it becomes a
horizontal strip. `.strip` in the `max-width:640px` block is the shape: `display:grid`, cleared
`grid-template-columns`, `grid-auto-flow:column` with a `grid-auto-columns` under 100% so the next
item peeks, `overflow-x:auto`, and `scroll-snap-type:x`.

The rule names its consumer, `.grid.strip`, rather than being a bare `.strip`, because the collapse
rules in the same block set `grid-template-columns` and a single class would win on source order
alone. **A strip that is not a `.grid` has to be added to that selector as well as to the markup**;
the class on its own is styled by nothing.

Two pictures are cropped to the part that matters, because the whole screen would be unreadable on a
phone: the dashboard at the top of the page (`.hero-art .desk`, on a phone only) and the balance check
under "A Money file, start to finish" (`.crop`). The numbers in those rules are positions in the
1600x1000 picture; check them after retaking `dashboard-overview` or `import-mny-verification`. In the viewer a wide picture keeps a
readable height on a phone and pans sideways.

`frontend/src/test/website-mobile-layout.test.ts` scans for the rest:

- **Markup, rule and selector have to agree.** The scan fails if a listed strip is missing the class,
  if the rule is missing any of the declarations that make it a strip, or if no selector on that rule
  reaches the element.
- **Every sideways scroller sets `overscroll-behavior-x:contain`.** A swipe that reaches the end of a
  strip otherwise chains outward until the browser takes it as a back-navigation gesture, off the site.
- **Scroll a container by its own `scrollLeft`**, never with `scrollIntoView`, which scrolls every
  scrollable ancestor up to the document.
- **The reports stay a selection.** The home page shows a few and links to the guide for the rest.

## Documentation (`/docs`)

The user guide lives in `docs/` as Markdown, one file per page, and is served at
`https://monize.net/docs/<page>` (`docs/accounts.md` is `/docs/accounts`, `docs/index.md` is
`/docs/`). It replaced the GitHub wiki so that a change to a feature and the change to its
documentation land in the same pull request.

Cloudflare Pages has no build step here, so the pages are generated locally and committed:

```bash
cd frontend
npm run docs:build     # regenerate docs/*.html, docs/search-index.json, docs/sitemap.xml
npm run docs:check     # what CI runs (via frontend/src/test/website-docs.test.ts)
```

The generator is `frontend/scripts/build-website-docs.mjs`. It renders with the frontend's own
`react-markdown` + `remark-gfm`, so it needs `npm ci` in `frontend/` and nothing else.

### The guide also ships in the backend image

The backend image copies `website/docs/*.md`, `nav.json` and `search-index.json` (no generated
HTML) into `./help`, and the public `GET /api/v1/help` endpoints serve them to the app's in-app
help, so help matches the running version and works offline. The screenshots ship too: the image
build converts every `docs/images/*.png` to WebP (`backend/scripts/convert-help-images.sh`, in
the Dockerfile's `help-images` stage) and the help panel shows the one matching the app's theme,
exactly as the website does. A new, retaken or renamed picture therefore reaches the app with no
extra step; nothing generated from it is committed. A new top-level file the app needs (not a page
or a picture: those are already covered by `*.md` and `images/*.png`) has to be added to the
`COPY website/docs/...` lines in `backend/Dockerfile` and to the `website/docs` exceptions in the
root `.dockerignore`. `backend/src/help/help.real-docs.spec.ts` fails when the bundle and the
generated pages disagree, pictures included.

### Changing the documentation

- **Edit the `.md` file, then run `npm run docs:build`** and commit both. A generated page that
  does not match its Markdown fails `website-docs.test.ts`.
- **A merge conflict in a generated file** (`search-index.json`, `sitemap.xml`, a `docs/*.html`)
  is resolved by keeping either side and running `npm run docs:build` again; never merge the
  hunks by hand. The search index is written one entry per line so that pull requests editing
  different pages merge without one.
- **A new page** is a new `docs/<slug>.md` (lower-case, hyphenated) starting with one `# Title`,
  plus an entry in `docs/nav.json` with a one-sentence `summary` (used on the landing page and as
  the page's description). A page missing from `nav.json`, or listed there without a file, fails
  the build.
- **Links between pages** are written `[text](accounts.md#financial-institutions)` so they also
  work when the Markdown is read on GitHub; the build turns them into `/docs/accounts#...`. A link
  to a page or heading that does not exist fails the build.
- **Heading anchors** use GitHub's slug rules, and the app's help links land on them: every one
  is an entry in `frontend/src/lib/docs-links.ts`, and `docs-links.test.ts` fails when a page or
  heading it names no longer exists. Renaming a heading means updating that entry. Where a
  heading's slug is taken, put `<a id="name"></a>` on the line above it; that is the only HTML the
  pages render.
- **The table of contents is generated** from the `##` and `###` headings; do not write one by hand.
- **Callouts** are GitHub's syntax: a blockquote starting `> [!NOTE]`, `[!TIP]`, `[!IMPORTANT]`,
  `[!WARNING]` or `[!CAUTION]`.
- **Screenshots** go in `docs/images/` as `.png` and are referenced as `images/<name>.png`. A
  picture alone in its paragraph becomes a figure with its alt text as the caption. A screenshot
  that is referenced but not there renders as "Screenshot pending" and the build lists it.

### Screenshots

Every documentation screenshot is taken by Playwright, never by hand, so a changed screen is one
command away from a current picture, and every picture exists twice: `images/<name>.png` in dark
mode and `images/<name>.light.png` in light mode. The Markdown names only `images/<name>.png`;
the build emits both and the stylesheet shows the one matching the reader's theme. A picture
without a `.light.png` (an old one nobody has retaken) shows in both themes.

Each picture is a test in `e2e/docs-screenshots/<page>.spec.ts` whose title is the file name. It
opens the screen with `openDocsSession(browser)` (or `openDocsSession(browser, 'phone')`, or
`openAdminSession(browser)` for the admin screens), waits for it to settle, and calls
`docShot(page, name)`, or `docShot(page, name, element)` to crop to one card, widget or dialog.
`playwright.docs.config.ts` runs every test once in a `dark` and once in a `light` project, after
`e2e/readme/01-seed.spec.ts` has added the showcase data to the built-in demo data. State the
demo data lacks is seeded through the API inside the test, the way `e2e/readme/` does it.

The desktop app's own windows are local pages with no server behind them.
`desktop-backups.spec.ts` needs `cd desktop && npm ci && npm run build` first, and no stack:
`npm run docs:screenshots -- --no-deps docs-screenshots/desktop-backups.spec.ts`.

**When to add or retake one:** a page section that walks through a screen, a dialog or a widget
shows it, and a feature's page shows its main screen and its main dialog; a change that alters how
a pictured screen looks retakes its pictures in the same PR. A setting that is one switch, or text
the page already says, needs no picture. Whole-screen pictures are the 1600x1000 desktop viewport.

**Running them** needs a Monize instance holding the demo data, with rate limits raised, demo
mode off (it renames the sign-in button and adds a banner) and no plain-HTTP warning. The e2e
stack does all of that, built from the working tree so the pictures show the branch:

```bash
# repository root
printf 'services:\n  backend:\n    environment:\n      DEMO_MODE: "false"\n  frontend:\n    environment:\n      DISABLE_HTTPS_HEADERS: "true"\n' > /tmp/monize-docs.yml
docker compose -p monize-docs -f docker-compose.e2e.yml -f /tmp/monize-docs.yml up -d --build --wait
cd e2e && npm ci
export BASE_URL=http://localhost:3001
npm run docs:admin            # first: the first account registered becomes the instance admin
# the e2e stack skips the demo seed the production entrypoint runs; run it once
docker compose -p monize-docs -f ../docker-compose.e2e.yml exec -e DEMO_MODE=true backend node dist/database/seed.js
npm run docs:screenshots                                          # showcase seed, then every picture, both themes
npm run docs:screenshots -- docs-screenshots/warranties.spec.ts   # one page's pictures
npm run docs:screenshots -- -g warranties-list                    # one picture, both themes
docker compose -p monize-docs -f ../docker-compose.e2e.yml down -v
```

Three pictures need a setting the e2e stack leaves out. Under the override's `backend`
`environment`, set placeholder values for `EMAIL_RECEIPTS_GOOGLE_CLIENT_ID`,
`EMAIL_RECEIPTS_GOOGLE_CLIENT_SECRET`, `EMAIL_RECEIPTS_MICROSOFT_CLIENT_ID`,
`EMAIL_RECEIPTS_MICROSOFT_CLIENT_SECRET` (the Mailbox tab's Connect buttons) and
`GOOGLE_PLACES_API_KEY` (the payee lookup button). Any non-empty text does: no sign-in or
lookup is ever sent with them, and the pictures that would need an answer draw it from a fixture.

After capturing, recompress the pictures without changing a pixel, which saves about a quarter
of their size: `oxipng -o 3 --strip safe website/docs/images/*.png` (any lossless optimizer will
do). A picture no page references fails `npm run docs:check`: retire it with the reference that
used it.

`DOCS_RUN=<name>` gives a run its own output folder and session, so runs for different pages can
go side by side. Set `PLAYWRIGHT_CHROMIUM_EXECUTABLE` where `npx playwright install chromium` is
not an option. `e2e/readme/README.md` explains the session, the seed and the settling waits the
captures share. A picture of a state the stack cannot reach yet renders as "Screenshot pending"
and `npm run docs:build` lists it.

### Cloudflare Pages free plan

`website-docs.test.ts` also holds the whole folder to the free plan's per-deployment limits:
20,000 files, 25 MiB per file, 100 `_headers` rules, 2,000 static and 100 dynamic `_redirects`.
The documentation adds about 160 files.

## Licence

Same spirit as the app: AGPL-3.0. Screenshots and the Monize name belong to the Monize project.

# Monize desktop on macOS

What differs from the Windows application this package is mostly about
([README.md](README.md)). The plan is `docs/future-plans/macos-app.md`.

## Building it

On an Apple Silicon Mac with Node 24, the Xcode command line tools and `cwebp`
(`brew install webp`), from the repository root:

```bash
cd backend && npm ci && npm run build && cd ..
cd frontend && npm ci && npm run build && cd ..
cd desktop && npm ci
npm run lint && npm test
npm run dist:mac                       # release/Monize-<version>-arm64.dmg
node scripts/smoke-install-mac.mjs     # installs it, runs it, removes it again
```

The smoke test refuses to start when `/Applications/Monize.app` exists, uses a
data folder of its own, and never touches the real one.

Each release and each beta carries the image, `Monize-<version>-arm64.dmg`,
unless all four tries at the macOS build failed or got no runner. "Re-run failed
jobs" on the run then tries again. A beta is out by then, and is replaced with
one that has the image. A release is held as a draft and published when the
image is there ([README.md](README.md), "CI").
What people read is the guide, `website/docs/macos.md`. To build one from a branch:

```bash
gh workflow run "CI Pipeline" --ref <branch> -f branch_desktop=macos
```

The image is the run's `monize-macos-disk-image` artifact, kept for 7 days. It
downloads as a `.zip` holding the `.dmg`, and only to someone signed in to
GitHub. When GitHub has no macOS runner free, the job is cancelled after 15
minutes without having started, and the next of four tries begins. When all
four miss, re-run the failed jobs.
`-f branch_desktop=both` builds the Windows installer as well.

## How it is put together

- **PostgreSQL is cut down when it is staged**
  (`scripts/lib/slim-mac-postgres.mjs`). The package holds Apple Silicon and
  Intel code and up to three copies of each library. What ships is one
  processor and one copy, and without the modules that load a library no Mac
  has (PL/Perl, PL/Python, PL/Tcl and their kin; Monize uses none). A program
  or library in that state fails the staging instead.
- **It is started with `LC_ALL=C`** (`src/supervisor/postgres-os.ts`). An
  application opened from Finder has no locale variables, and the server then
  refuses to start.
- **It is started with `wal_sync_method=fsync_writethrough`**
  (`serverSettings` in `src/supervisor/postgres-args.ts`; Windows has its own
  value there). The default flush on macOS leaves writes in the drive's own
  cache, and losing some of them can leave a database that does not start
  ("could not locate a valid checkpoint record"; README.md, "A database that
  does not open"). A drive that cannot do it is started without, and
  `main.log` says so.
- **The backend and frontend run from the helper program** inside the bundle
  (`childExecPath` in `src/electron-main.ts`), or each would have a Dock icon.
- **Opened from the disk image, Monize offers to move itself** to Applications.
- **Words** for Windows and the Mac come from one table,
  `src/shell/system-words.ts`; `src/shell/strings.spec.ts` fails when a Mac text
  mentions Windows.
- **The icons** come from `scripts/make-icon.mjs`, like the Windows one.

## Without a Developer ID

Builds are signed ad hoc: the signature says that the files are intact and not
who made them. For a person that means three things, and testers should be told:

- The first start is refused. System Settings, Privacy & Security, Open Anyway
  allows it. The same again after each update.
- Monize does not update itself. It says when there is a new version and opens
  the download.
- After an update macOS may ask to let Monize use "Monize Safe Storage" in the
  keychain. That item locks the passwords in `config.json`; answer Always
  Allow.

### Turning signing on

Needs an Apple Developer Program membership.

1. In `electron-builder.yml`, under `mac`: remove `identity` and
   `hardenedRuntime`, and add a `zip` target beside `dmg`, which macOS's updater
   installs from.
2. Set `MAC_BUILDS_ARE_SIGNED` to `true` in `src/shell/mac-app.ts`.
   `src/packaging.spec.ts` fails while the two disagree.
3. Give the CI job the certificate (`CSC_LINK`, `CSC_KEY_PASSWORD`) and an App
   Store Connect key for notarisation (`APPLE_API_KEY`, `APPLE_API_KEY_ID`,
   `APPLE_API_ISSUER`) as secrets. electron-builder reads those names.
4. Check that the backend and PostgreSQL still start: the hardened runtime
   refuses to load a library signed by another team, so everything in the
   bundle has to carry the new signature.
5. Ship the `zip` with the release and the beta as well: the artifact in
   `desktop-macos` and the file lists in `release` and `windows-beta`
   (`.github/workflows/ci.yml`).
6. Take the refused first start, the updates by hand and the missing
   notifications out of `website/docs/macos.md`, `README.md` and
   `website/index.html`.

## Checklist for testers

About twenty minutes, on a Mac with an M1 or later and macOS 13 or later. Note
the macOS version, and for anything that goes wrong, a screenshot and the files
in `~/Library/Application Support/Monize/logs`. They hold no passwords, but
look through them before posting them publicly.

**Install**

1. Open the downloaded `.dmg` and drag Monize onto Applications.
2. Open Monize. macOS refuses. In System Settings, Privacy & Security, choose
   Open Anyway, and open it again. Did any message say "damaged"?
3. How long until the sign-in page appeared? Is there one Monize icon in the
   Dock, and one in the menu bar that is readable in light and dark mode?
4. Did macOS ask about the keychain? Choose Always Allow.

**Use**

5. Create an account, add a bank account and a few transactions. Restart the
   Mac, open Monize: everything is there and no new question appears.
6. Close the window. The menu bar icon stays; its menu opens Monize again, and
   so does the Dock icon.
7. Copy, paste, undo and Command-W work. Command-Q quits, and the menu bar icon
   goes away within a minute.
8. Turn on "Start Monize when I sign in", sign out and in: Monize is in the menu
   bar without a window.
9. Add a bill due tomorrow that is not posted automatically, and close the
   window. Does a "Payment reminder" notification appear within two minutes?
10. Menu bar icon, "Allow other devices on my network": macOS asks for
    permission; then open Monize from a phone with the steps shown.
11. "Move data folder" to another folder, then open Monize and check the data.

**Update**, when there is a second build

12. Quit Monize, drag the new version onto Applications and replace the old one.
    Repeat steps 2 and 4. Is all the data there?

**Remove**

13. Quit Monize and drag it to the Trash. Reinstalled, it finds the data again.
    To remove the data too, delete `~/Library/Application Support/Monize`.

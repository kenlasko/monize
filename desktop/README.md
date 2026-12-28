# Monize desktop

The Windows shell for Monize: an Electron app that starts the backend, the
frontend and a bundled PostgreSQL 18 on one machine and opens the result in a
window. The plan is `docs/future-plans/windows-installer.md`; the task list is
`docs/future-plans/windows-installer-tasks.md`. The same package builds the
macOS application; what differs there is in [MACOS.md](MACOS.md).

This package is a workspace of its own, like `backend/` and `frontend/`. Its
version is kept equal to theirs; `src/version.spec.ts` fails when it drifts,
and the release job in `.github/workflows/ci.yml` bumps all three together.

## Build and test

Run from this directory:

```bash
npm ci
npm run lint
npm run typecheck
npm test
```

## Staging

`npm run stage` assembles `staging/` (git-ignored) for packaging from build
output that already exists: `npm run build` in `backend/` and `frontend/`
first. It builds nothing and exits non-zero naming whatever is missing. The
layout mirrors the production stage of `backend/Dockerfile` and
`frontend/Dockerfile` and is declared in `staging-manifest.json`;
`src/staging-manifest.spec.ts` fails when a Dockerfile gains a `COPY` the
manifest does not account for.

```bash
npm run stage                          # everything; needs sh + cwebp, (PNG fallback without cwebp)
npm run stage -- --require-webp        # CI: fail when cwebp is missing instead of copying PNGs
npm run stage -- --skip-postgres       # without the @embedded-postgres platform package
npm run stage -- --postgres-only       # add only PostgreSQL to what is already staged
npm run stage -- --platform win32      # stage for Windows on another system (with --skip-postgres); darwin likewise
npm run stage -- --skip-backend-deps   # reuse the staged backend/node_modules.asar
npm run stage -- --vc-redist <dir>     # Windows: where the x64 Visual C++ runtime DLLs are
```

Also `--repo-root <dir>` and `--out <dir>`. The backend's production
dependencies come from a fresh `npm ci --omit=dev` in a temp directory. Without
`cwebp` the help screenshots are copied as PNG (the backend serves them, at
about 2.4 times the size) with a warning.

The backend's `node_modules` is installed outside `staging/`, then pruned of files Node never
executes (`scripts/lib/prune.mjs`, one predicate, `isPrunable`): declaration
files (`*.d.ts`, `*.d.mts`, `*.d.cts`), source maps (`*.map`), TypeScript
sources shipped beside the compiled JavaScript (`*.ts`, `*.mts`, `*.cts`) and
Markdown (`*.md`, `*.markdown`), plus the directories that empty. It exists
because the installer is slow by the number of files it writes, and Windows
Defender scans each one: about 56,800 files made the install take many
minutes, and these four kinds are most of the backend's 40,000. Never pruned: any file whose name
starts with `LICENSE`, `LICENCE`, `NOTICE`, `COPYING` or `AUTHORS` in any case
or extension (a redistributed app ships third-party licences, so
`LICENSE.md` stays), `package.json`, and every other extension. Directories
are never removed by name (`test`, `docs`): some packages use those for
runtime code. Symlinks are left alone.

The prune fails closed (`scripts/lib/prune-check.mjs`). Afterwards the run
reads every `package.json` under the staged `node_modules` and checks each
runtime entry point it declares: `main`, `module`, `bin` and every target in
`exports` (nested conditions, `*` subpath patterns checked by their static
directory). Only the conditions Node itself takes are followed (`node`,
`import`, `require`, `default`, `node-addons`, `module-sync`): `types`,
`typings`, `browser` and a package's own source conditions such as zod's
`@zod/source` are never loaded by `node`, so their `.ts` targets are not
entry points. A target that resolves to a pruned file, or to a missing file
with a pruned extension, fails the run naming the package and the target, and
so does a package left with no file but `package.json` and licences. A package
that shipped only declarations, maps and Markdown (`@types/luxon`,
`@tokenizer/token`) is exempt: Node could never load anything from it. The summary reports the file count of
`backend/node_modules` before and after the prune and the total staged file
count. The staged frontend (`.next/standalone`) has only about 93 such files
and is left alone.

After the check the backend's dependencies are packed into one archive,
`backend/node_modules.asar`, whose root holds a `node_modules` directory
(`scripts/lib/pack-deps.mjs`, with `@electron/asar`). The installer then
writes and Defender scans one file of about 125 MB instead of about 20,000
small ones. Native libraries (`*.node` and `*.dll`; today only
`@napi-rs/canvas`) are left beside it in `backend/node_modules.asar.unpacked/`, because Windows loads a
DLL only from a real file; Electron redirects the load there. The backend
runs on Monize.exe with `ELECTRON_RUN_AS_NODE`, whose `fs` reads inside an
archive, and the preload `shell/backend-deps.cjs` (from
`resources/backend-deps.cjs`, loaded into the backend's three processes only)
makes a bare `require` or `import` that the ordinary lookup cannot find
resolve from the archive's root. Plain Node cannot read the archive, which
is why `dev:boot` re-launches itself on Electron's binary.

The layers' own files are packed the same way, as the last step of staging,
after every check that reads them (manifest `archives`): `backend/dist` into
`backend/dist.asar`, and the whole frontend, `node_modules` and static assets
included, into `frontend/app.asar`. The installer carried about 13,800 files
before that and carries about 2,600 with it, most of them PostgreSQL's. Each
process still starts with the container's own command in the container's
working directory: the preload `shell/packed-app.cjs` (from
`resources/packed-app.cjs`, loaded into every backend and frontend process)
looks for a script the command line names in the layer's archive when it is not
on disk. Electron serves reads from inside an archive directly, with no copy
to a temp folder, so a page or a static asset costs what it did from loose
files. What a layer cannot do is write beside its own code; neither does. The
price is the update download: one changed file shifts what follows it in its
archive, so an update downloads practically the whole frontend. Measured on two
revisions a day apart, that is about 32 MB, against 18 MB for the changed files
alone; a full installer carries 32 MB of frontend instead of 52 MB.

Four staged files are the desktop's own and mirror no Dockerfile line (manifest
`kind: "desktop"`). `shell/parent-watch.cjs`, from `resources/parent-watch.cjs`:
The supervisor loads it into every backend and frontend process with
`--require` so that they exit when the shell dies, even when it is killed;
a boot without it fails at its first child rather than running unguarded.
`shell/backend-deps.cjs` and `shell/packed-app.cjs`, above. And `shell/icon.ico`, from `build/icon.ico`:
the window, splash and tray icon on Windows (`src/shell/icon.ts`).

On Windows the run also puts the Visual C++ runtime beside the PostgreSQL
executables (manifest `kind: "vc-runtime"`): `vcruntime140.dll`,
`vcruntime140_1.dll` and `msvcp140.dll`. The binaries in
`@embedded-postgres/windows-x64` import them, the package does not ship them,
and a clean Windows does not have them. They are copied from the Visual
Studio redistributable directory (`VC\Redist\MSVC\<version>\x64\Microsoft.VC*.CRT`),
found through `VCToolsRedistDir` or `vswhere`; `System32` is the fallback and
is reported with a warning. The run then reads the import table of every
`.exe` and `.dll` under `staging/postgres` and fails when one imports a Visual
C++ runtime DLL that is not there, so a PostgreSQL package that starts to
need another one cannot be shipped without it. On other platforms the step
is skipped.

Staging can run in two halves on two machines, which is how CI does it. Only
the PostgreSQL package and the Visual C++ runtime have to come from the
Windows machine; everything else is the same bytes wherever it is made, and
Linux makes it several times faster. On Linux, `--platform win32
--skip-postgres` installs the backend's Windows dependencies (`npm ci
--os=win32 --cpu=x64`; nothing is compiled or run) and stages the rest. On
Windows, `npm run dist:staged` is `dist` with `--postgres-only` in place of a
full staging: it adds the PostgreSQL files to the `staging/` it was given and
fails when any manifest destination is missing.

A run for Windows, on any machine, ends by reading every native library under
`staging/` (`scripts/lib/native-check.mjs`) and fails naming the ones x64
Windows could not load. The frontend's `sharp` is why: `next build` traces in
the binary of the machine it ran on, so the manifest leaves the Linux one out.
CI's installer therefore carries no `sharp` binary, like the container images,
where the glibc one never loaded on Alpine. Only Next's image optimizer uses
it, and nothing the app shows goes through that: every `next/image` is an SVG
or `unoptimized`.

## Running the stack without Electron

`scripts/dev-boot.mjs` boots the staged stack without the shell, through the
same runtime module the Electron main process uses (`src/runtime.ts`):
PostgreSQL, db-init, db-migrate, the backend, the frontend. It runs on Linux
as well as Windows, so the supervisor, the PostgreSQL runner and the staged
layout can be exercised with no window and no installer. It re-launches itself
on Electron's binary in Node mode, since the staged backend's packages are in
an `.asar` archive that plain Node cannot read, so it needs the Electron
binary that `npm ci` downloads.

```bash
npm run stage                                   # after building backend/ and frontend/
npm run dev:boot -- --data-dir /tmp/monize-dev  # Ctrl-C stops all three
npm run dev:boot -- --data-dir /tmp/monize-dev --exit-when-ready   # boot, GET /login, stop
npm run dev:boot -- --data-dir /tmp/monize-dev --exit-when-ready --lan   # also the local-network checks
npm run smoke:postgres                          # the PostgreSQL runner alone, against real binaries
```

The data directory must be named: outside Electron the secrets are stored in
plain text, so the script never uses the installed application's folder.

## Running the shell in development

`npm start` builds `dist/` and runs the Electron shell (`src/electron-main.ts`)
against the staged stack: a splash while PostgreSQL, the migrations, the
backend and the frontend start, then the main window on the frontend origin
and a tray icon. Name a data directory and allow plain-text secrets, as for
`dev:boot`:

```bash
npm run stage                                   # after building backend/ and frontend/
MONIZE_DATA_DIR=/tmp/monize-shell MONIZE_INSECURE_SECRETS=1 npm start
MONIZE_DATA_DIR=/tmp/monize-shell npx electron . --quit   # asks the running shell to quit
```

- One data directory is one running shell: a second launch on the same
  directory focuses the first window and exits, and `--quit` asks the running
  shell to stop everything and exit (a no-op when none runs).
- Closing the window hides it to the tray; Quit in the tray stops the
  frontend, the backend and PostgreSQL, then exits. Without a tray (some Linux
  sessions) closing the window quits.
- The tray's items (all but "Open Monize") are also in the window: the menu
  bar's "Monize" menu (shown with Alt) and the popup the page's Help menu asks
  for through the preload (`src/window-menus.ts`, built from
  `windowMenuModel` in `src/shell/tray-model.ts` with the tray's own
  handlers). Both are removed when a data-folder move or a quit starts, as
  the tray is.
- Chromium's profile, the page's cookies included, lives under
  `<data dir>/shell`.
- `monize://` is registered with the operating system only by a packaged
  build. In development, pass a link as an argument instead:
  `npx electron . monize://open/accounts`.
- A shell started from a terminal that sets `ELECTRON_RUN_AS_NODE` (the VS Code
  integrated terminal does) runs Electron as plain Node and fails at once;
  unset it first.
- Logs: `<data dir>/logs/main.log` has the boot statuses and every window
  load (`Window finished loading <url>`). Every file is JSON lines of
  `{time, level, source, msg}`; a child's line is recorded without terminal
  colour codes, and a NestJS line in `backend.log` takes its level from Nest
  and keeps only `[<Context>] <message>` (`src/child-line.ts`).

The shell's own text is English only and lives in `src/shell/strings.ts`;
there is no translation framework in this package yet.

## Notifications

The window has no push service, so the shell raises native notifications
from the notification centre instead (`docs/frontend/shell-contract.md`,
"Native notifications"). The page polls `GET /notifications` every minute
with its own session and publishes the unread rows through the preload's
`window.__MONIZE_SHELL_NOTIFICATIONS__`; `src/notifications.ts` validates
each snapshot and raises what `src/shell/notification-bridge.ts` says is new.
The shell makes no request of its own.

- A row is raised once, and nothing from before the launch or the last
  sign-out; at most three per poll, then one "N more" summary.
- Reading or dismissing a row (anywhere) closes its notification; signing
  out, or another person signing in, closes all of them; so does Quit.
- `main.log` records every raise by row id: `Notifications: raised one for
  row <id>.` It does so even where the system draws nothing (WSLg, a Linux
  session without a notification daemon).
- The page side ships with the frontend: a staged frontend built before the
  bridge publishes nothing, and its settings still say notifications are
  unavailable in the window.

## Updates

`src/updater.ts` runs `electron-updater` against GitHub Releases; every
decision is in `src/shell/update-policy.ts` and `src/shell/version-policy.ts`.

- **Where it looks.** electron-builder writes `resources/app-update.yml` from
  the `publish` block of `electron-builder.yml` (GitHub, `kenlasko/monize`).
  The updater reads the latest release's `latest.yml`, then downloads the
  installer it names. A release must carry `Monize-Setup-<v>.exe`,
  `latest.yml` and `Monize-Setup-<v>.exe.blockmap`.
- **When.** Once after the stack first reaches `ready`, and whenever the
  person chooses Check for updates in the tray. Never while a check or a
  download is running, and not at all in a development run (below).
- **What the person sees.** The download runs in the background; the tray
  item reads "Downloading update... N%", then "Restart to update to <v>", and
  a notification says the update is ready. Nothing installs until the person
  answers Restart now. Then the window hides, the shell stops the frontend,
  the backend and PostgreSQL (a clean `pg_ctl stop`), and only then starts the
  installer and quits; the installer opens Monize again, and the new backend
  runs `db-migrate` against the same `pgdata`. Later leaves the update
  downloaded for the next restart.
- **Not on an ordinary quit.** `autoInstallOnAppQuit` is off: a quit also
  comes from Windows signing out, from `--quit` and from the installer's or
  uninstaller's own stop-running-instance step, and an installer started then
  would be cut off or run beside another one. A downloaded update is found in
  the cache and offered again on the next launch.
- **Which versions.** Never a downgrade or the running version. A stable
  install is never offered a prerelease, even one published by mistake as a
  normal release. A prerelease install (`1.22.0-beta.1`) follows newer
  prereleases and the next stable release (electron-updater's own default,
  keyed on the running version).
- **No build for this system.** A release goes out without its macOS build
  when that failed, so a newest release without its feed file is not a
  failure: the person who asked is told that there is no download yet.
- **Failures.** A failed check or download is a line in `logs/main.log`
  (`Updates: ...`, and electron-updater's own `Updater: ...` lines); it is
  shown in a dialog only when the person asked from the tray, and the app
  keeps running.

**What is verified, and what is not.** The installer is checked against the
`sha512` in `latest.yml`, after a full or a differential download and again
when a cached download is reused; that catches a corrupted or swapped file,
but `latest.yml` comes from the same release, so it is no proof of who made
it. The Authenticode check (`Get-AuthenticodeSignature`, matched against
`publisherName`) runs only when `app-update.yml` carries a `publisherName`,
which electron-builder writes only when it signs the build itself. CI signs
through SignPath after electron-builder has run ("Code signing" below), so
`app-update.yml` has none and the updater verifies the checksum alone; the
download itself is HTTPS from GitHub. Once the release certificate is in
use, `win.signtoolOptions.publisherName` would add the check. Not with the
test certificate: Windows does not trust it, so every update would fail it.

**Trying it without a release.** On Windows only (`NsisUpdater` installs NSIS
installers; the Linux updaters do not apply):

1. Build the installer with electron-builder and install it, then raise
   `version` in `package.json` (say to `1.21.1`) and build again. Keep the second build's `release/` folder: it holds
   `Monize-Setup-1.21.1.exe`, its `.blockmap` and `latest.yml`.
2. Serve that folder: `npx http-server release -p 8080` (or
   `python -m http.server 8080 -d release`).
3. Point the installed build at it: in the install directory (per user, by
   default `%LOCALAPPDATA%\Programs\Monize`), edit `resources\app-update.yml`
   and replace the `provider`, `owner` and `repo` lines with
   `provider: generic` and `url: http://127.0.0.1:8080/`, keeping the other
   keys. For an unpackaged run (`npm start`) the same two lines go in a
   `dev-app-update.yml` beside this package's `package.json` instead
   (git-ignored); its presence is what turns the updater on in development.
4. Start the installed build with some data in it. Within a minute of the
   window opening the tray reads "Restart to update to 1.21.1" and a
   notification appears; `logs/main.log` shows `version 1.21.1 is
   downloaded`.
5. Choose Restart now. Expect, in order: the window hides; `main.log` shows
   `stopping the stack first`, the supervisor stopping each process, then
   `the stack is stopped; installing version 1.21.1`; the installer runs and
   reopens Monize; the splash shows "Updating the database..."; the app opens
   on the same data. `postgres.log` shows a clean shutdown before the install
   (no recovery on the next start).
6. Repeat step 4 and choose Later: nothing installs; quit from the tray and
   check that no installer starts; the next launch offers it again.
## The installer

`npm run dist` builds `release/Monize-Setup-<version>.exe` (with
`latest.yml` and a `.blockmap` beside it, for the updater) from
`electron-builder.yml`. It runs on Windows only: staging copies the Windows
PostgreSQL package and the Visual C++ runtime from the build machine.

The Windows build machine needs:

- Node 24 and Git for Windows (its `sh` runs the help-image conversion).
- `cwebp` on `PATH` (the libwebp release zip); `dist` stages with
  `--require-webp`.
- Visual Studio 2022 or its Build Tools with the C++ workload, for the
  redistributable runtime DLLs. GitHub's `windows-latest` image has all of
  this except `cwebp`.

The commands, in order, from the repository root:

```bash
cd backend && npm ci && npm run build && cd ..
cd frontend && npm ci && npm run build && cd ..
cd desktop && npm ci
npm run lint && npm test
npm run dist      # typecheck, build, stage --require-webp, electron-builder --win --publish never
```

A local `npm run dist` is unsigned; CI signs ("Code signing" below). Windows
SmartScreen warns about an unsigned installer, and about one signed with
the test certificate.

What the configuration decides, beyond the task's list:

- **Resources come from `staging/` in one entry.** electron-builder never
  copies a `node_modules` at the root of a `from` directory, so one entry per
  staged directory would ship the backend without its dependencies.
  `src/packaging.spec.ts` holds the entry to the staging manifest.
- **Per user only.** `build/installer.nsh` skips the "only for me / anyone
  who uses this computer" page and refuses `/allusers`: an elevated install
  can run as another account, whose `%LOCALAPPDATA%` is not the person's.
- **All of Chromium's locales ship.** The page is translated; dropping
  locales would put its date pickers and validation messages back in English.

### What `build/installer.nsh` does

It fills in macros that electron-builder's NSIS template inserts
(`node_modules/app-builder-lib/templates/nsis/`); the header of the file
lists when each one runs.

- **Stops a running Monize before any file is copied or removed**
  (`customCheckAppRunning`, which replaces electron-builder's own check).
  It runs the installed `Monize.exe --quit`, which asks the running
  application to stop its frontend, backend and PostgreSQL and returns when
  that process has gone, and which shuts down a PostgreSQL left behind by a
  Monize that was killed. Only then does electron-builder's machinery look
  for processes still running from the installation folder; an interactive
  run asks before terminating them.
- **Refuses an installation folder that is, contains, or is inside
  `%LOCALAPPDATA%\Monize`**, on the directory page (Next is greyed out) and
  again at the start of the installation, which also covers `/S` and `/D=`.
  The uninstaller deletes the installation folder with everything in it, on
  every update as well as on an uninstall, so this is the one way the
  installer could destroy the person's data. For the same reason it refuses
  a folder that already holds files and is not a Monize installation.
- **Unpacks straight into the installation folder**
  (`build/extract-in-place.nsh`, which replaces the `extractUsing7za` macro of
  electron-builder's template). The template unpacks to the temp folder and
  then copies, so every file is written and scanned twice. By then the old
  version has been removed and nothing is running, so the copy protected
  nothing. What replaces it checks more than the template did: the folder must
  hold at least the size electron-builder recorded, or Setup tries again,
  asks, and then fails with exit code 2. `monize-setup.partial` marks the
  folder until that check has passed, so that Setup accepts the folder an
  interrupted run left behind instead of refusing it as somebody's files.
  `src/packaging.spec.ts` fails when an electron-builder upgrade changes the
  macro this one replaces.
- **The uninstaller refuses to delete a folder that holds the data**
  (`customUnInstall`): a last line of defence should such an installation
  exist anyway. It exits with an error, which also stops an update.
- **"Remove my data (%LOCALAPPDATA%\Monize, or the folder it was moved
  to)"** is an unticked checkbox on the uninstaller's first page. A silent
  uninstall (`/S`) keeps the data unless it is run with `--remove-data`. An
  update never removes it. Data in a folder chosen with `MONIZE_DATA_DIR` is
  never touched.
- **A data folder that was moved is honoured everywhere the default one
  is.** The installer reads the pointer the application writes beside the
  default folder (`%LOCALAPPDATA%\Monize-location.ini`, see "Moving the
  data folder" below). The installation-folder refusal and the
  uninstaller's last line of defence both cover the moved folder and the
  copy a move left behind. "Remove my data" removes the default folder as
  before, and from a moved folder (and the left-behind copy) exactly what
  Monize created there, recognised by its `config.json` and
  `pgdata\monize.initialized`: a file the person added stays, and the
  folder with it. It then deletes the pointer. Stopping the running
  application needed no change: `Monize.exe --quit` resolves the data
  folder as every launch does.
- **The installer shows its details list**, which electron-builder's template
  hides, and says before the file step that copying the files will take
  some time: the list does not move while it does. The line stays short
  because the window's status line cuts off long text.
- An uninstall also removes the `monize://` registration when it points at
  the removed executable, and the copy of the installer that electron-builder
  keeps under `%LOCALAPPDATA%\monize-desktop-updater` for updates.

#### Checking `installer.nsh` off Windows

`scripts/installer-harness.nsi` stands in for electron-builder's template so
the include compiles alone, as the installer and as the uninstaller, with
warnings as errors:

```bash
nix shell nixpkgs#nsis -c makensis -WX -DNSH="$PWD/build/installer.nsh" -DOUT=/tmp/i.exe scripts/installer-harness.nsi
nix shell nixpkgs#nsis -c makensis -WX -DNSH="$PWD/build/installer.nsh" -DOUT=/tmp/u.exe -DBUILD_UNINSTALLER scripts/installer-harness.nsi
```

Both programs run under Wine: `i.exe /S /D=<folder>` exits 2 for a folder
the installer refuses; `u.exe /S` writes `Uninstall Monize.exe` into
`%LOCALAPPDATA%\Programs\Monize`, whose `/S --remove-data` is the real
data removal. That is how the pointer handling was exercised; it is no
substitute for the checklist below.

`build/icon.ico` (16 to 256 pixels) is generated from
`frontend/public/icons/icon-512x512.png` by `node scripts/make-icon.mjs`,
which borrows `sharp` from the frontend's `node_modules`; run it when the
logo changes and commit the result.

### Acceptance checklist (manual, on a clean Windows 11 VM)

Nothing below can be verified off Windows. Use a VM that has never had
Visual Studio, a Visual C++ redistributable, Node, Docker or PostgreSQL
installed, signed in as a **standard (non-administrator) user** whose user
name contains a space (so every path does).

Install and first run:

- [ ] `C:\Windows\System32\vcruntime140.dll` does not exist before you start.
- [ ] `Monize-Setup-<v>.exe` installs with no elevation prompt and no
      Firewall prompt, and offers no "anyone who uses this computer" choice.
- [ ] On the directory page, choosing `%LOCALAPPDATA%`, or any folder inside
      `%LOCALAPPDATA%\Monize` once it exists, or a folder with files in it,
      greys out Next.
- [ ] `Monize-Setup-<v>.exe /S /D=%LOCALAPPDATA%\Monize` installs nothing and
      exits with a non-zero code.
- [ ] The Start Menu and desktop shortcuts carry the Monize icon; so do the
      window, the taskbar button and the tray. Pinning the running window to
      the taskbar adds no second button (the AppUserModelID matches).
- [ ] First launch shows the splash, then the login page. No console window
      appears at any point, including while PostgreSQL starts.
- [ ] Registering the first user makes them admin.
- [ ] `%LOCALAPPDATA%\Monize\config.json` holds no secret in plain text
      (they are encrypted with DPAPI); "Show recovery key" in the tray shows
      the key.
- [ ] When the window first opens, "Save your recovery key" asks to export
      or show the key. "Remind me later" brings it back on the next launch;
      exporting the file, copying the key, or "Don't remind me again" stops
      it (`%LOCALAPPDATA%\Monize\recovery-reminder.json` records which).
      Saving the key from the tray stops it too.
- [ ] `%LOCALAPPDATA%\Monize\logs\backend.log` contains
      `RLS_MODE=enforce verified: connected as "monize_app"`: the backend
      runs with row-level security in force, not as the database's owner.
- [ ] Create an account and a transaction; trigger a manual backup from
      Settings; the file appears under `%LOCALAPPDATA%\Monize\backups`.
- [ ] "Keep a copy of your data somewhere safe" opens after the recovery key
      question. "Remind me later" brings it back on the next launch; "Don't
      ask again" stops it.
- [ ] Choosing a OneDrive folder there and saving puts an encrypted `.mzbe`
      file under `Monize backups\<account id>` within a minute; it restores on
      another Monize with the account's password. Monize's own data folder is
      refused.
- [ ] After a change, Quit shows "Backing up before Monize closes..." and the
      copy is newer; without a change it closes at once. "Skip and quit" skips.
- [ ] With the chosen drive unplugged and a change made, Quit says why the
      backup did not work, and Quit without a backup closes. The tray says
      "Backups need attention..." while a copy is waiting.
- [ ] Shutting Windows down with Monize open is not held up by a backup; nor
      is the installer upgrading a running Monize. On a Mac: Log Out and Shut
      Down likewise.
- [ ] Opening `monize://open/accounts` from Run (Win+R) brings the window to
      the Accounts page.
- [ ] Closing the window leaves the tray icon; "Open in browser" works;
      Quit in the tray leaves no `Monize.exe` or `postgres.exe` in Task
      Manager.
- [ ] Alt shows the menu bar with Monize, Edit, View and Window; the Monize
      menu lists the tray's items without "Open Monize", and its "Start
      Monize when I sign in" tick matches the tray's after toggling either.
- [ ] Help (?) > "Desktop app menu" pops the same menu up at the pointer;
      "View logs" from it opens the log viewer.

Restart and recovery:

- [ ] Quit, relaunch: data present, no migration messages in
      `%LOCALAPPDATA%\Monize\logs` beyond "nothing pending".
- [ ] End the first `Monize.exe` in Task Manager: the backend and frontend
      processes exit by themselves. Relaunch: Monize comes back on the same
      ports (the address in the tray's "Open in browser" is unchanged) with
      the data intact.
- [ ] `Monize.exe --quit` from a terminal stops a running Monize and
      returns only when no `Monize.exe` or `postgres.exe` is left.

Notifications:

- [ ] Signed in, add a bill that is not posted automatically and falls due
      tomorrow, then close the window to the tray: a Windows notification
      titled "Payment reminder" appears within about two minutes, attributed
      to Monize, and stays in the notification centre.
- [ ] Clicking it shows the window on the notification's page.
- [ ] Marking the row read in the bell removes it from the notification
      centre within a minute; signing out removes every Monize notification.
- [ ] A relaunch raises nothing for rows that already existed.
- [ ] With Do not disturb (Focus) on, nothing pops up and the notification
      still lands in the notification centre.

Update and uninstall:

- [ ] Install the same build over itself while Monize is running: Monize
      closes without a "Monize is running" prompt, the install finishes, the
      data is intact.
- [ ] End `Monize.exe` in Task Manager (leaving `postgres.exe`), then run
      the installer: it finishes, and `postgres-server.log` shows a normal
      shutdown, not a crash recovery on the next start.
- [ ] Uninstall with the checkbox clear: `%LOCALAPPDATA%\Monize` remains;
      the installation folder, the shortcuts and
      `%LOCALAPPDATA%\monize-desktop-updater` are gone. Reinstall: data back.
- [ ] `"Uninstall Monize.exe" /S` keeps `%LOCALAPPDATA%\Monize`;
      `"Uninstall Monize.exe" /S --remove-data` removes it.
- [ ] Uninstall with the checkbox ticked: `%LOCALAPPDATA%\Monize` is gone.

Tray polish:

- [ ] The tray menu has "Start Monize when I sign in", unticked on a fresh
      install. Ticking it adds a Monize entry under Settings > Apps >
      Startup; unticking removes it. A development run does not show the item.
- [ ] With it ticked, sign out and in: Monize starts with no window and no
      splash, only the tray icon; "Open Monize" then shows the window. A
      double-click on the Start Menu shortcut still opens the window.
- [ ] "Export recovery key..." warns that the file must be kept somewhere
      safe and off this PC, offers `Documents\Monize recovery key.txt`, and
      writes a text file holding the key, the date and the version. The key
      matches "Show recovery key", and `logs\main.log` names the path but not
      the key. Cancelling either step writes nothing.
- [ ] "View logs" opens a window with a picker (Monize, Server, Web
      application, Database, Database server). The text follows new log lines
      within a few seconds; "Pause updates" stops that; choosing a source that
      has no file yet says so. "Show logs folder" still opens Explorer.
<!-- tray-polish-end -->

Moving the data folder (needs a second drive, or a folder outside the
profile such as `C:\MonizeData`; do these before the uninstall checks):

- [ ] Tray, "Move data folder...": choosing the installation folder, a
      folder inside `%LOCALAPPDATA%\Monize`, a folder with files in it, a
      drive's root or `\\server\share\x` is refused with a sentence that
      says why, and Monize keeps running.
- [ ] Choose a new folder whose name has a space and an accented letter.
      The confirmation shows both folders and the size. After Move: the
      window closes, the splash shows the copy and the check progressing,
      then Monize opens again and asks for a sign-in. No console window.
- [ ] The same user signs in and the account and transaction are there:
      `config.json` decrypted at the new place. (This is the step that
      proves the DPAPI assumption below; if it fails, the "Go back" dialog
      must appear instead.)
- [ ] `%LOCALAPPDATA%\Monize-location.ini` names the new folder;
      `%LOCALAPPDATA%\Monize` still holds everything plus
      `moved-elsewhere.json`; Task Manager shows one `postgres.exe` tree,
      started from the new folder (`postgres-server.log` there is growing).
- [ ] The dialog offering to delete the old copy appears; choose "Ask me
      next time". Quit. `set MONIZE_DATA_DIR=%LOCALAPPDATA%\Monize` then
      `Monize.exe` in that terminal: an error says the data was moved, and
      nothing starts.
- [ ] Relaunch normally: Monize uses the new folder and asks again. Choose
      "Delete the old copy": `%LOCALAPPDATA%\Monize` is gone, the new folder
      untouched.
- [ ] Start a move to a large folder and end `Monize.exe` in Task Manager
      while the splash says "Copying". Relaunch: a dialog says the move did
      not finish, Monize runs on the old folder, and neither the target nor
      a `.monize-partial` folder is left.
- [ ] Move to a USB drive, quit while Monize is starting there for the
      first time (or unplug before the relaunch finishes), unplug it,
      launch: "Monize cannot find its data folder" offers "Go back to the
      previous folder", and going back starts Monize on the old folder.
      After a first successful start on the drive, the same dialog offers
      only Quit, and creates nothing in the drive's place.
- [ ] With the data moved: run the installer again with the directory
      page pointed inside the moved folder (Next is greyed out), and
      `Monize-Setup-<v>.exe /S /D=<moved folder>\app` exits non-zero.
- [ ] With the data moved, install the same build over itself while Monize
      runs: Monize closes without a prompt and the data is intact.
- [ ] With the data moved, put a file of your own in the moved folder, then
      uninstall with the checkbox ticked: the moved folder holds only your
      file, `%LOCALAPPDATA%\Monize-location.ini` is gone, and a reinstall
      starts empty in `%LOCALAPPDATA%\Monize`. Uninstalling with the
      checkbox clear instead leaves the moved folder and the pointer, and a
      reinstall finds the data.

## CI

Six jobs in `.github/workflows/ci.yml` run this package or ship what it
builds:

- **`desktop`** (Ubuntu), on every PR and push: `npm ci`, `lint`,
  `typecheck`, `test` and `smoke:postgres` against the Linux PostgreSQL
  binaries. `prepare-release` needs it. The guard specs read the Dockerfiles,
  `backend/docker-entrypoint.sh`, `.env.example` and the compose files, so
  the job checks out everything but installs only this package.
- **`desktop-payload`** (Ubuntu), on every manual dispatch, beside the tests:
  stamps `backend/` and `frontend/` with the run's version (the `version`
  job), builds both, stages everything but PostgreSQL for Windows
  ("Staging" above) and uploads it as the `desktop-payload` artifact. It
  publishes nothing, so it does not wait for the gate; `desktop-windows`,
  which reads it, does. It then stages for macOS too, in steps that cannot
  fail the job; off `main` it can do that as well or instead.
- **`desktop-windows`** (`windows-latest`), never on a PR:
  - a release dispatch on `main`, after `prepare-release`, stamped with the
    release version;
  - a post-merge dispatch on `main` (a beta), after `prepare-preview`,
    stamped `<next patch>-beta.<run number>`, the version the `:beta` images
    of the same run carry;
  - a manual dispatch on any other branch, without the gate, with the version in
    `package.json`: `gh workflow run "CI Pipeline" --ref <branch>`, then
    fetch the `monize-windows-installer` artifact. This is how a branch's
    installer is tried before it merges. `-f branch_desktop=macos` builds
    the macOS disk image instead, and `both` builds the two.

  It sets that version here with `npm version` (no commit), checks that it
  checked out the gated revision, with LF line endings (the image defaults to
  CRLF, which fails every line of `lint`), downloads the payload into
  `staging/` and checks its version, then runs `lint`,
  `test`, `smoke:postgres` and `dist:staged` here, signs Monize.exe and the
  installer ("Code signing" below), and finally
  `scripts/smoke-install.ps1` against the signed installer. A passing run
  uploads `Monize-Setup-<v>.exe`, its `.blockmap` and `latest.yml` (a beta:
  `beta.yml`, which electron-builder names after the prerelease channel) as
  the `monize-windows-installer` artifact (kept 7 days); a failing one
  uploads the smoke test's `logs` folder instead.
- **`desktop-macos`** (`macos-15`), on every dispatch on `main`, and off `main`
  when asked for: builds the disk image, installs it and runs it
  ([MACOS.md](MACOS.md)). It starts as soon as the payload is there, beside
  the tests, because GitHub cancels a job that got no macOS runner within 15
  minutes and a release cannot be given the file later. It publishes nothing
  itself. **`desktop-macos-retry`**, **`desktop-macos-third`** and
  **`desktop-macos-fourth`** are the same steps again, one after the other,
  while no try before has succeeded.
- **`release`** needs `desktop-windows`, checks that the artifact carries the
  release version, and attaches the three files to the GitHub release. A
  failed Windows build stops the release before the bump commit and the tag.
  It also waits for the macOS jobs to end, and attaches the disk image and
  `latest-mac.yml` when one of them made it. When none did, it creates the
  release as a draft and fails, because a published release takes no more
  files. The images, the bump commit and its tag are out by then; the
  Windows installer and the Helm chart wait with the draft. Within 7 days, as
  long as the run's files are kept, there are two ways on:
  - **With the Mac:** "Re-run failed jobs". `release` then publishes the release
    with everything in it, the draft's notes included, and deletes the draft.
    This cannot help when `desktop-payload` failed to stage the files for the
    Mac, which the error then says.
  - **Without the Mac:** publish the draft by hand, then re-run `release` alone.
    It finds the release published, does nothing, and lets the Helm chart out.

  To give a held release up, delete the draft and its tag.
- **`windows-beta`** (a post-merge dispatch on `main`) publishes the beta as a GitHub
  prerelease tagged `v<version>` and then deletes every older Windows beta
  prerelease and its tag, so there is only ever one. `/releases/latest` never
  returns a prerelease, so the website, the backend's update check and a
  stable install's updater never see a beta. An installed beta follows
  prereleases (`src/shell/version-policy.ts`) and updates to the next beta or
  the next release, whichever is newer. It waits for the macOS jobs to
  end and, when one made a disk image, publishes it with its `latest-mac.yml`,
  as a "Windows/macOS beta" with a section of notes for each. When it did not,
  the beta is a "Windows beta"
  (`src/ci-workflow.spec.ts`). The repository's releases are immutable, so a
  published one takes no more files: "Re-run failed jobs" tries the Mac again
  and then publishes the same beta once more with everything in it, tagged
  `v<version>.<attempt>`, and deletes the first.

`release` and `windows-beta` each spell out their needs' results under
`!cancelled()` rather than relying on the default condition. The default
also counts the jobs `desktop-windows` needs, and on any one run either
`prepare-release` or `prepare-preview` is skipped, so either job would be
skipped after every leg had passed.

`scripts/smoke-install.ps1` installs the installer silently, checks that it
asked for no elevation and landed in `%LOCALAPPDATA%\Programs\Monize`,
starts Monize on a fresh data folder, registers a user and reads the
accounts list through the frontend, checks that everything listens on
127.0.0.1 only, then `--quit`, a relaunch, a hard kill of the main process
(the backend and frontend must follow it, PostgreSQL must survive and be
stopped by the next launch), a refused install into `%LOCALAPPDATA%\Monize`,
and a silent uninstall with and without `--remove-data`. Run it by hand on
Windows, from the repository root, after `npm run dist`:

```powershell
pwsh -NoProfile -File desktop\scripts\smoke-install.ps1                      # newest installer in desktop\release
pwsh -NoProfile -File desktop\scripts\smoke-install.ps1 -Installer <path to Monize-Setup-<v>.exe>
```

It needs PowerShell 7.2 or later and installs and uninstalls Monize for the
current user, so it refuses to start when Monize is already installed. It
never removes a `%LOCALAPPDATA%\Monize` that existed before it started; on
such a machine the `--remove-data` check is skipped (on a CI runner that is a
failure). `-DataDir` names the data folder (default: a new one under the temp
directory, removed after a pass and kept after a failure), and
`-FrontendPort`, `-BackendPort` and `-PostgresPort` the ports it expects in
`config.json` (default 3380, 3381 and 5433).

## Code signing

CI signs through [SignPath](https://signpath.io) (SignPath Foundation's
open-source programme, plan decision D9), in the `desktop-windows` job.
SignPath signs only what it downloads from the run's own artifacts, and
checks through its GitHub trusted build system that the run built them. A
local `npm run dist` stays unsigned, and so does a fork's CI build (the
steps run only under `kenlasko`).

SignPath cannot open an NSIS installer, so the job signs in two rounds:

1. `npm run dist:staged`, unsigned. Only `release/win-unpacked` is kept from it. A
   `--dir` build would skip the installer, but it does not write
   `resources/app-update.yml`, and the installed app would never update.
2. `release/win-unpacked/Monize.exe` is uploaded as an artifact, signed
   (artifact configuration `monize-exe`) and copied back.
3. `npm run dist:prepackaged` packs that same folder into a new installer,
   with no build or staging step.
4. The installer is uploaded, signed (`monize-installer`) and copied back.
   The job checks that both files carry a signature from the same
   certificate.
5. `npm run signed-update-info` (`scripts/signed-update-info.mjs`) rebuilds
   the `.blockmap` with electron-builder's own function and writes the new
   sha512 and size into `latest.yml` / `beta.yml`. Signing appends to the
   file, so the values electron-builder wrote no longer match it, and the
   updater would refuse the download. The script refuses an installer with
   no signature, and one whose sha512 did not change.

The smoke test then runs against the signed installer.

Not signed: the uninstaller. electron-builder builds it inside the NSIS
step, and signs it only through a signer it runs itself. Also not signed:
Electron's DLLs and the PostgreSQL binaries, which are third-party; the
PostgreSQL ones already carry their publisher's signature.

**SignPath setup.** The artifact configurations are in `signpath/`. In the
SignPath project, add each as an artifact configuration under the slug its
file name gives (`monize-exe`, `monize-installer`). The job reads four
repository settings and fails at its start if any is missing:

| Setting | Kind | Value |
| --- | --- | --- |
| `SIGNPATH_API_TOKEN` | secret | API token of a SignPath CI user that is a submitter on the signing policy |
| `SIGNPATH_ORGANIZATION_ID` | variable | the organization ID (the signing policy's page shows it) |
| `SIGNPATH_PROJECT_SLUG` | variable | the project's slug |
| `SIGNPATH_SIGNING_POLICY_SLUG` | variable | `test-signing` now; `release-signing` once the Foundation grants the certificate |

Moving to the release certificate is a change to the variable. Every request
under the release certificate needs a manual approval in the SignPath UI
(SignPath Foundation's rule for open-source projects), so a release is
watched: the job waits up to 60 minutes for each of its two requests and
fails if either is not approved by then. Also check then: whether betas
should stay on `test-signing`, `publisherName` for the updater (see "Updates" above), and
the "not code-signed yet" lines in the root README and
`website/docs/windows.md`.

## Local network

"Allow other devices on my network" in the tray lets phones and other
computers on the home network use the app
(`docs/future-plans/desktop-lan-access.md`). It is off by default, and off
means nothing listens anywhere but loopback. When it is on:

- **One listener, in the shell** (`src/lan/lan-proxy.ts`): TLS on every
  address, port 3382 by default (persisted in `config.json`'s `lan` block,
  config version 2), forwarding to the frontend's loopback port and nowhere
  else. It closes connections from outside the home network, refuses a
  `Host` it does not serve and a cross-origin `Origin`, hands a verified
  request on with the window's own origin (so the children's environment
  and the backend's allowed origins never change), marks relayed cookies
  `Secure`, and appends the peer to `X-Forwarded-For`.
- **A per-install root certificate** (`src/lan/certificate-authority.ts`,
  `src/lan/tls-store.ts`), name-constrained to `.local` names and private
  address ranges, under `tls/` in the data folder with its key wrapped by
  `safeStorage`. The server certificate it issues is reissued when the PC's
  addresses change; the root never is, unless the person replaces it. The
  certificates are DER-encoded by `src/lan/der.ts` and `src/lan/x509.ts`, and
  the specs verify them with OpenSSL through a real TLS handshake.
- **`monize.local` over mDNS** (`src/lan/mdns.ts`, `src/lan/udp-transport.ts`),
  probing for `monize`, then `monize-2` and so on, and answering each device
  with the address of the adapter on its subnet. The UDP port is shared with
  Windows' own responder; that sharing is the plan's task N0 to confirm on a
  real machine.
- **"Set up another device..."** (`src/lan-setup.ts`, `src/lan-setup/`)
  shows QR codes for the root certificate's download and for the address. The
  listener serves the root over plain HTTP at `/monize-root.crt` only while
  that window is open.

`dev:boot --lan --exit-when-ready` turns it on against the real stack and
sends the requests a phone would through the TLS listener
(`scripts/lib/lan-smoke.mjs`).

## Where data lives

Per user, under `%LOCALAPPDATA%\Monize\` (on macOS
`~/Library/Application Support/Monize/`): `pgdata`, `backups`, `attachments`,
`logs`, a `config.json`, `shell` (Chromium's profile) and, once local-network
access has been turned on, `tls`. The uninstaller
keeps this directory unless the user ticks "Remove my data".

A launch chooses its data folder in this order (`src/app-paths.ts`,
`src/move/launch.ts`):

1. `MONIZE_DATA_DIR`. One launch's explicit choice (development, the smoke
   tests), so nothing recorded on the machine may redirect it. Such a launch
   neither reads nor writes the pointer, and "Move data folder" says it
   cannot be used.
2. The pointer written by "Move data folder".
3. The default folder above.

### A database that does not open

A drive that lost writes with the power, or a sync program that put older
copies of some files back, can leave a cluster PostgreSQL refuses to open.

- **Prevention.** The server is started so that it empties the drive's write
  cache (`serverSettings` in `src/supervisor/postgres-args.ts`). "Move data
  folder" refuses synced folders, and a data folder that is in one already is
  named in `main.log` and warned about each time the window first appears
  (`src/move/synced-folder.ts`). A Mac's Desktop and Documents folders are
  refused too, but only logged when in use: the path does not say whether
  iCloud Drive syncs them.
- **Recognition.** `DAMAGED_CLUSTER` in `src/supervisor/postgres-server.ts`
  lists what the server logs then. Such a start fails as `damaged`, and the
  splash offers Repair beside Retry.
- **Repair** (`repair()` in `src/shell/controller.ts`) asks first, naming the
  newest automatic backup (`src/backup-feature.ts`), then renames `pgdata` to
  `pgdata.damaged-<time>` and starts with a new cluster. Nothing is deleted.
  The person signs up and restores the backup in the application, because an
  encrypted backup opens only with their password.
- **Local-network access is turned off first**, and stays off until the person
  turns it on again: the first account on the empty database becomes its
  administrator. If that cannot be saved, the repair stops.
- **What was put aside is deleted with the data**: by the uninstaller's
  "Remove my data", and with the old copy after a move (`isSetAsideDatabase`
  in `src/move/layout.ts`).
- **After a move that has not been confirmed** Repair is not offered: the good
  copy is in the previous folder, and "Go back to the previous folder" is. A
  launch that repaired does not offer to delete the copy an earlier move left.

## Full backups (`scripts/Backup-Monize.ps1`)

A PowerShell script for the person, not for the build: the user guide's
Windows page ("Full Backup Script") links to it on `main` and says how to run
it. It is not packaged into the installer.

- **Backup** (`-Destination <folder>`, optionally `-Zip`): finds the data
  folder as a launch does (the pointer, else the default), runs
  `Monize.exe --quit`, refuses to copy while `pgdata/postmaster.pid` exists,
  copies everything Monize owns except the Chromium profile (it keeps only
  `shell/Local State`, which `config.json` cannot be decrypted without) into
  `Monize-backup-<date>-<time>`, checks every file arrived at the same size,
  writes `monize-backup.json` (time, computer, the Windows account's SID, the
  installed version), and starts Monize again if it was running.
- **Restore** (`-Restore <folder or .zip>`): refuses a backup whose SID is
  not the current account's (DPAPI could not unlock its `config.json`;
  `-Force` overrides), quits Monize, renames the data folder to
  `<folder>.before-restore-<date>-<time>` (never deletes it), copies the
  backup in, checks it, and starts Monize.
- Windows PowerShell 5.1 syntax only, since that is what every Windows has.
  Checked on 2026-11-14 with Windows PowerShell 5.1 against a fake data
  folder and a stand-in for `Monize.exe`: folder and zip backups, a zip
  restore, and the refusals (a running database, a destination inside the
  data folder, another account's backup). Never run against a real
  installation yet.

## Backups to a chosen folder

The server writes the automatic backups (into `backups`, on its schedule); the
shell copies the finished files to a folder the person chose, asks for that
folder, and has a backup made when Monize closes. The decisions are in
`docs/future-plans/desktop-backup-folder.md`.

- **The channel** (`src/supervisor/backend-channel.ts`, and
  `backend/src/desktop-shell/` at the other end) is the backend child's own IPC
  pipe. Nothing on the network can reach it, so it needs no token, and a server
  started without the pipe never listens.
  `src/supervisor/backend-channel.guard.spec.ts` holds the two ends equal.
- **Copying** (`src/backup/backup-copier.ts`): encrypted, complete backups only;
  each under a temporary name, compared by SHA-256, then renamed, so a sync
  program never uploads half of one. Old copies go by the server's retention
  counts, after the new ones are in place, and never because the local file is
  gone. The chosen folder itself is never created: a drive that is not plugged
  in must not turn into an ordinary folder on the system disk.
- **What is remembered** is in `backup-copies.json` in the data folder
  (`src/backup/backup-settings.ts`): the folder, whether to back up on exit,
  "Don't ask again", what was copied, and a digest of each account's data at
  its last backup, which is how "only if something changed" is known.
- **On exit** (`src/shell/exit-backup.ts`): before the stack stops, for Quit and
  for an update. Not for `--quit` from another launch (the installer), a
  signal, a data folder move, or the system shutting down. It never blocks the
  way out: Skip, a failure nobody answers, and a hung backup all end in a quit.
- **Repair** offers the newest local backup, else a copy in the chosen folder
  (`findAnyBackup` in `src/backup-feature.ts`).

## Moving the data folder

The tray's "Move data folder..." moves everything Monize keeps to a folder
the person chooses. The code is in `src/move/` (no Electron, unit-tested
against the real filesystem with one capability replaced per failure),
`src/move-data.ts` and `src/move-dialogs.ts` (the Electron side).

**The pointer** is `%LOCALAPPDATA%\Monize-location.ini`: a file beside the
default data folder, never inside a data folder (`src/move/location.ts`).

- Not inside the old folder: deleting the old copy by hand would delete the
  pointer and start an empty Monize beside the real data.
- Not in `config.json`: that file is inside the folder being pointed at.
- Not `%APPDATA%`: that roams to other computers, where the path is wrong.
- Not the registry: the shell would need a child process to read it before
  it can do anything, and none of this could run under jest or on Linux.
- An INI file in UTF-16 with a byte-order mark, because NSIS reads that
  natively and in Unicode (`ReadINIStr`), so the installer needs no parser.
- Read strictly. A pointer that cannot be read stops the launch; a pointer
  naming a folder with no `config.json` (an unplugged drive) stops it too.
  Falling back to the default folder, or creating a new database where the
  drive should be, would show an empty Monize.

Every launch reads the same pointer before it takes the single-instance
lock, and the lock is keyed on the data folder (`<data dir>/shell`), so every
launch asks for the same lock before, during and after a move. The shell
that moves the data holds the old folder's lock until it exits, and it exits
right after the pointer is written.

**What moves:** `pgdata`, `backups`, `attachments`, `logs`, `config.json`,
and from `shell` only `Local State`. The rest of the Chromium profile is
held open by the running shell (on Windows the cookie store exclusively), so
a copy of it could be neither completed nor verified: the person signs in
again after a move. `Local State` moves because on Windows Chromium keeps
the key `safeStorage` encrypts with in that file, wrapped by DPAPI; the
secrets in `config.json` are therefore tied to the Windows account AND to
that file, not to the account alone. That is Chromium's documented design
and could not be observed from Linux: the first Windows move is what proves
it, and "Go back to the previous folder" is the net under it.

**The sequence** (`src/move/move.ts`), with the old folder authoritative
until step 6 and never modified before it:

1. Refuse a bad target, before anything stops (`src/move/target.ts`): not
   empty, not new-with-an-existing-parent, a drive root, a `\\server\share`
   path, the current folder or anything inside it, anything inside the
   default folder or the installation folder, a folder that iCloud Drive,
   OneDrive, Dropbox or the like keeps in sync (`src/move/synced-folder.ts`;
   all checked again with links resolved), a name `pg_ctl` or the pointer file cannot carry, or too
   little free space (the data's size plus a tenth plus 64 MB). A mapped
   network drive or a USB drive cannot be told from a local disk without
   asking Windows, so the confirmation asks for a disk that is always
   connected, and the launch check described below covers the rest. Also
   refused: while an update is in progress, and while the old copy of the
   previous move has been neither deleted nor kept.
2. Confirm, showing both folders and the size.
3. Stop the stack through the supervisor and wait for it. A
   `pgdata/postmaster.pid` still present means PostgreSQL did not shut down
   cleanly, and nothing is copied.
4. Write a journal beside the pointer, then copy into
   `<target>.monize-partial`, hashing each file (SHA-256) as it is read and
   flushing each to disk.
5. Verify: the same folders and files with the same sizes; every file read
   back and hashed again; and the original looked at once more, to prove
   nothing wrote to it meanwhile. Logs and `Local State` are the exception:
   the process doing the copy writes them, so they are copied as they read
   and verified against those bytes. Then rename the staging folder to the
   target (an empty target is removed first; a target that has gained a
   file stops the move).
6. **Write the pointer** (atomically): the commit. It records the new
   folder, the previous one, and `state=pending`.
7. Leave `moved-elsewhere.json` in the old folder, remove the journal,
   restart the shell.

On the next start (`src/move/after-restart.ts`):

- The stack reaches `ready` on the new folder: the pointer becomes
  `state=confirmed`, and a dialog offers to delete the old copy ("Delete the
  old copy", "Keep it", "Ask me next time"; the last is the default and
  repeats at every start). Nothing is deleted without that click, and then
  only a folder that carries a `moved-elsewhere.json` naming the current
  folder, and in it only what Monize created.
- The new folder fails to start, or is not there, while still `pending`:
  "Go back to the previous folder" stops whatever started, points the
  pointer at the previous folder again and restarts. The new folder is kept
  and marked. Once `confirmed` this is no longer offered, because data may
  have been entered in the new folder.

Every way it can fail, and what is left:

| Where it fails | What the person sees | What is on disk |
| --- | --- | --- |
| Target refused, or Cancel | A sentence saying why; Monize keeps running | Nothing changed |
| The database does not stop cleanly | "Your data was not moved"; Monize restarts on the old folder | Nothing created |
| Copy fails midway (disk full, read error) | The same, with the cause | Staging folder removed |
| A file reads back differently, or the original changed | The same | Staging folder removed |
| The target is no longer empty | The same | Staging removed; their file untouched |
| The pointer cannot be written | The same | The finished copy removed; no pointer |
| The pointer write fails and cannot be read back | "...cannot tell which folder is current"; restart | Nothing deleted; the next launch decides from the pointer |
| Quit (tray, installer, update) during the copy | Monize quits | Staging removed before the process ends |
| Killed or power lost before the pointer write, even after the rename | Next launch: "A move of your data did not finish" | The copy is removed at launch if it carries the move's marker; old folder in use |
| Killed after the pointer write | Nothing; the next launch finishes the tidy-up | New folder in use; old one marked |
| The new folder does not start (first time) | "Go back to the previous folder" or "Stay here" | Old folder intact; going back keeps the new one, marked |
| The moved folder is missing later | "Monize cannot find its data folder"; Quit | Nothing created |
| The old folder is opened by hand (`MONIZE_DATA_DIR`) | "This folder's data was moved"; nothing starts | Untouched |
| Deleting the old copy stops halfway | "The old copy was not deleted" | What is left is still marked; offered again |

PostgreSQL never runs against both copies: the stack is stopped before the
copy, the copy is never started before the pointer names it, and the shell
refuses to start on a folder that holds `moved-elsewhere.json` (delete that
file to use such a copy on purpose).

Known limits:

- A backup folder the person chose explicitly in Settings is stored in the
  database as an absolute path under the old `backups` folder. After a move
  it is outside the allowed root and automatic backups are refused, loudly,
  until the folder is chosen again. The default backup folder needs nothing.
- A folder outside the user profile may be readable by other accounts on the
  computer; the confirmation says so. The files are not re-protected.
- `--quit` run in the instant between the pointer write and the moving
  shell's exit finds no running shell at the new folder and returns, while
  that shell is about to restart. The installer's own look for running
  processes covers it.

**Driving a real move without the dialogs** (a development build only; a
packaged build ignores these flags): `--test-move-to=<folder>` runs the tray
item's own function once the stack is ready, with the folder picker
answering that folder and the confirmation answering yes;
`--test-move-fault=copy|verify|pointer` injects that failure
(`src/move/test-faults.ts`); `--test-move-answers=rollback,delete,keep`
answers the dialogs after the restart ("later" otherwise). Every dialog that
would have been shown is logged as `move (unattended): ...`. Do not set
`MONIZE_DATA_DIR` for this: point `HOME` and `XDG_DATA_HOME` at a scratch
directory instead, so the default folder and the pointer land there.

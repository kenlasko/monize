# Monize for macOS

> Status: in progress. Tasks: [`macos-app-tasks.md`](./macos-app-tasks.md).
> Builds on the Windows application: [`windows-installer.md`](./windows-installer.md).
> How to build, sign and try it: `desktop/MACOS.md`.

## 1. What a person gets

A disk image, `Monize-<version>-arm64.dmg`. They open it, drag Monize onto
Applications and start it. The same application as on Windows: the backend, the
frontend and PostgreSQL on their own Mac, nothing else to install, their data
in `~/Library/Application Support/Monize`. Closing the window leaves Monize
running behind its icon in the menu bar; Quit stops it.

## 2. Decisions

The maintainer settled M1 to M4 on 2026-12-23.

| # | Decision | Why |
| --- | --- | --- |
| M1 | Start without an Apple Developer ID; keep signing one switch away | The yearly fee and the notarisation set-up are worth it only once people use this. The cost until then is section 4 |
| M2 | Apple Silicon only, macOS 13 or later | Every Mac sold since 2020 but a few. Electron 45 and the PostgreSQL package both need macOS 13. Intel can be added as a second image |
| M3 | Betas (settled 2026-12-24) and releases (2026-12-25) carry it, and a failed or missing macOS build never holds up an image or a Windows beta. A release without the disk image is held as a draft (2026-12-26) | GitHub is often short of macOS runners, and a published release is immutable and takes no more files: 1.24.2 went out without its image, which was ready 80 minutes later. The build starts beside the tests and is tried four times, so that this is rare; `desktop/src/ci-workflow.spec.ts` holds this and keeps every other job from waiting for it |
| M4 | An automated install test plus a checklist for people with a Mac | The maintainer has no Mac. CI can check everything but what needs a person's eyes or a second launch by a real owner |
| M5 | The same `desktop/` package, not a second one | One supervisor, one staging manifest, one set of guards. What differs is small and named: `src/shell/mac-app.ts`, `src/shell/system-words.ts` |
| M6 | A disk image, not a `.pkg` | Nothing needs an administrator or an install script, and a drag is what Mac users expect |

## 3. What the Windows installer taught, applied

| Lesson | Here |
| --- | --- |
| Installing is slow by the number of files | The backend and frontend ship in the same archives; about 2,300 files in all |
| Size is time too: it is downloaded, copied and checked | The PostgreSQL package is universal with up to three copies of each library. Staging keeps one processor and one copy: 325 MB becomes 75 MB (`desktop/scripts/lib/slim-mac-postgres.mjs`) |
| Write each file once | The image is copied straight into Applications; nothing is unpacked on first start |
| Build on Linux what does not need the target system | `desktop-payload` stages both; the Mac runner adds PostgreSQL and packages |
| A foreign native library is found only when its code runs | The staging check that names them covers Mach-O as well |
| Test the installed application, not the build folder | `desktop/scripts/smoke-install-mac.mjs` installs from the image and runs what it installed |
| The first start is the slowest and looks like a hang | The same generous deadlines and "a few minutes the first time" text; the smoke test prints the measured time |

Measured on GitHub's `macos-15` runner on 2026-12-24: a 251 MB image, copied to
Applications in 5 seconds, usable 13 seconds after the first launch and 6
seconds after a later one, stopped in about 1 second. A downloaded image also
goes through macOS's own check on the first launch, which the runner skips.

## 4. What unsigned costs

Until M1 changes, and on the person's side only:

- The first start is refused; they allow it once in System Settings, Privacy
  & Security. The bundle is signed ad hoc, because without any signature macOS
  calls it damaged and offers no way to open it.
- macOS's updater replaces only an application signed by an identified
  developer. So Monize says that a new version exists and opens its download;
  the person drags it over the old one and allows it again.
- After an update macOS may ask whether Monize may use its own keychain item,
  because the ad-hoc signature is a different one each time.

## 5. Not planned here

Intel Macs, the Mac App Store (its sandbox does not allow a database server),
and a full-backup script like `Backup-Monize.ps1`: Time Machine and the in-app
backup cover it.

## 6. Assumptions to check

Each is a line in the checklist in `desktop/MACOS.md`.

- Notifications appear from an application signed ad hoc. **Probably not:** the
  first tester saw the reminder in the bell and none from macOS, and Electron
  documents that macOS delivers them only for a signed application. `main.log`
  then has a line "the system refused one".
- Start at login registers for one. Yes, on macOS 27.4.
- The keychain question appears once per update and Always Allow settles it.
  Once on the first start, yes; an update is still to be tried.
- Local-network access asks for permission once and then works. Yes, though
  the tester found the steps hard for a beginner; task T6.

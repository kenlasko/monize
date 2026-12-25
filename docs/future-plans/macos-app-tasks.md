# Monize for macOS: Agent Task List

> Companion to [`macos-app.md`](./macos-app.md) (the plan), whose decisions are
> M1 to M6 there. Mark a task done by checking its box.

Definition of done for every task: the `lint`, `typecheck` and `test` scripts of
`desktop/` are clean, `node scripts/check-docs-manifests.mjs` passes, and a
manual run with `branch_desktop=macos` passes when the task touches what ships.

| ID | Task | Depends on | Status |
| --- | --- | --- | --- |
| T1 | The shell on macOS: data folder, menus, menu bar icon, wording, login item, moving out of the disk image, updates offered as a download | -- | [x] |
| T2 | Staging and packaging: the PostgreSQL package cut to one processor, the native-library check, the icons, the disk image | T1 | [x] |
| T3 | CI: `desktop-macos`, by hand on a branch, with `smoke-install-mac.mjs` | T2 | [x] run 51481628431 |
| T4 | People with a Mac go through the checklist in `desktop/MACOS.md`; fix what they find | T3 | [ ] |
| T5a | Betas carry the image and `latest-mac.yml`, published in one step with the Windows files | T3 | [ ] built; a beta has to show it (1.24.2-beta.6039 went out without: a published release is immutable and refused the files; 1.24.2-beta.6049 because no runner was free, and the re-run that had one was refused the used tag) |
| T5b | Releases carry them too, together with T6 | T4, an update from one beta to the next tried by a person | [ ] |
| T6 | The user guide: a macOS page in `website/docs/` like the Windows one, with screenshots, and the download on the website | T4 | [ ] with T5b |
| T7 | Signing and notarisation, then updates that install themselves (`desktop/MACOS.md`, "Turning signing on") | T5b | [ ] needs an Apple Developer account |

## Found by the first tester (T4)

macOS 27.4 on an M2 Pro and an M5, 2026-12-24. Everything on the checklist
worked but these:

- No macOS notification for a payment reminder, only the one in the bell
  (`macos-app.md`, section 6).
- "Some graphics" on the dashboard were wrong until signing out and in again,
  after an import. Which ones is not known, nor whether it is about macOS.
- Letting another device in worked and was "a little bit hard for a beginner".

## Notes for T5b

- `desktop-macos` also runs after `prepare-release` and checks that job's
  `git_sha`; `desktop-payload` stages for macOS on a release dispatch. The
  files must be there when `release` creates the release, which is immutable
  from then on. So `release` would have to wait for the macOS job to end, as
  `windows-beta` does, without needing its success (M3).
- Until a release carries `latest-mac.yml`, "Check for updates" on a Mac says
  that there is no download for it yet. So it does whenever a build is missing.

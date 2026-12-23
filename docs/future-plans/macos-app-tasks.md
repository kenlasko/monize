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
| T3 | CI: `desktop-macos`, by hand on a branch, with `smoke-install-mac.mjs` | T2 | [ ] a run has to pass |
| T4 | People with a Mac go through the checklist in `desktop/MACOS.md`; fix what they find | T3 | [ ] |
| T5 | Ship it: attach the image and `latest-mac.yml` to releases and betas, together with T6 | T4 | [ ] |
| T6 | The user guide: a macOS page in `website/docs/` like the Windows one, with screenshots, and the download on the website | T4 | [ ] with T5 |
| T7 | Signing and notarisation, then updates that install themselves (`desktop/MACOS.md`, "Turning signing on") | T5 | [ ] needs an Apple Developer account |

## Notes for T5

- `desktop-macos` moves behind the gate like `desktop-windows`: it needs
  `prepare-release` and `prepare-preview`, checks the gated revision, and
  `release` and `windows-beta` attach what it uploads. Decide then whether a
  failed Mac build stops a release.
- An application checks `latest-mac.yml` in the newest release. Until a
  release carries one, a check asked for from the menu says it failed; the
  automatic one only writes to the log.
- `windows-beta` deletes older beta prereleases by name; the image goes in the
  same prerelease.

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
| T5a | Betas carry the image and `latest-mac.yml`, published in one step with the Windows files | T3 | [x] v1.24.2-beta.6051.2 |
| T5b | Releases carry them too, together with T6 | T4 | [ ] built; a release has to show it. An update from one beta to the next is still to be tried by a person |
| T6 | The user guide: a macOS page in `website/docs/`, and the download on the website and in `README.md` | T4 | [x] `website/docs/macos.md`, without screenshots: they need a Mac |
| T7 | Signing and notarisation, then updates that install themselves (`desktop/MACOS.md`, "Turning signing on") | T5b | [ ] needs an Apple Developer account |

## Found by the first tester (T4)

macOS 27.4 on an M2 Pro and an M5, 2026-12-24. Everything on the checklist
worked but these:

- No macOS notification for a payment reminder, only the one in the bell
  (`macos-app.md`, section 6).
- "Some graphics" on the dashboard were wrong until signing out and in again,
  after an import. Which ones is not known, nor whether it is about macOS.
- Letting another device in worked and was "a little bit hard for a beginner".

## Notes for the first release with it

- If the run warns that there is no macOS disk image, the release stays
  without one (`desktop/README.md`, "CI"). Start a beta to give people the
  same code for the Mac.
- `website/docs/macos.md` and `README.md` say that the first release with a
  macOS download is the one after 1.24.1. Take that out once it is published,
  or correct it if that release went out without.
- A Mac with a beta is offered the release. "Check for updates" says that there
  is no download for it yet whenever `latest-mac.yml` is missing.

# Tasks: desktop backups to a chosen folder

Plan: `desktop-backup-folder.md`. Each task lands with its tests.

- [x] T1 `computeBackupFingerprint`: did an account's data change?
- [x] T2 The shell's entry points on `AutoBackupService`.
- [x] T3 `backend/src/desktop-shell/`: the IPC channel.
- [x] T4 Desktop: the channel's other end, on the backend child process.
- [x] T5 Desktop: settings file, folder rules, copier with retention.
- [x] T6 Desktop: the service that ties them together, and the backup on exit.
- [x] T7 Desktop: the window, the prompt, the tray item, the wiring.
- [x] T8 Documentation: `desktop/README.md`, the Windows, macOS and backup pages.
- [ ] T9 On a real Windows PC and a real Mac: the checklist in `desktop/README.md`.

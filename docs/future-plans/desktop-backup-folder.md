# Desktop: backups to a folder the person chooses

Monize for Windows and macOS already writes an automatic backup of every
account, encrypted under that account's own password, into `backups` in the
data folder: the same disk as the database. This plan adds a copy in a folder
the person chooses (a cloud-synced one included), a prompt that asks for it, a
schedule they can set there, and a backup when Monize closes.

## Agreed with the maintainer

- **Both copies are kept.** The local backup is written as before; the chosen
  folder gets a copy. Repair keeps finding the local one.
- **On exit: only if something changed** since the last backup, with progress
  and a "Skip and quit" button.
- **The prompt repeats** each launch until a folder is chosen, or the person
  picks "Don't ask again". It covers a first install and an upgrade alike.
- **Defaults in the prompt:** daily, and on exit. A scheduled run missed
  because the computer was off is made soon after the next start.
- **Encrypted under the person's password**, which is what the backup engine
  does (`docs/specs/backup-envelope-key-wrapping.md`).

## Decisions

| # | Decision | Why |
|---|---|---|
| B1 | The backend writes backups; the shell copies finished files. | One backup engine. `BACKUP_ALLOWED_ROOTS` stays one folder, so no web page or device on the network can point backups at another place on the disk. |
| B2 | Only `.mzbe` files are copied. | The chosen folder may be a cloud. An account with no backup key yet gets an unencrypted file, which stays local, and the window says so and how to fix it. |
| B3 | The shell talks to the backend over the child process's own IPC channel (`backend/src/desktop-shell/`). | No endpoint exists for the network to reach, so there is no token to keep. The channel exists only when the parent process opened it. |
| B4 | The schedule is the deployment's one policy (`auto_backup_policy`). | Admin > Backups and the window show the same thing. |
| B5 | "Changed" is a digest of the rows a backup would hold (`computeBackupFingerprint`), sent to the shell with each complete backup and kept in its `backup-copies.json`, so the database needs no new column. | It sees every writer: pages, imports, bank sync, scheduled transactions. Rows Monize rewrites by itself (downloaded prices, balance snapshots, notifications) are left out, or every start would count as a change. |
| B6 | A copy is written under a temporary name, checked by digest, then renamed. | A sync program never uploads half a backup under a real name. |
| B7 | Old copies are removed only by the retention counts, per account folder, after a successful copy. A file missing locally is never a reason to delete its copy. | Losing the data folder must not empty the cloud. |
| B8 | An exit backup is skipped when nobody can answer it: a shutdown of the system, the installer's `--quit`, a signal. | Those give a program seconds. The schedule covers it. |

Out of scope: restoring from the window (Settings, Backup & Restore does it),
and off-site copies (S3, email), which scheduled backups keep sending and an
exit backup does not wait for.

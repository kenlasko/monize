/**
 * The Backups window's IPC, all of it. `backup-preload.ts` carries its own
 * copy of these names (a sandboxed preload cannot load this module);
 * `backup-preload.spec.ts` holds the copies equal.
 */
export const BACKUP_CHANNELS = {
  view: "monize-backup:view",
  chooseFolder: "monize-backup:choose-folder",
  removeFolder: "monize-backup:remove-folder",
  save: "monize-backup:save",
  backUpNow: "monize-backup:back-up-now",
  openFolder: "monize-backup:open-folder",
  later: "monize-backup:later",
  never: "monize-backup:never",
  changed: "monize-backup:changed",
} as const;

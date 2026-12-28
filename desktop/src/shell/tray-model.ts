import { TEXT } from "./strings";
import { UpdateState } from "./update-policy";

/**
 * The tray menu as data (plan section 6): `tray.ts` turns each item into an
 * Electron `MenuItem` and binds its id to a handler, through a `Record` over
 * the ids so an item without a handler fails the typecheck. The tray is
 * created once the stack is ready, so every item works; the updater's item
 * follows the update state and is rebuilt on every change of it.
 */

export const TRAY_ITEM_IDS = [
  "open",
  "open-in-browser",
  "lan-access",
  "lan-setup",
  "backups",
  "view-logs",
  "show-logs",
  "show-recovery-key",
  "export-recovery-key",
  "move-data-folder",
  "start-at-login",
  "check-for-updates",
  "quit",
] as const;
export type TrayItemId = (typeof TRAY_ITEM_IDS)[number];

export type TrayEntry =
  | {
      readonly type: "item";
      readonly id: TrayItemId;
      readonly label: string;
      readonly enabled: boolean;
      /** Present only on a checkbox item: whether it is ticked. */
      readonly checked?: boolean;
    }
  | { readonly type: "separator" };

/**
 * The launch-at-login item: `null` when it is not offered at all (see
 * `login-item.ts`), else whether the system will start Monize at sign-in.
 */
export type LoginItemState = { readonly enabled: boolean } | null;

/**
 * Local-network access: whether it is turned on (the checkbox), whether the
 * listener is serving now (which "Set up another device" needs), and whether
 * a change is under way (both items wait for it).
 */
export interface LanTrayState {
  readonly enabled: boolean;
  readonly running: boolean;
  readonly busy: boolean;
}

export interface TrayState {
  readonly update: UpdateState;
  readonly loginItem: LoginItemState;
  readonly lan: LanTrayState;
  /** A backup or its copy did not work: the item says so. */
  readonly backupsNeedAttention: boolean;
}

function item(id: TrayItemId, label: string, enabled: boolean): TrayEntry {
  return { type: "item", id, label, enabled };
}

const SEPARATOR: TrayEntry = { type: "separator" };

/**
 * The updater's item. Its one id means "check" or, once a download is ready,
 * "restart to update" (`UpdatePolicy.menuAction` decides), or "get it" where
 * the person installs updates by hand; it is disabled
 * while something is already running and when updates are off.
 */
export function updateItem(update: UpdateState): TrayEntry {
  const id = "check-for-updates";
  switch (update.kind) {
    case "disabled":
      return item(id, TEXT.trayCheckForUpdates, false);
    case "checking":
      return item(id, TEXT.trayCheckingForUpdates, false);
    case "downloading":
      return item(id, TEXT.trayDownloadingUpdate(update.percent), false);
    case "downloaded":
      return item(id, TEXT.trayRestartToUpdate(update.version), true);
    case "available":
      return item(id, TEXT.trayGetUpdate(update.version), true);
    case "installing":
      return item(id, TEXT.trayInstallingUpdate, false);
    case "idle":
    case "up-to-date":
    case "error":
      return item(id, TEXT.trayCheckForUpdates, true);
  }
}

/** The launch-at-login checkbox, or nothing where it is not offered. */
function loginEntries(loginItem: LoginItemState): readonly TrayEntry[] {
  return loginItem === null
    ? []
    : [
        {
          type: "item",
          id: "start-at-login",
          label: TEXT.trayStartAtLogin,
          enabled: true,
          checked: loginItem.enabled,
        },
      ];
}

/** The checkbox and the setup item (docs/future-plans/desktop-lan-access.md, L1, L6). */
function lanEntries(lan: LanTrayState): readonly TrayEntry[] {
  return [
    {
      type: "item",
      id: "lan-access",
      label: TEXT.lan.trayAccess,
      enabled: !lan.busy,
      checked: lan.enabled,
    },
    item("lan-setup", TEXT.lan.traySetup, lan.running && !lan.busy),
  ];
}

export function trayMenuModel(state: TrayState): readonly TrayEntry[] {
  return [
    item("open", TEXT.trayOpen, true),
    item("open-in-browser", TEXT.trayOpenInBrowser, true),
    SEPARATOR,
    ...lanEntries(state.lan),
    SEPARATOR,
    item(
      "backups",
      state.backupsNeedAttention ? TEXT.backup.trayAttention : TEXT.backup.tray,
      true,
    ),
    item("view-logs", TEXT.trayViewLogs, true),
    item("show-logs", TEXT.trayShowLogs, true),
    item("show-recovery-key", TEXT.trayShowRecoveryKey, true),
    item("export-recovery-key", TEXT.trayExportRecoveryKey, true),
    item("move-data-folder", TEXT.move.trayItem, true),
    SEPARATOR,
    ...loginEntries(state.loginItem),
    updateItem(state.update),
    SEPARATOR,
    item("quit", TEXT.trayQuit, true),
  ];
}

/**
 * The same menu offered inside the window: the window's "Monize" menu bar
 * entry and the popup the page's Help menu asks for
 * (`docs/frontend/shell-contract.md`, "The shell menu"). One model, so an item
 * added to the tray reaches the window too; only "Open Monize" is left out,
 * since the reader is already in it.
 */
export function windowMenuModel(state: TrayState): readonly TrayEntry[] {
  return trayMenuModel(state).filter(
    (entry) => entry.type !== "item" || entry.id !== "open",
  );
}

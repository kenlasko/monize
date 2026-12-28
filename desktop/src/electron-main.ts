import {
  app,
  BrowserWindow,
  dialog,
  powerMonitor,
  safeStorage,
  session,
  shell,
} from "electron";
import { existsSync } from "fs";
import { join, resolve } from "path";

import { AppPaths } from "./app-paths";
import {
  BackupFeature,
  createBackupFeature,
  findAnyBackup,
} from "./backup-feature";
import { BackupFiles } from "./backup-files";
import {
  confirmLanEnable,
  confirmMoveToApplications,
  openFolder,
  showAddressChanged,
  showFatalDialog,
  showLanFailed,
  showRecoveryKey,
} from "./dialogs";
import { createLanSetupWindow } from "./lan-setup";
import { createLogger } from "./logger";
import { createLogViewer } from "./log-viewer";
import { exportRecoveryKey } from "./recovery-export";
import {
  recordRecoveryKeySaved,
  remindToSaveRecoveryKey,
} from "./recovery-reminder";
import {
  confirmRepair,
  showRepaired,
  showRepairFailed,
  warnSyncedFolder,
} from "./repair-dialogs";
import { RECOVERY_REMINDER_FILE } from "./shell/recovery-reminder";
import {
  createNotificationBridge,
  NotificationBridgeHandle,
} from "./notifications";
import {
  createMoveFeature,
  refuseBlockedLaunch,
  resolveLaunch,
} from "./move-data";
import { LaunchPaths } from "./move/launch";
import { createRuntime, Runtime, stopLeftoverPostgres } from "./runtime";
import { APP_ID } from "./shell/app-id";
import { createShellController } from "./shell/controller";
import { DEEP_LINK_SCHEME } from "./shell/deep-link";
import { createExitBackup } from "./shell/exit-backup";
import { iconPathFor } from "./shell/icon";
import { runsFromTemporaryPlace } from "./shell/mac-app";
import {
  loginItemOffered,
  loginItemSettings,
  showSplashView,
  showWindowOnReady,
  startedAtLogin,
} from "./shell/login-item";
import {
  instanceData,
  launchRequestFrom,
  secondInstanceAction,
} from "./shell/launch-args";
import { createQuitGate } from "./shell/quit-gate";
import { quitExitCode, waitForOtherShellToExit } from "./shell/quit-wait";
import { effectiveSafeStorage } from "./shell/safe-storage";
import { frontWindow } from "./shell/front-window";
import { moveProgressView } from "./shell/move-view";
import { isPresentableError } from "./shell/splash-view";
import { APP_NAME, TEXT } from "./shell/strings";
import { createSplash } from "./splash";
import { UpdatePolicy } from "./shell/update-policy";
import { createTray, TrayHandle, TrayHandlers } from "./tray";
import { createWindowMenus, WindowMenusHandle } from "./window-menus";
import { LanTrayState, LoginItemState, TrayState } from "./shell/tray-model";
import { createUpdater } from "./updater";
import { systemClock } from "./supervisor/clock";
import {
  createMainWindow,
  installPermissionPolicy,
  showWindow,
} from "./window";

/**
 * The Electron main process: the twin of `scripts/dev-boot.mjs` with a window.
 * Order matters. The data folder is resolved first (`MONIZE_DATA_DIR`, else
 * the pointer a move wrote, else the default), because the single-instance
 * lock is keyed on it; the lock is taken before anything else is done (a
 * second shell would otherwise find the first one's PostgreSQL, take it for
 * an orphan and stop it); then the splash, the runtime, the boot, the window.
 * Quitting holds `before-quit` until `supervisor.stop()` has resolved, and an
 * update installs only after the same stop (`shell/update-policy.ts`). Either
 * one makes a backup first when the person asked for that
 * (`shell/exit-backup.ts`).
 */

/** `dist/` when built, so `desktop/` is one level up. */
const desktopRoot = resolve(__dirname, "..");
const launch = launchRequestFrom(process.argv);
const loginItemAvailable = (): boolean =>
  loginItemOffered({ platform: process.platform, isPackaged: app.isPackaged });

/** Read when the menu is built, so it shows what the system holds now. */
function loginItemState(): LoginItemState {
  if (!loginItemAvailable()) return null;
  return {
    enabled: app.getLoginItemSettings({
      args: [...loginItemSettings(true).args],
    }).openAtLogin,
  };
}

function toggleLoginItem(): void {
  const enabled = loginItemState()?.enabled ?? true;
  app.setLoginItemSettings({
    openAtLogin: !enabled,
    args: [...loginItemSettings(!enabled).args],
  });
}

/** No data folder means no lock to take and nothing to run: say why, exit. */
function exitWithPathError(error: unknown): void {
  void app.whenReady().then(() => {
    dialog.showErrorBox(
      TEXT.startupErrorTitle,
      error instanceof Error ? error.message : String(error),
    );
    app.exit(1);
  });
}

/**
 * `--quit` found a running shell and has asked it to stop. The installer and
 * the uninstaller run this before they touch the application's files, so it
 * returns only when that shell has gone (`shell/quit-wait.ts`).
 */
function exitWhenOtherShellHasGone(): void {
  void waitForOtherShellToExit({
    clock: systemClock,
    tryLock: () => app.requestSingleInstanceLock(instanceData(launch)),
  }).then((gone) => app.exit(quitExitCode(gone)));
}

/**
 * `--quit` with no shell running. A shell that was killed leaves its
 * PostgreSQL behind, still holding the files under the installation and the
 * data folder; it is shut down properly here rather than left for whoever
 * asked to terminate.
 */
function stopLeftoverThenExit(paths: AppPaths): void {
  if (!existsSync(paths.data.pgdata)) {
    app.exit(0);
    return;
  }
  const logger = createLogger({ logsDir: paths.data.logs, stdout: null });
  stopLeftoverPostgres(paths, logger)
    .then(
      () => 0,
      (error: unknown) => {
        logger.error(
          `--quit could not stop the database server: ${error instanceof Error ? error.message : String(error)}`,
        );
        return 1;
      },
    )
    .then((code) => {
      logger.close();
      app.exit(code);
    });
}

/**
 * What runs the backend and the frontend. On macOS that is the bundle's helper
 * program, the one Electron uses for its own child processes: the main
 * executable would put a second and a third Monize in the Dock.
 */
function childExecPath(): string {
  if (process.platform !== "darwin") return process.execPath;
  // Electron sets it and its own fork() uses it, but its types leave it out.
  const { helperExecPath } = process as { helperExecPath?: string };
  return helperExecPath ?? process.execPath;
}

/**
 * macOS, opened from the disk image: offers to move the application to the
 * Applications folder, which also replaces an older version there. Resolves
 * true when it has moved and Electron is about to open it from its new place.
 */
async function movedToApplications(): Promise<boolean> {
  if (
    process.platform !== "darwin" ||
    !app.isPackaged ||
    !runsFromTemporaryPlace(process.execPath) ||
    !(await confirmMoveToApplications())
  ) {
    return false;
  }
  try {
    return app.moveToApplicationsFolder();
  } catch (error) {
    dialog.showErrorBox(
      TEXT.moveToApplicationsFailed,
      TEXT.moveToApplicationsFailedMessage(
        error instanceof Error ? error.message : String(error),
      ),
    );
    return false;
  }
}

function main(): void {
  let located: LaunchPaths;
  try {
    located = resolveLaunch(desktopRoot);
  } catch (error) {
    // --quit is run by the installer, which nobody is watching: no dialog.
    if (launch.quit) app.exit(1);
    else exitWithPathError(error);
    return;
  }
  const { paths } = located;
  // A folder whose data was moved away, or a moved folder that is not
  // there, is not started on. --quit starts nothing, so it is let through.
  if (!launch.quit && refuseBlockedLaunch(located)) {
    return;
  }
  // Chromium's profile (the page's cookies included) lives with the app's
  // data, and Electron keys the single-instance lock on this folder, so one
  // data folder is one running shell.
  app.setPath("userData", join(paths.data.dataDir, "shell"));
  if (process.platform === "darwin") {
    // Names the keychain item safeStorage keeps its key in, which macOS shows
    // the person when it asks whether Monize may use it. Set before the
    // application is ready, when that item is opened.
    app.setName(APP_NAME);
  }
  if (process.platform === "win32") {
    // The id the installer's shortcuts carry, so Windows groups this window
    // under them and attributes its notifications to Monize.
    app.setAppUserModelId(APP_ID);
  }
  if (!app.requestSingleInstanceLock(instanceData(launch))) {
    if (launch.quit) {
      exitWhenOtherShellHasGone();
    } else {
      app.exit(0);
    }
    return;
  }
  if (launch.quit) {
    stopLeftoverThenExit(paths);
    return;
  }
  run(located);
}

function run(located: LaunchPaths): void {
  const { paths } = located;
  const iconPath = iconPathFor(paths.resourcesDir, process.platform);
  let mainWindow: BrowserWindow | null = null;
  // Never reset: every move that begins ends in a restart.
  let moving = false;
  const bringToFront = (): void => {
    const front = frontWindow({ mainWindowOpen: mainWindow !== null, moving });
    if (front === "main" && mainWindow !== null) showWindow(mainWindow);
    else splash.focus();
  };
  let tray: TrayHandle | null = null;
  let windowMenus: WindowMenusHandle | null = null;
  let updates: UpdatePolicy | null = null;
  let backups: BackupFeature | null = null;
  // Settled at launch: a login launch stays in the tray (shell/login-item.ts).
  const atLogin = startedAtLogin({
    argv: process.argv,
    wasOpenedAtLogin:
      loginItemAvailable() && app.getLoginItemSettings().wasOpenedAtLogin,
  });
  let notifications: NotificationBridgeHandle | null = null;
  // Set once the person has agreed to start on a new database.
  let repair: { backups: BackupFiles | null; aside: string | null } | null =
    null;

  const controller = createShellController({
    createRuntime: () =>
      createRuntime({
        paths,
        safeStorage: effectiveSafeStorage(safeStorage, process.platform),
        baseEnv: process.env,
        execPath: childExecPath(),
      }),
    reportStartupError: (error) => {
      // createRuntime closed its own logger; this one says why it gave up.
      const logger = createLogger({ logsDir: paths.data.logs, stdout: null });
      const detail = !(error instanceof Error)
        ? String(error)
        : isPresentableError(error)
          ? error.message
          : (error.stack ?? error.message);
      logger.error(`The shell could not start: ${detail}`);
      logger.close();
    },
    ui: {
      showSplash: (view) => {
        if (showSplashView({ startedAtLogin: atLogin, busy: view.busy })) {
          splash.show(view);
        }
      },
      openApp: (runtime, url) => {
        mainWindow = openApp(runtime, url);
        splash.close();
      },
      stackReady: (runtime) => {
        updates?.stackReady();
        // That may offer to delete the copy the last move left, which after a
        // repair can be the best copy of the data there is.
        if (repair === null) move.stackReady();
        // Local-network access fronts the frontend, so it starts only now.
        void runtime.lan.startIfEnabled();
      },
      bootFailed: () => move.bootFailed(),
      canGoBack: () => move.canGoBack(),
      confirmRepair: async (runtime) => {
        const { backups: folder } = runtime.paths.data;
        const found = await findAnyBackup(runtime.paths.data);
        const confirmed = await confirmRepair(found, folder);
        if (confirmed) repair = { backups: found, aside: null };
        return confirmed;
      },
      repairFailed: (runtime, message) => {
        runtime.logger.error(`Shell: the repair failed: ${message}`);
        void showRepairFailed(message);
      },
      // Shown with the window, by showNotices().
      repaired: (_runtime, aside) => {
        repair = { backups: repair?.backups ?? null, aside };
      },
      navigate: (url) => {
        if (mainWindow === null) return;
        if (!moving) void mainWindow.loadURL(url).catch(() => undefined);
        bringToFront();
      },
      focus: () => bringToFront(),
      addressChanged: (origin) => void showAddressChanged(origin, mainWindow),
      fatal: (runtime, failure) =>
        void showFatalDialog(failure, {
          parent: mainWindow,
          logsDir: runtime.paths.data.logs,
          logger: runtime.logger,
          quit: () => app.quit(),
        }),
    },
  });

  const splash = createSplash({
    htmlPath: join(__dirname, "splash", "splash.html"),
    preloadPath: join(__dirname, "splash-preload.js"),
    iconPath,
    onRetry: () => {
      if (exitBackup.active) exitBackup.retry();
      else void controller.retry();
    },
    onRepair: () => void controller.repair(),
    onQuit: () => {
      if (exitBackup.active) exitBackup.skip();
      else app.quit();
    },
  });

  const exitBackup = createExitBackup({
    service: () => backups?.service ?? null,
    ready: () => controller.runtime?.supervisor.status === "ready",
    show: (view) => splash.show(view),
    hide: () => splash.close(),
    clock: systemClock,
    log: (message) => controller.runtime?.logger.info(message),
  });
  /** Never rejects, as `controller.shutdown()` never does. */
  const backUpThenStop = async (): Promise<void> => {
    await exitBackup.run();
    void backups?.service.stop();
    await controller.shutdown();
  };

  const gate = createQuitGate({
    // A data folder being copied is abandoned first, so the process never
    // ends in the middle of a file.
    shutdown: () => move.cancelAndWait().then(backUpThenStop),
    exit: (code) => app.exit(code),
    onBegin: () => {
      controller.runtime?.logger.info("Shell: quitting; stopping the stack.");
      notifications?.stop();
      windowMenus?.stop();
      backups?.close();
      mainWindow?.hide();
    },
  });

  const move = createMoveFeature({
    launch: located,
    window: () => mainWindow,
    showProgress: (progress) => splash.show(moveProgressView(progress)),
    // Its settings file is in the folder that is about to be copied.
    stopStack: async () => {
      const idle = backups?.service.stop();
      await controller.shutdown();
      await idle;
    },
    isQuitting: () => gate.quitting,
    isUpdateBusy: () =>
      ["checking", "downloading", "installing"].includes(
        updates?.state.kind ?? "idle",
      ),
    beginMove: () => {
      moving = true;
      controller.runtime?.logger.info(
        "Shell: moving the data folder; stopping the stack first.",
      );
      backups?.close();
      mainWindow?.hide();
      tray?.tray.destroy();
      tray = null;
      windowMenus?.stop();
    },
    log: (line) => {
      const logger =
        controller.runtime?.logger ??
        createLogger({ logsDir: paths.data.logs, stdout: null });
      logger.info(line);
      if (logger !== controller.runtime?.logger) logger.close();
    },
  });

  function openApp(runtime: Runtime, url: string): BrowserWindow {
    const { logger, origin } = runtime;
    const reminderFile = join(
      runtime.paths.data.dataDir,
      RECOVERY_REMINDER_FILE,
    );
    const keySaved = (saved: boolean): void => {
      if (saved) void recordRecoveryKeySaved(reminderFile, logger);
    };
    installPermissionPolicy(session.defaultSession, origin, logger);
    const window = createMainWindow({
      origin,
      url,
      preloadPath: join(__dirname, "preload.js"),
      version: app.getVersion(),
      iconPath,
      logger,
      isQuitting: () => gate.quitting,
      trayAvailable: () => tray !== null,
      showOnReady: () => {
        const show =
          repair !== null ||
          showWindowOnReady({
            startedAtLogin: atLogin,
            trayAvailable: tray !== null,
          });
        if (!show)
          logger.info("Shell: started at sign-in; staying in the tray.");
        return show;
      },
    });
    const updater = createUpdater({
      logger,
      logsDir: runtime.paths.data.logs,
      window: () => mainWindow,
      stopStack: backUpThenStop,
      isQuitting: () => gate.quitting,
      quit: () => app.quit(),
      beginInstall: () => {
        logger.info("Shell: installing an update; stopping the stack first.");
        backups?.close();
        mainWindow?.hide();
      },
    });
    updates = updater;
    const logViewer = createLogViewer({
      htmlPath: join(__dirname, "log-viewer", "log-viewer.html"),
      preloadPath: join(__dirname, "log-viewer-preload.js"),
      iconPath,
      logsDir: runtime.paths.data.logs,
      logger,
    });
    notifications = createNotificationBridge({
      origin,
      logger,
      contents: () => (window.isDestroyed() ? null : window.webContents),
      // An app-origin URL: notificationUrl() resolves the row's link through
      // the navigation policy and falls back to the home page.
      open: (url) => {
        void window.loadURL(url).catch(() => undefined);
        showWindow(window);
      },
      show: () => showWindow(window),
    });
    const { lan } = runtime;
    const lanSetup = createLanSetupWindow({
      htmlPath: join(__dirname, "lan-setup", "lan-setup.html"),
      preloadPath: join(__dirname, "lan-setup-preload.js"),
      iconPath,
      lan,
      documentsDir: app.getPath("documents"),
      logger,
    });
    const backupFeature = createBackupFeature({
      runtime,
      distDir: __dirname,
      iconPath,
      onAttention: () => refreshMenus(menuState()),
    });
    backups = backupFeature;
    let lanBusy = false;
    const lanState = (): LanTrayState => ({
      enabled: lan.enabled,
      running: lan.status.kind === "on",
      busy: lanBusy || lan.status.kind === "starting",
    });
    const menuState = (update = updater.state): TrayState => ({
      update,
      loginItem: loginItemState(),
      lan: lanState(),
      backupsNeedAttention: backupFeature.needsAttention,
    });
    const refreshMenus = (state: TrayState): void => {
      tray?.setState(state);
      windowMenus?.setState(state);
    };
    lan.onChange(() => refreshMenus(menuState()));
    // The checkbox: off at once; on only after the dialog that says what it
    // means, then straight into setting up the first device.
    const toggleLan = async (): Promise<void> => {
      if (lanBusy) return;
      if (!lan.enabled && !(await confirmLanEnable(window))) {
        refreshMenus(menuState());
        return;
      }
      lanBusy = true;
      refreshMenus(menuState());
      try {
        if (lan.enabled) {
          await lan.disable();
        } else {
          await lan.enable();
          lanSetup.show();
        }
      } catch (error) {
        const message = error instanceof Error ? error.message : String(error);
        logger.warn(`LAN: the change failed (${message}).`);
        await showLanFailed(message, window);
      } finally {
        lanBusy = false;
        refreshMenus(menuState());
      }
    };
    // One set of handlers for the tray, the window's menu bar and the popup
    // the page's Help menu asks for (window-menus.ts).
    const handlers: TrayHandlers = {
      open: () => showWindow(window),
      "open-in-browser": () => void shell.openExternal(origin),
      "lan-access": () => void toggleLan(),
      "lan-setup": () => lanSetup.show(),
      backups: () => backupFeature.show(),
      "view-logs": () => logViewer.show(),
      "show-logs": () => void openFolder(runtime.paths.data.logs, logger),
      "show-recovery-key": () =>
        void showRecoveryKey(
          runtime.bootstrap.secrets.encryptionKey,
          window,
        ).then(keySaved),
      "export-recovery-key": () =>
        void exportRecoveryKey({
          key: runtime.bootstrap.secrets.encryptionKey,
          version: app.getVersion(),
          documentsDir: app.getPath("documents"),
          parent: window,
          logger,
        }).then(keySaved),
      "start-at-login": () => {
        toggleLoginItem();
        refreshMenus(menuState());
      },
      "move-data-folder": () => move.start(),
      "check-for-updates": () => updater.menuAction(),
      quit: () => app.quit(),
    };
    tray = createTray({ iconPath, state: menuState(), logger, handlers });
    windowMenus?.stop();
    windowMenus = createWindowMenus({
      origin,
      logger,
      window,
      state: menuState(),
      handlers,
    });
    updater.onChange((update) => refreshMenus(menuState(update)));
    // The first time the window appears in this launch (later, for a launch
    // at sign-in that starts in the tray), until the key has been saved.
    // One after the other: each is a question of its own.
    const showNotices = async (): Promise<void> => {
      if (repair !== null && repair.aside !== null) {
        await showRepaired(
          window,
          repair.backups,
          repair.aside,
          runtime.bootstrap.config.lan?.enabled ?? false,
        );
      }
      await remindToSaveRecoveryKey({
        file: reminderFile,
        key: runtime.bootstrap.secrets.encryptionKey,
        version: app.getVersion(),
        documentsDir: app.getPath("documents"),
        parent: window,
        logger,
      });
      const { synced } = runtime;
      const { dataDir } = runtime.paths.data;
      if (
        synced?.certain === true &&
        move.movable &&
        !gate.quitting &&
        (await warnSyncedFolder(window, dataDir, synced.service))
      ) {
        move.start();
        return;
      }
      // Not on top of a repair, which has just asked for the opposite: to
      // bring a backup back.
      if (repair === null && !gate.quitting) backupFeature.prompt();
    };
    window.once("show", () => {
      void showNotices().catch((error: unknown) =>
        logger.warn(`Shell: a notice could not be shown: ${String(error)}`),
      );
    });
    return window;
  }

  app.on("before-quit", (event) => gate.beforeQuit(event));
  app.on("window-all-closed", () => app.quit());
  app.on("second-instance", (_event, argv, _cwd, data) => {
    const action = secondInstanceAction(argv, data);
    if (action.kind === "quit") {
      // A waiting --quit repeats its request until this shell has gone.
      if (!gate.quitting) {
        controller.runtime?.logger.info("Shell: another launch asked to quit.");
      }
      // The installer or the uninstaller, which waits a limited time.
      exitBackup.unattended();
      app.quit();
    } else if (action.kind === "deep-link") {
      controller.deepLink(action.raw);
    } else {
      controller.runtime?.logger.info("Shell: a second launch; focusing.");
      bringToFront();
    }
  });
  // macOS: the Dock icon, or the application opened again while it runs.
  app.on("activate", () => {
    if (!gate.quitting) bringToFront();
  });
  app.on("open-url", (event, url) => {
    event.preventDefault();
    controller.deepLink(url);
  });
  app.on("web-contents-created", (_event, contents) => {
    contents.on("will-attach-webview", (event) => event.preventDefault());
  });
  for (const signal of ["SIGINT", "SIGTERM"] as const) {
    process.on(signal, () => {
      exitBackup.unattended();
      app.quit();
    });
  }
  if (launch.deepLink !== null) controller.deepLink(launch.deepLink);

  void app.whenReady().then(async () => {
    if (await movedToApplications()) return;
    powerMonitor.on("resume", () => backups?.service.resumed());
    // The system is shutting down and gives a program seconds, not minutes.
    powerMonitor.on("shutdown", () => exitBackup.unattended());
    // On Windows nothing else registers the scheme (the uninstaller removes
    // it). From a development run it would point the operating system at a
    // checkout, so only a packaged app registers.
    const registered =
      app.isPackaged && app.setAsDefaultProtocolClient(DEEP_LINK_SCHEME);
    // A move that was interrupted is settled before anything starts.
    await move.recover();
    await controller.boot();
    controller.runtime?.logger.info(
      registered
        ? `Shell: ${DEEP_LINK_SCHEME}:// links open this app.`
        : `Shell: ${DEEP_LINK_SCHEME}:// is not registered (${app.isPackaged ? "the system refused" : "development run"}).`,
    );
  });
}

main();

/**
 * What the shell calls the computer it runs on. Windows' words are also used
 * for a development run on Linux, which nobody but a developer sees.
 */
export interface SystemWords {
  readonly system: string;
  readonly account: string;
  readonly computer: string;
  /** Where the Monize icon is, and the menu behind it. */
  readonly trayIcon: string;
  readonly trayMenu: string;
}

const WINDOWS: SystemWords = {
  system: "Windows",
  account: "Windows account",
  computer: "this PC",
  trayIcon: "the Monize icon in the system tray",
  trayMenu: "the tray menu",
};

const MAC: SystemWords = {
  system: "macOS",
  account: "Mac user account",
  computer: "this Mac",
  trayIcon: "the Monize icon in the menu bar",
  trayMenu: "the menu behind the Monize icon in the menu bar",
};

export function systemWords(platform: NodeJS.Platform): SystemWords {
  return platform === "darwin" ? MAC : WINDOWS;
}

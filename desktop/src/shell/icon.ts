import { posix, win32 } from "path";

/**
 * Which image the window, the splash and the tray show. Both files are
 * extraResources, outside the asar, because Windows loads an `.ico` from a
 * real file.
 *
 * - Windows: `shell/icon.ico`, staged from `desktop/build/icon.ico` (the
 *   installer's and the executable's icon too). It carries every size from
 *   16 to 256 pixels and Windows picks the one that fits the display scale,
 *   so the tray shows it as it is.
 * - macOS: the menu bar's own kind of image, one colour and transparency.
 *   Electron takes the `Template` in its name to mean "recolour it for the
 *   bar", and finds the Retina one beside it by `@2x`. The windows have no icon
 *   there; the Dock shows the application's.
 * - Elsewhere (development on Linux): the web manifest's PNG, scaled down
 *   for the tray.
 */

export const WINDOWS_ICON = ["shell", "icon.ico"] as const;
export const MENU_BAR_ICON = ["shell", "monizeTemplate.png"] as const;
const PNG_ICON = ["frontend", "public", "icons", "icon-192x192.png"] as const;
const TRAY_PNG_SIZE = 16;

export function iconPathFor(
  resourcesDir: string,
  platform: NodeJS.Platform,
): string {
  if (platform === "win32") {
    return win32.join(resourcesDir, ...WINDOWS_ICON);
  }
  return posix.join(
    resourcesDir,
    ...(platform === "darwin" ? MENU_BAR_ICON : PNG_ICON),
  );
}

/**
 * The edge the tray image is scaled to, or null to hand the image over
 * untouched: scaling an `.ico` or the menu bar's pair would freeze one size and
 * discard the rest.
 */
export function trayResizeFor(iconPath: string): number | null {
  return /(\.ico|Template\.png)$/i.test(iconPath) ? null : TRAY_PNG_SIZE;
}

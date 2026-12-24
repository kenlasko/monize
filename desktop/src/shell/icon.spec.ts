import { existsSync, readFileSync } from "fs";
import { join } from "path";

import {
  iconPathFor,
  MENU_BAR_ICON,
  trayResizeFor,
  WINDOWS_ICON,
} from "./icon";

describe("iconPathFor", () => {
  it("is the staged multi-size icon on Windows", () => {
    expect(iconPathFor("C:\\Monize\\resources", "win32")).toBe(
      "C:\\Monize\\resources\\shell\\icon.ico",
    );
  });

  it("is the web manifest's PNG elsewhere", () => {
    expect(iconPathFor("/opt/monize/resources", "linux")).toBe(
      "/opt/monize/resources/frontend/public/icons/icon-192x192.png",
    );
  });

  it("is the menu bar image on macOS", () => {
    const resources = "/Applications/Monize.app/Contents/Resources";
    expect(iconPathFor(resources, "darwin")).toBe(
      `${resources}/shell/monizeTemplate.png`,
    );
  });

  it("names files the staging manifest puts there, for that system", () => {
    const manifest = JSON.parse(
      readFileSync(
        join(__dirname, "..", "..", "staging-manifest.json"),
        "utf8",
      ),
    ) as { entries: { from: string; to: string; platform?: string }[] };
    const menuBar = MENU_BAR_ICON.join("/");
    for (const [to, platform] of [
      [WINDOWS_ICON.join("/"), "win32"],
      [menuBar, "darwin"],
      // Electron looks for the Retina image under this name by itself.
      [menuBar.replace(".png", "@2x.png"), "darwin"],
    ]) {
      const entry = manifest.entries.find((candidate) => candidate.to === to);
      const from = to.replace("shell/", "build/");
      expect(entry).toMatchObject({ from: `desktop/${from}`, platform });
      expect(existsSync(join(__dirname, "..", "..", from))).toBe(true);
    }
  });
});

describe("trayResizeFor", () => {
  it("leaves an .ico and the menu bar image whole and scales anything else to the tray size", () => {
    expect(trayResizeFor("C:\\x\\shell\\ICON.ICO")).toBeNull();
    expect(trayResizeFor(`/x/${MENU_BAR_ICON.join("/")}`)).toBeNull();
    expect(trayResizeFor("/x/icon-192x192.png")).toBe(16);
  });
});

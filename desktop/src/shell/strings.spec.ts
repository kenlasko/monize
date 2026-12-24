import { textFor } from "./strings";

/**
 * Every sentence in the table, with each function given a stand-in. A list of
 * named systems is left out: the steps for the other devices on the network,
 * whose reader may own any of them.
 */
function sentences(value: unknown): string[] {
  if (Array.isArray(value) && value.some((item) => item?.name === "Windows")) {
    return [];
  }
  if (typeof value === "string") return [value];
  if (typeof value === "function") {
    return sentences((value as (...given: unknown[]) => unknown)("1", "2"));
  }
  if (typeof value === "object" && value !== null) {
    return Object.values(value).flatMap(sentences);
  }
  return [];
}

describe("textFor", () => {
  it("never tells a Mac's owner about Windows", () => {
    const all = sentences(textFor("darwin"));
    expect(all.length).toBeGreaterThan(80);
    expect(
      all.filter((text) =>
        /Windows|\bPC\b|system tray|the tray|Explorer|\.exe|taskbar/i.test(
          text,
        ),
      ),
    ).toEqual([]);
  });

  it("never tells a Windows user about the Mac, but for the Mac's own offers", () => {
    const { ...windows } = textFor("win32") as Record<string, unknown>;
    for (const key of Object.keys(windows)) {
      if (/^(updateAvailable|moveToApplications)/.test(key)) {
        delete windows[key];
      }
    }
    expect(
      sentences(windows).filter((text) =>
        /macOS|\bMac\b|menu bar|keychain|Finder|Applications folder/i.test(
          text,
        ),
      ),
    ).toEqual([]);
  });
});

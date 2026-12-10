import { buildDefaultPreferences } from "./user-preference.factory";
import { DEFAULT_LOCALE } from "../i18n/config";

describe("buildDefaultPreferences", () => {
  it("sets the userId and the provided language", () => {
    const prefs = buildDefaultPreferences("user-1", "pl");
    expect(prefs.userId).toBe("user-1");
    expect(prefs.language).toBe("pl");
  });

  it("defaults language to DEFAULT_LOCALE when omitted", () => {
    const prefs = buildDefaultPreferences("user-1");
    expect(prefs.language).toBe(DEFAULT_LOCALE);
  });

  it("uses browser/system sentinels for locale-dependent display settings", () => {
    const prefs = buildDefaultPreferences("user-1", "en");
    expect(prefs.dateFormat).toBe("DD/MM/YYYY");
    expect(prefs.numberFormat).toBe("browser");
    expect(prefs.timezone).toBe("browser");
    expect(prefs.theme).toBe("system");
  });

  it("applies the standard non-locale defaults", () => {
    const prefs = buildDefaultPreferences("user-1");
    expect(prefs.defaultCurrency).toBe("AUD");
    expect(prefs.notificationEmail).toBe(true);
    expect(prefs).not.toHaveProperty("notificationBrowser");
    expect(prefs.twoFactorEnabled).toBe(false);
    expect(prefs.gettingStartedDismissed).toBe(false);
    expect(prefs.favouriteReportIds).toEqual([]);
  });

  it("starts a new account caught up to the running version (no What's New popup)", () => {
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    const { version } = require("../../package.json") as { version: string };
    const prefs = buildDefaultPreferences("user-1");
    expect(prefs.showWhatsNew).toBe(true);
    expect(prefs.lastSeenVersion).toBe(version);
  });
});

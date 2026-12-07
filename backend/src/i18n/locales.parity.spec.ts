import { readdirSync } from "fs";
import { join } from "path";
import { SUPPORTED_LOCALE_CODES } from "./config";

/**
 * monizeAUD is English only. The backend ships the `en` source catalogues and
 * the generated `xx` pseudo-locale (covered by pseudo-locale.spec.ts and
 * `npm run i18n:check`); every other language was removed so that no change
 * needs translating. This guard fails if a language folder is added back.
 */

const localesDir = join(__dirname, "locales");

describe("backend locales (English only)", () => {
  it("ships only the en catalogues and the xx pseudo-locale", () => {
    const folders = readdirSync(localesDir, { withFileTypes: true })
      .filter((d) => d.isDirectory())
      .map((d) => d.name)
      .sort();
    expect(folders).toEqual(["en", "xx"]);
  });

  it("lists exactly those locales as supported", () => {
    expect([...SUPPORTED_LOCALE_CODES].sort()).toEqual(["en", "xx"]);
  });
});

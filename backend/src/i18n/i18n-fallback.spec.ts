import { Test, TestingModule } from "@nestjs/testing";
import { I18nService } from "nestjs-i18n";
import { tr, withTranslationLocale } from "./translate";
import { I18nModule } from "./i18n.module";

/**
 * Boots the real I18nModule and verifies the English-only catalogue: monizeAUD
 * ships `en` (Australian/Commonwealth spelling) and the generated `xx`
 * pseudo-locale, and every other language tag -- the removed regional English
 * variants and the removed translations alike -- falls back to `en` via
 * `fallbackLanguage`.
 */
describe("i18n English-only fallback (real catalogue)", () => {
  let i18n: I18nService;
  let moduleRef: TestingModule;

  const KEY = "errors.accounts.useFavouriteUpdateEndpoint";
  const ENGLISH = "Use the account update endpoint to change favourites";

  beforeAll(async () => {
    moduleRef = await Test.createTestingModule({
      imports: [I18nModule],
    }).compile();
    i18n = moduleRef.get<I18nService>(I18nService);
  });

  afterAll(async () => {
    await moduleRef.close();
  });

  it("isolates concurrent background locales and restores the fallback after the job", async () => {
    const read = (lang: string) =>
      withTranslationLocale(i18n, lang, async () => {
        await Promise.resolve();
        return tr(KEY, "fallback");
      });
    expect(await Promise.all([read("en"), read("xx")])).toEqual([
      ENGLISH,
      `[XX-${ENGLISH}-XX]`,
    ]);
    expect(tr(KEY, "fallback")).toBe("fallback");
    expect(
      withTranslationLocale(i18n, "en", () => tr("missing.key", "fallback")),
    ).toBe("fallback");
  });

  it("serves the Commonwealth spelling for en", () => {
    expect(i18n.translate(KEY, { lang: "en" })).toBe(ENGLISH);
  });

  it.each(["en-US", "en-GB", "en-CA", "fr", "pl", "pt-BR"])(
    "falls back to en for %s, which ships no catalogue",
    (lang) => {
      expect(i18n.translate(KEY, { lang })).toBe(ENGLISH);
    },
  );
});

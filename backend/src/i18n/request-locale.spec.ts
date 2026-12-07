import { I18nContext } from "nestjs-i18n";
import { currentRequestLocale } from "./request-locale";
import { DEFAULT_LOCALE } from "./config";

describe("currentRequestLocale", () => {
  afterEach(() => {
    jest.restoreAllMocks();
  });

  it("returns DEFAULT_LOCALE outside a request context", () => {
    jest.spyOn(I18nContext, "current").mockReturnValue(undefined as never);
    expect(currentRequestLocale()).toBe(DEFAULT_LOCALE);
  });

  it("returns the resolved locale when it is a supported language", () => {
    jest.spyOn(I18nContext, "current").mockReturnValue({ lang: "en" } as never);
    expect(currentRequestLocale()).toBe("en");
  });

  it("preserves a supported region-tagged locale", () => {
    jest
      .spyOn(I18nContext, "current")
      .mockReturnValue({ lang: "en-US" } as never);
    expect(currentRequestLocale()).toBe("en-US");
  });

  it.each(["pl", "pt-BR"])(
    "answers English for %s, which no longer ships (English only)",
    (lang) => {
      jest.spyOn(I18nContext, "current").mockReturnValue({ lang } as never);
      expect(currentRequestLocale()).toBe(DEFAULT_LOCALE);
    },
  );

  it("never persists the xx pseudo-locale", () => {
    jest.spyOn(I18nContext, "current").mockReturnValue({ lang: "xx" } as never);
    expect(currentRequestLocale()).toBe(DEFAULT_LOCALE);
  });

  it("falls back to DEFAULT_LOCALE for an unsupported locale", () => {
    jest.spyOn(I18nContext, "current").mockReturnValue({ lang: "zz" } as never);
    expect(currentRequestLocale()).toBe(DEFAULT_LOCALE);
  });
});

import { existsSync, readdirSync, readFileSync } from "fs";
import { join } from "path";
import { I18nContext } from "nestjs-i18n";
import {
  brokerageSuffix,
  cashSuffix,
  stripBrokerageSuffix,
  stripPairSuffix,
} from "./account-name.util";
import { AccountSubType } from "./entities/account.entity";
import { PAIR_SUFFIX_WORDS } from "./pair-suffix-words";

describe("account-name.util", () => {
  afterEach(() => {
    jest.restoreAllMocks();
  });

  const mockLocale = (map: Record<string, string>) => {
    jest.spyOn(I18nContext, "current").mockReturnValue({
      t: (key: string) => map[key] ?? key,
    } as never);
  };

  describe("cashSuffix / brokerageSuffix", () => {
    it("falls back to English outside a request context", () => {
      jest.spyOn(I18nContext, "current").mockReturnValue(undefined as never);
      expect(cashSuffix()).toBe("Cash");
      expect(brokerageSuffix()).toBe("Brokerage");
    });

    it("returns the localized words inside a request context", () => {
      mockLocale({
        "common.accountSuffix.cash": "Bargeld",
        "common.accountSuffix.brokerage": "Depot",
      });
      expect(cashSuffix()).toBe("Bargeld");
      expect(brokerageSuffix()).toBe("Depot");
    });
  });

  describe("stripBrokerageSuffix", () => {
    it("strips the English suffix", () => {
      jest.spyOn(I18nContext, "current").mockReturnValue(undefined as never);
      expect(stripBrokerageSuffix("TFSA - Brokerage")).toBe("TFSA");
    });

    it("strips the localized suffix", () => {
      mockLocale({ "common.accountSuffix.brokerage": "Depot" });
      expect(stripBrokerageSuffix("Depotkonto - Depot")).toBe("Depotkonto");
    });

    it("still strips the English suffix when the locale differs", () => {
      mockLocale({ "common.accountSuffix.brokerage": "Depot" });
      expect(stripBrokerageSuffix("TFSA - Brokerage")).toBe("TFSA");
    });

    it("leaves names without a brokerage suffix untouched", () => {
      jest.spyOn(I18nContext, "current").mockReturnValue(undefined as never);
      expect(stripBrokerageSuffix("Chequing")).toBe("Chequing");
      expect(stripBrokerageSuffix("Brokerage - Reserve")).toBe(
        "Brokerage - Reserve",
      );
    });

    // #3501: pt-BR reworded "Corretagem", and the stored names kept it.
    it("strips an earlier translation and another language's word off a brokerage half", () => {
      mockLocale({ "common.accountSuffix.brokerage": "Conta de investimento" });
      const half = AccountSubType.INVESTMENT_BROKERAGE;
      expect(stripBrokerageSuffix("TFSA - Corretagem", half)).toBe("TFSA");
      expect(stripBrokerageSuffix("TFSA - Depot", half)).toBe("TFSA");
      expect(stripBrokerageSuffix("TFSA - Conta de investimento", half)).toBe(
        "TFSA",
      );
    });

    it("keeps another language's word on an account that is no pair half", () => {
      jest.spyOn(I18nContext, "current").mockReturnValue(undefined as never);
      expect(stripBrokerageSuffix("Comdirect - Depot", null)).toBe(
        "Comdirect - Depot",
      );
      expect(stripBrokerageSuffix("Comdirect - Depot")).toBe(
        "Comdirect - Depot",
      );
    });
  });

  describe("stripPairSuffix", () => {
    beforeEach(() => {
      jest.spyOn(I18nContext, "current").mockReturnValue(undefined as never);
    });

    it("reduces a stored name sent back, whichever language wrote it", () => {
      const stored = ["TFSA - Corretagem", "TFSA - Dinheiro"];
      expect(stripPairSuffix("TFSA - Corretagem", stored)).toBe("TFSA");
      expect(stripPairSuffix("TFSA - Dinheiro", stored)).toBe("TFSA");
    });

    // The edit form resends the base on every save, so an unrelated edit must
    // not shorten a name the user ended in a suffix word.
    it.each([
      ["Comdirect - Depot", "Comdirect - Depot - Brokerage"],
      ["Comdirect - Depot", "Comdirect - Depot - Depot"],
      ["Vacation - Cash", "Vacation - Cash - Cash"],
    ])("keeps the base %s of the stored %s", (base, stored) => {
      expect(stripPairSuffix(base, [stored])).toBe(base);
    });

    it("removes the English words from a new name, and no other language's", () => {
      const stored = ["TFSA - Depot", "TFSA - Bargeld"];
      expect(stripPairSuffix("RRSP - Brokerage", stored)).toBe("RRSP");
      expect(stripPairSuffix("Comdirect - Depot", stored)).toBe(
        "Comdirect - Depot",
      );
    });
  });

  // A catalog may reword its suffix freely, provided the new word joins the
  // append-only list: accounts are stored under it from that release on.
  describe("the accountSuffix words of every catalog", () => {
    const localesDir = join(__dirname, "..", "i18n", "locales");
    // `xx` is the generated pseudo-locale; it never ships in production.
    const catalogs = readdirSync(localesDir)
      .filter((locale) => locale !== "xx")
      .map((locale) => [locale, join(localesDir, locale, "common.json")])
      .filter(([, file]) => existsSync(file));

    it.each(catalogs)("%s: are on the append-only list", (_locale, file) => {
      const { accountSuffix } = JSON.parse(readFileSync(file, "utf8")) as {
        accountSuffix?: { cash?: string; brokerage?: string };
      };
      for (const half of ["cash", "brokerage"] as const) {
        const word = accountSuffix?.[half];
        // A regional variant inherits the word from its base.
        if (word !== undefined) {
          expect(PAIR_SUFFIX_WORDS[half]).toContain(word);
        }
      }
    });
  });
});

import { describe, it, expect } from "vitest";
import { loadMessages } from "./messages";

/**
 * monizeAUD ships English only. Every language tag the app once offered -- the
 * regional English variants and the full translations alike -- has no catalog
 * of its own any more, so loading it must yield the English catalogs rather
 * than raw keys.
 */
describe("loadMessages (English only)", () => {
  it.each(["en-US", "en-CA", "en-GB", "fr", "pt-BR"])(
    "loads the English catalogs for %s",
    async (locale) => {
      const [en, other] = await Promise.all([
        loadMessages("en"),
        loadMessages(locale),
      ]);
      expect(other).toEqual(en);
    },
  );

  it("keeps the Commonwealth spelling of the en catalogs", async () => {
    const en = await loadMessages("en");
    const common = en.common as { accountTypes: { CHEQUING: string } };
    expect(common.accountTypes.CHEQUING).toBe("Chequing");
  });
});

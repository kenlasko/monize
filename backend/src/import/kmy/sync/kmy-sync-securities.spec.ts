import type { MnyParsedFile } from "../../mny/mny-parser.service";
import type { MappedInvestmentTransaction } from "../../mny/model/mny-import-model";
import { SyncRoute, fakeSyncManager } from "../__fixtures__/kmy-sync-manager";
import {
  MappedSecurityRow,
  mappedCurrencyWarnings,
  readMappedSecurities,
} from "./kmy-sync-securities";

const HELD_IN_EUR: ReadonlyMap<number, MappedSecurityRow> = new Map([
  [1, { id: "sec-1", symbol: "EXC-R", currencyCode: "EUR" }],
]);

/** A file whose one security (handle 1) is in USD, with a price on one day. */
function file(importPrices = true): MnyParsedFile {
  return {
    options: { importPrices },
    securities: {
      securities: [
        { handle: 1, symbol: "EXC", currencyCode: "USD" },
        { handle: 2, symbol: "NEW", currencyCode: "USD" },
      ],
    },
    rawPrices: [
      { handle: 1, security: 1, date: "2024-02-10", price: 50 },
      { handle: 2, security: 2, date: "2024-02-11", price: 60 },
    ],
  } as unknown as MnyParsedFile;
}

const TRADE = { securityHandle: 1 } as MappedInvestmentTransaction;

const STORED_PRICE: SyncRoute = {
  match: "FROM security_prices",
  rows: [{ security_id: "sec-1", price_date: "2024-02-10" }],
};

const WARNING = {
  code: "kmySyncSecurityCurrencyDiffers",
  subject: "EXC-R (Monize: EUR, KMyMoney: USD)",
};

describe("readMappedSecurities", () => {
  it("reads the stored symbol and currency of the user's own rows, and skips one that is gone", async () => {
    const fake = fakeSyncManager([
      {
        match: "FROM securities",
        rows: [{ id: "sec-1", symbol: "EXC-R", currency_code: "EUR" }],
      },
    ]);
    expect(
      await readMappedSecurities(
        fake.manager,
        "user-1",
        new Map([
          [1, "sec-1"],
          [2, "sec-gone"],
        ]),
      ),
    ).toEqual(HELD_IN_EUR);
    expect(fake.calls[0].params).toEqual([["sec-1", "sec-gone"], "user-1"]);
  });

  it("asks nothing when no security is mapped", async () => {
    const fake = fakeSyncManager();
    expect(
      (await readMappedSecurities(fake.manager, "user-1", new Map())).size,
    ).toBe(0);
    expect(fake.calls).toHaveLength(0);
  });
});

describe("mappedCurrencyWarnings", () => {
  it("names the security and both currencies when a new trade lands on it", async () => {
    const { manager } = fakeSyncManager([STORED_PRICE]);
    expect(
      await mappedCurrencyWarnings(manager, file(), HELD_IN_EUR, [TRADE]),
    ).toEqual([WARNING]);
  });

  it("warns for a price on a day Monize has none, with no new trade", async () => {
    const { manager } = fakeSyncManager();
    expect(
      await mappedCurrencyWarnings(manager, file(), HELD_IN_EUR, []),
    ).toEqual([WARNING]);
  });

  it("says nothing when the sync adds nothing to the security", async () => {
    const { manager } = fakeSyncManager([STORED_PRICE]);
    expect(
      await mappedCurrencyWarnings(manager, file(), HELD_IN_EUR, []),
    ).toEqual([]);
  });

  it("does not count prices the import leaves out", async () => {
    const { manager } = fakeSyncManager();
    expect(
      await mappedCurrencyWarnings(manager, file(false), HELD_IN_EUR, []),
    ).toEqual([]);
  });

  it("says nothing, and reads no prices, when the currencies agree", async () => {
    const fake = fakeSyncManager();
    expect(
      await mappedCurrencyWarnings(
        fake.manager,
        file(),
        new Map([[1, { id: "sec-1", symbol: "EXC", currencyCode: "USD" }]]),
        [TRADE],
      ),
    ).toEqual([]);
    expect(fake.calls).toHaveLength(0);
  });
});

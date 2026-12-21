import { Security } from "../../securities/entities/security.entity";
import {
  WEALTHSIMPLE_BUY_BODY,
  WEALTHSIMPLE_RRSP_ACCOUNT_ID,
  WEALTHSIMPLE_TRADE_DEFINITION,
} from "../parsing/fixtures/wealthsimple-trade";
import { normalizeReceiptLines } from "../parsing/receipt-lines";
import type { ReceiptTradeDefinition } from "../parsing/receipt-parser.types";
import { readTradeEmail } from "./trade-reading";

const USER = "user-1";
const RRSP_USD = "33333333-3333-4333-8333-333333333333";
const byCurrency: ReceiptTradeDefinition = {
  ...(WEALTHSIMPLE_TRADE_DEFINITION.trade as ReceiptTradeDefinition),
  accountRules: [
    { match: "RRSP", currency: "USD", accountId: RRSP_USD },
    { match: "RRSP", currency: "CAD", accountId: WEALTHSIMPLE_RRSP_ACCOUNT_ID },
  ],
};

/** A manager whose securities lookup returns the listings of `currencies`, one per currency. */
function managerListing(currencies: string[]) {
  const builder = {
    where: jest.fn().mockReturnThis(),
    andWhere: jest.fn().mockReturnThis(),
    orderBy: jest.fn().mockReturnThis(),
    take: jest.fn().mockReturnThis(),
    getMany: jest.fn(async () =>
      currencies.map((code, i) =>
        Object.assign(new Security(), {
          id: `sec-${i}`,
          symbol: i === 0 ? "XCNS" : `XCNS.${i}`,
          currencyCode: code,
        }),
      ),
    ),
  };
  const repository = { createQueryBuilder: jest.fn(() => builder) };
  return {
    manager: { getRepository: jest.fn(() => repository) },
    builder,
  };
}

const read = (
  definition: ReceiptTradeDefinition,
  manager: unknown,
  forwarder: string | null = null,
) =>
  readTradeEmail(
    manager as never,
    USER,
    definition,
    normalizeReceiptLines(WEALTHSIMPLE_BUY_BODY),
    forwarder,
  );

describe("readTradeEmail", () => {
  it("decides the account by the security's currency when the email names none", async () => {
    const { manager, builder } = managerListing(["CAD"]);
    const { trade } = await read(byCurrency, manager);
    expect(trade).toMatchObject({
      accountId: WEALTHSIMPLE_RRSP_ACCOUNT_ID,
      currency: "CAD",
      currencySource: "security",
      complete: true,
    });
    expect(builder.where).toHaveBeenCalledWith("security.userId = :userId", {
      userId: USER,
    });
  });

  it("never guesses when the ticker's listings trade in two currencies", async () => {
    const { manager } = managerListing(["CAD", "USD"]);
    const { trade } = await read(byCurrency, manager);
    expect(trade).toMatchObject({
      accountId: null,
      complete: false,
      reason: "trade_no_currency",
    });
  });

  it("does not look the security up when the rules need no currency", async () => {
    const { manager } = managerListing(["CAD"]);
    const { trade } = await read(
      WEALTHSIMPLE_TRADE_DEFINITION.trade as ReceiptTradeDefinition,
      manager,
    );
    expect(trade.accountId).toBe(WEALTHSIMPLE_RRSP_ACCOUNT_ID);
    expect(manager.getRepository).not.toHaveBeenCalled();
  });

  describe("with accounts told apart by who forwarded the email and by currency", () => {
    const SANDI_RRSP = "44444444-4444-4444-8444-444444444444";
    const byPerson: ReceiptTradeDefinition = {
      ...(WEALTHSIMPLE_TRADE_DEFINITION.trade as ReceiptTradeDefinition),
      accountRules: [
        {
          match: "RRSP",
          forwardedBy: "dan@example.com",
          currency: "CAD",
          accountId: WEALTHSIMPLE_RRSP_ACCOUNT_ID,
        },
        {
          match: "RRSP",
          forwardedBy: "sandi@example.com",
          currency: "CAD",
          accountId: SANDI_RRSP,
        },
      ],
    };

    it("resolves a currency-specific ignore even if the email lacks other fields", async () => {
      const { manager } = managerListing(["CAD"]);
      const { trade } = await readTradeEmail(
        manager as never,
        USER,
        {
          ...byPerson,
          accountRules: [
            {
              match: "RRSP",
              currency: "CAD",
              forwardedBy: "dan@example.com",
              ignore: true,
            },
          ],
        },
        ["Account: RRSP", "Symbol: XCNS"],
        "dan@example.com",
      );
      expect(trade).toMatchObject({
        reason: "trade_rule_ignored",
        accountId: null,
        complete: false,
      });
    });

    it("keeps the forwarder through the second read that looks the currency up", async () => {
      const { manager } = managerListing(["CAD"]);
      const { trade } = await read(byPerson, manager, "sandi@example.com");
      expect(manager.getRepository).toHaveBeenCalled();
      expect(trade).toMatchObject({
        accountId: SANDI_RRSP,
        currencySource: "security",
        complete: true,
      });
    });

    it("chooses no account, and asks for no currency, for an email nobody named a rule for", async () => {
      const { manager } = managerListing(["CAD"]);
      const { trade } = await read(byPerson, manager, "other@example.com");
      // Both rules are skipped before their currency is looked at.
      expect(manager.getRepository).not.toHaveBeenCalled();
      expect(trade).toMatchObject({ accountId: null, complete: false });
    });
  });
});

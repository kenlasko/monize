import { DataSource } from "typeorm";

// The securities graph must be evaluated before anything that reaches
// HoldingsService (see holding-concurrent-trades.integration.spec.ts).
import { SecuritiesModule } from "@/securities/securities.module";
import { SecuritiesService } from "@/securities/securities.service";
import { tradeListingsCurrency } from "@/securities/trade-listings";
import { AccountType } from "@/accounts/entities/account.entity";
import { findTradeInLedger } from "@/ai-review/trade-ledger";
import { withUserContext } from "@/common/db/with-context";
import { withScopedDb } from "@/common/db/scoped-db";
import { EmailReceiptTradeLinkService } from "@/email-receipts/receipts/email-receipt-trade-link.service";

import {
  cleanTables,
  createEnforcedIntegrationModule,
  createTestUserDirect,
  EnforcedIntegrationHarness,
} from "../helpers/integration-setup";
import { createTestAccount } from "../helpers/test-factories";

/**
 * A broker prints `ETHX.B` where Yahoo, and so the user's security, writes
 * `ETHX-B` (docs/specs/email-receipt-trades.md). One SQL rule
 * (`tradeSymbolMatchSql`) answers the lookup, the "already booked" check and the
 * link's candidates, so it is run here against a real PostgreSQL.
 *
 * Invented figures only.
 */
describe("a ticker printed with a dot (integration)", () => {
  jest.setTimeout(120000);

  const DAY = "2026-10-15";
  const RECEIPT = "00000000-0000-4000-8000-000000000001";
  let harness: EnforcedIntegrationHarness;
  let db: DataSource;
  let securities: SecuritiesService;
  let userId: string;
  let accountId: string;

  const asUser = <T>(fn: () => Promise<T>) => withUserContext(userId, fn);

  async function security(
    symbol: string,
    currency = "CAD",
    active = true,
  ): Promise<string> {
    const [row] = await db.query(
      `INSERT INTO securities (user_id, symbol, name, currency_code, is_active)
       VALUES ($1, $2, $2, $3, $4) RETURNING id`,
      [userId, symbol, currency, active],
    );
    return row.id;
  }

  async function booked(
    securityId: string,
    action: "DIVIDEND" | "REINVEST",
  ): Promise<string> {
    const [row] = await db.query(
      `INSERT INTO investment_transactions
         (user_id, account_id, security_id, action, transaction_date,
          quantity, price, commission, total_amount)
       VALUES ($1, $2, $3, $4, $5, $6, $7, 0, $8) RETURNING id`,
      action === "DIVIDEND"
        ? [userId, accountId, securityId, action, DAY, 0, null, 12.34]
        : [userId, accountId, securityId, action, DAY, 1, 12.34, 0],
    );
    return row.id;
  }

  const resolve = (ticker: string, currency?: string) =>
    asUser(() =>
      securities.resolveByTradeSymbol(userId, ticker, accountId, currency),
    );

  const ledger = (symbol: string) =>
    asUser(() =>
      withScopedDb(harness.app, (m) =>
        findTradeInLedger(
          m,
          userId,
          {
            accountId,
            action: "DIVIDEND",
            symbol,
            quantity: null,
            totalAmount: 12.34,
            date: DAY,
          },
          RECEIPT,
        ),
      ),
    );

  beforeAll(async () => {
    harness = await createEnforcedIntegrationModule([SecuritiesModule]);
    db = harness.owner;
    securities = harness.module.get(SecuritiesService);
  });

  afterAll(async () => {
    await harness.close();
  });

  beforeEach(async () => {
    await cleanTables(db, [
      "investment_transactions",
      "securities",
      "accounts",
      "users",
    ]);
    await db.query(
      `INSERT INTO currencies (code, name, symbol, decimal_places)
       VALUES ('USD', 'US Dollar', '$', 2), ('CAD', 'Canadian Dollar', 'CA$', 2)
       ON CONFLICT DO NOTHING`,
    );
    userId = (await createTestUserDirect(db)).id;
    accountId = (
      await createTestAccount(db, userId, {
        name: "Example RRSP",
        currencyCode: "CAD",
        accountType: AccountType.INVESTMENT,
      })
    ).id;
  });

  it.each([
    ["ETHX.B", "ETHX-B"],
    ["ethx.b", "ETHX-B"],
    ["ETHX.B", "ETHX-B.TO"],
    ["ETHX.B", "ETHX.B"],
    ["ETHX.B", "ETHX.B.TO"],
    ["XCNS", "XCNS.TO"],
  ])("%s finds %s", async (ticker, symbol) => {
    const id = await security(symbol);
    expect((await resolve(ticker)).match?.id).toBe(id);
    expect(
      await asUser(() =>
        withScopedDb(harness.app, (m) =>
          tradeListingsCurrency(m, userId, ticker),
        ),
      ),
    ).toBe("CAD");
  });

  it.each([
    ["ETHX.B", "ETHX"],
    ["ETHX.B", "ETHX-BX"],
    ["ETHX.B", "ETHX-B-C"],
    ["ETHX.B", "ETHXB"],
    ["ETHX-B", "ETHX.B"],
    ["XCNS", "XCNS-B"],
    ["X_NS", "XCNS"],
  ])("%s does not find %s", async (ticker, symbol) => {
    await security(symbol);
    expect(await resolve(ticker)).toEqual({ match: null, candidates: [] });
  });

  it("stops and names both spellings, even when the account trades only one of them", async () => {
    const dash = await security("ETHX-B");
    await security("ETHX.B");
    await booked(dash, "DIVIDEND");
    for (const currency of [undefined, "CAD", "USD"]) {
      const { match, candidates } = await resolve("ETHX.B", currency);
      expect(match).toBeNull();
      expect(candidates.map((c) => c.symbol).sort()).toEqual([
        "ETHX-B",
        "ETHX.B",
      ]);
    }
  });

  it("lets the email's currency choose between the spellings", async () => {
    const usd = await security("ETHX-B", "USD");
    const cad = await security("ETHX.B", "CAD");
    expect((await resolve("ETHX.B", "USD")).match?.id).toBe(usd);
    expect((await resolve("ETHX.B", "CAD")).match?.id).toBe(cad);
  });

  it("does not count an inactive security as the other spelling", async () => {
    const dash = await security("ETHX-B");
    await security("ETHX.B", "CAD", false);
    expect((await resolve("ETHX.B")).match?.id).toBe(dash);
  });

  it("finds an already entered ETHX-B trade for an ETHX.B email, and offers it to link", async () => {
    const row = await booked(await security("ETHX-B"), "DIVIDEND");
    expect(await ledger("ETHX.B")).toEqual({
      unclaimedId: row,
      anyMatch: true,
    });
    const links = new EmailReceiptTradeLinkService(harness.app, {} as never);
    const candidates = await asUser(() =>
      withScopedDb(harness.app, (m) =>
        links.candidates(
          m,
          userId,
          { accountId, symbol: "ETHX.B", action: "DIVIDEND", date: DAY },
          `${DAY}T12:00:00.000Z`,
          RECEIPT,
        ),
      ),
    );
    expect(candidates.map((c) => c.id)).toEqual([row]);
  });

  it("finds the already entered trade when both spellings exist", async () => {
    await security("ETHX.B");
    const row = await booked(await security("ETHX-B"), "DIVIDEND");
    expect((await ledger("ETHX.B")).unclaimedId).toBe(row);
  });

  it("sees the payout entered as a reinvestment under ETHX-B", async () => {
    await booked(await security("ETHX-B"), "REINVEST");
    expect(await ledger("ETHX.B")).toEqual({
      unclaimedId: null,
      anyMatch: true,
    });
  });
});

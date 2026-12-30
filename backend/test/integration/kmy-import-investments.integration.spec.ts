import { DataSource } from "typeorm";
import { useKmyImportHarness } from "../helpers/kmy-import-harness";
import {
  kmyAccount,
  kmyCurrency,
  kmyFile,
  kmyPrice,
  kmyPricePair,
  kmySecurity,
  kmySplit,
  kmyTransaction,
  kmyTxId,
  toKmyBytes,
} from "@/import/kmy/__fixtures__/kmy-xml-builders";

describe("kmy import: investment builder files (integration)", () => {
  const h = useKmyImportHarness();
  let dataSource: DataSource;
  let userId: string;
  const { runKmy, balanceOf } = h;

  beforeAll(() => {
    ({ dataSource, userId } = h);
  });

  const equity = kmyAccount(
    {
      id: "A000099",
      name: "Opening Balances",
      type: 16,
      parentaccount: "AStd::Equity",
    },
    { kvp: { OpeningBalanceAccount: "Yes" } },
  );
  const fee = kmyAccount({
    id: "A000098",
    name: "Bank Fees",
    type: 13,
    parentaccount: "AStd::Expense",
  });

  /** Opening balance: `value` into `account`, out of the equity account. */
  const opening = (n: number, account: string, value: string) =>
    kmyTransaction(
      [
        kmySplit({
          id: "S0001",
          account,
          value: `${value}/1`,
          shares: `${value}/1`,
        }),
        kmySplit({
          id: "S0002",
          account: "A000099",
          value: `-${value}/1`,
          shares: `-${value}/1`,
        }),
      ],
      { id: kmyTxId(n), postdate: "2024-01-01" },
    );

  const holdingsOf = async (
    accountName: string,
  ): Promise<{ quantity: number; cost: number }[]> => {
    const rows: { quantity: string; average_cost: string }[] =
      await dataSource.query(
        `SELECT h.quantity, h.average_cost
             FROM holdings h JOIN accounts a ON a.id = h.account_id
            WHERE a.user_id = $1 AND a.name = $2 AND h.quantity <> 0`,
        [userId, accountName],
      );
    return rows.map((row) => ({
      quantity: Number(row.quantity),
      cost: Number(row.quantity) * Number(row.average_cost),
    }));
  };

  /**
   * Spec 5.7.3: EXC trades in USD, the cash account is EUR. Buy 10 at 50 USD
   * with a 5 USD fee, paid with 459.09 EUR.
   */
  const crossCurrencyFile = (laterTrades: readonly string[] = []) =>
    kmyFile({
      kvp: { "kmm-id": "{0A1B2C3D-4E5F-4071-8293-A4B5C6D7E8FA}" },
      accounts: [
        kmyAccount({
          id: "A000001",
          name: "EUR Cash",
          type: 1,
          currency: "EUR",
        }),
        kmyAccount(
          { id: "A000002", name: "Broker", type: 7 },
          { subaccounts: ["A000003"] },
        ),
        kmyAccount({
          id: "A000003",
          name: "Example Corp",
          type: 15,
          parentaccount: "A000002",
          currency: "E000001",
        }),
        fee,
        equity,
      ],
      securities: [kmySecurity()],
      currencies: [
        kmyCurrency({ id: "EUR", name: "Euro" }),
        kmyCurrency({ id: "USD", name: "US Dollar" }),
      ],
      prices: [
        kmyPricePair("E000001", "USD", [
          kmyPrice({ date: "2024-02-10", price: "50/1" }),
        ]),
      ],
      transactions: [
        opening(1, "A000001", "1000"),
        kmyTransaction(
          [
            kmySplit({
              id: "S0001",
              account: "A000001",
              value: "-505/1",
              shares: "-45909/100",
            }),
            kmySplit({
              id: "S0002",
              account: "A000003",
              action: "Buy",
              value: "500/1",
              shares: "10/1",
              price: "50/1",
            }),
            kmySplit({
              id: "S0003",
              account: "A000098",
              value: "5/1",
              shares: "5/1",
            }),
          ],
          { id: kmyTxId(2), postdate: "2024-02-10" },
        ),
        ...laterTrades,
      ],
    });

  /** 2 EXC sold on 2024-03-10, which a second upload adds. */
  const laterSale = () =>
    kmyTransaction(
      [
        kmySplit({
          id: "S0001",
          account: "A000001",
          value: "100/1",
          shares: "90/1",
        }),
        kmySplit({
          id: "S0002",
          account: "A000003",
          action: "Buy",
          value: "-100/1",
          shares: "-2/1",
          price: "50/1",
        }),
      ],
      { id: kmyTxId(3), postdate: "2024-03-10" },
    );

  // Issue #3424: a symbol held in another currency is not the file's security.
  it("keeps a security apart from the user's own of the same symbol in another currency", async () => {
    await dataSource.query(
      `INSERT INTO securities (user_id, symbol, name, currency_code)
       VALUES ($1, 'EXC', 'Example Corp', 'EUR')`,
      [userId],
    );

    const job = await runKmy(toKmyBytes(crossCurrencyFile(), "gzip"));

    expect(job.status).toBe("completed");
    expect(job.result!.warnings).toContainEqual(
      expect.objectContaining({
        code: "securityCurrencyConflict",
        count: 1,
        samples: ["EXC (EUR) -> EXC-2 (USD)"],
      }),
    );
    expect(job.result!.holdings.map((h) => [h.symbol, h.matches])).toEqual([
      ["EXC-2", true],
    ]);
    const stored = await dataSource.query(
      `SELECT s.symbol, s.currency_code AS quoted,
              (SELECT COUNT(*)::int FROM investment_transactions i
                WHERE i.security_id = s.id) AS trades,
              (SELECT COUNT(*)::int FROM security_prices p
                WHERE p.security_id = s.id) AS prices
         FROM securities s WHERE s.user_id = $1 ORDER BY s.symbol`,
      [userId],
    );
    expect(stored.map(Object.values)).toEqual([
      ["EXC", "EUR", 0, 0],
      ["EXC-2", "USD", 1, 1],
    ]);

    // A sync's new trade lands on the same one, and is named by its symbol.
    const sync = await runKmy(
      toKmyBytes(crossCurrencyFile([laterSale()]), "gzip"),
    );

    expect(sync.status).toBe("completed");
    expect(
      sync.result!.holdings.map((h) => [h.symbol, h.importedQuantity]),
    ).toEqual([["EXC-2", 8]]);
    expect(
      await dataSource.query(
        `SELECT s.symbol, i.action, i.description
           FROM investment_transactions i
           JOIN securities s ON s.id = i.security_id
          WHERE i.user_id = $1 ORDER BY i.transaction_date`,
        [userId],
      ),
    ).toEqual([
      { symbol: "EXC-2", action: "BUY", description: "EXC-2" },
      { symbol: "EXC-2", action: "SELL", description: "EXC-2" },
    ]);
  });

  // The mapping an earlier import recorded is kept whatever the currency
  // (INV-PRICE-001, Known gap), so the sync has to say so.
  it("warns when a sync adds a trade to a mapped security in another currency, and only then", async () => {
    await runKmy(toKmyBytes(crossCurrencyFile(), "gzip"));
    await dataSource.query(
      `UPDATE securities SET currency_code = 'EUR' WHERE user_id = $1`,
      [userId],
    );
    const differs = (job: Awaited<ReturnType<typeof runKmy>>) =>
      job.result!.warnings.filter(
        (warning) => warning.code === "kmySyncSecurityCurrencyDiffers",
      );

    // The same trades and the same price date: nothing lands on the security.
    const repeat = await runKmy(toKmyBytes(crossCurrencyFile(), "xml"));
    expect(repeat.status).toBe("completed");
    expect(differs(repeat)).toEqual([]);

    const sync = await runKmy(
      toKmyBytes(crossCurrencyFile([laterSale()]), "gzip"),
    );
    expect(sync.status).toBe("completed");
    expect(differs(sync)).toEqual([
      expect.objectContaining({
        count: 1,
        samples: ["EXC (Monize: EUR, KMyMoney: USD)"],
      }),
    ]);
    expect(
      await dataSource.query(
        `SELECT s.symbol, s.currency_code AS quoted,
                (SELECT COUNT(*)::int FROM investment_transactions i
                  WHERE i.security_id = s.id) AS trades
           FROM securities s WHERE s.user_id = $1`,
        [userId],
      ),
    ).toEqual([{ symbol: "EXC", quoted: "EUR", trades: 2 }]);
  });

  it("imports a cross-currency trade: the cash leaves the EUR account at the file's amount and the row carries the implied rate", async () => {
    const job = await runKmy(toKmyBytes(crossCurrencyFile(), "gzip"));

    expect(job.status).toBe("completed");
    const result = job.result!;
    expect(result.investmentTransactionsCreated).toBe(1);
    expect(result.verification.map((line) => line.accountName).sort()).toEqual([
      "Broker - Brokerage",
      "Broker - Cash",
      "EUR Cash",
    ]);
    for (const line of result.verification) {
      expect(line.delta).toBe(0);
    }
    expect(result.holdings).toHaveLength(1);
    expect(result.holdings.every((h) => h.matches && h.delta === 0)).toBe(true);
    expect(
      result.holdings.map((h) => [h.accountName, h.symbol, h.importedQuantity]),
    ).toEqual([["Broker - Brokerage", "EXC", 10]]);
    expect(await balanceOf("EUR Cash")).toBe(540.91);

    const trade: {
      action: string;
      quantity: string;
      total_amount: string;
      commission: string;
      price: string;
      exchange_rate: string;
    }[] = await dataSource.query(
      `SELECT action, quantity, total_amount, commission, price, exchange_rate
           FROM investment_transactions WHERE user_id = $1`,
      [userId],
    );
    expect(trade).toHaveLength(1);
    expect(trade[0].action).toBe("BUY");
    expect(Number(trade[0].quantity)).toBe(10);
    expect(Number(trade[0].total_amount)).toBe(505);
    expect(Number(trade[0].commission)).toBe(5);
    expect(Number(trade[0].price)).toBe(50);
    // roundFxRate(459.09 / 505), never 1.
    expect(Number(trade[0].exchange_rate)).toBeCloseTo(0.9090891089, 10);

    const cashRows: { amount: string; currency_code: string }[] =
      await dataSource.query(
        `SELECT t.amount, t.currency_code FROM transactions t
             JOIN accounts a ON a.id = t.account_id
            WHERE t.user_id = $1 AND a.name = 'EUR Cash' AND t.amount < 0`,
        [userId],
      );
    expect(cashRows).toHaveLength(1);
    expect(Number(cashRows[0].amount)).toBe(-459.09);
    expect(cashRows[0].currency_code).toBe("EUR");

    const held: { quantity: string }[] = await dataSource.query(
      `SELECT h.quantity FROM holdings h JOIN accounts a ON a.id = h.account_id
          WHERE a.user_id = $1 AND h.quantity <> 0`,
      [userId],
    );
    expect(held.map((h) => Number(h.quantity))).toEqual([10]);
  });

  it("carries a security transfer between two brokerage accounts with its original cost", async () => {
    // Spec 5.7.4: Broker A bought 10 EXC for 505 (commission included); on
    // 2024-06-01 KMyMoney records Remove 10 from A and Add 10 to B.
    const xml = kmyFile({
      accounts: [
        kmyAccount({ id: "A000001", name: "Cash A", type: 1 }),
        kmyAccount(
          { id: "A000002", name: "Broker A", type: 7 },
          { subaccounts: ["A000003"] },
        ),
        kmyAccount({
          id: "A000003",
          name: "Example Corp",
          type: 15,
          parentaccount: "A000002",
          currency: "E000001",
        }),
        kmyAccount(
          { id: "A000004", name: "Broker B", type: 7 },
          { subaccounts: ["A000005"] },
        ),
        kmyAccount({
          id: "A000005",
          name: "Example Corp",
          type: 15,
          parentaccount: "A000004",
          currency: "E000001",
        }),
        fee,
        equity,
      ],
      securities: [kmySecurity()],
      prices: [
        kmyPricePair("E000001", "USD", [
          kmyPrice({ date: "2024-02-10", price: "50/1" }),
        ]),
      ],
      transactions: [
        opening(1, "A000001", "1000"),
        kmyTransaction(
          [
            kmySplit({
              id: "S0001",
              account: "A000001",
              value: "-505/1",
              shares: "-505/1",
            }),
            kmySplit({
              id: "S0002",
              account: "A000003",
              action: "Buy",
              value: "500/1",
              shares: "10/1",
              price: "50/1",
            }),
            kmySplit({
              id: "S0003",
              account: "A000098",
              value: "5/1",
              shares: "5/1",
            }),
          ],
          { id: kmyTxId(2), postdate: "2024-02-10" },
        ),
        kmyTransaction(
          [
            kmySplit({
              id: "S0001",
              account: "A000003",
              action: "Add",
              value: "0/1",
              shares: "-10/1",
            }),
          ],
          { id: kmyTxId(3), postdate: "2024-06-01" },
        ),
        kmyTransaction(
          [
            kmySplit({
              id: "S0001",
              account: "A000005",
              action: "Add",
              value: "0/1",
              shares: "10/1",
            }),
          ],
          { id: kmyTxId(4), postdate: "2024-06-01" },
        ),
      ],
    });

    const job = await runKmy(toKmyBytes(xml, "gzip"));

    expect(job.status).toBe("completed");
    const result = job.result!;
    expect(result.verification.map((line) => line.accountName).sort()).toEqual([
      "Broker A - Brokerage",
      "Broker A - Cash",
      "Broker B - Brokerage",
      "Broker B - Cash",
      "Cash A",
    ]);
    for (const line of result.verification) {
      expect(line.delta).toBe(0);
    }
    expect(result.holdings).toHaveLength(2);
    expect(result.holdings.every((h) => h.matches && h.delta === 0)).toBe(true);
    expect(
      result.holdings.map((h) => [h.accountName, h.symbol, h.importedQuantity]),
    ).toEqual([
      ["Broker A - Brokerage", "EXC", 0],
      ["Broker B - Brokerage", "EXC", 10],
    ]);

    const rows: {
      action: string;
      account: string;
      quantity: string;
      linked: string | null;
      id: string;
    }[] = await dataSource.query(
      `SELECT i.id, i.action, a.name AS account, i.quantity,
                i.linked_transaction_id AS linked
           FROM investment_transactions i JOIN accounts a ON a.id = i.account_id
          WHERE i.user_id = $1
          ORDER BY i.transaction_date, i.created_at`,
      [userId],
    );
    const out = rows.find((r) => r.action === "TRANSFER_OUT");
    const into = rows.find((r) => r.action === "TRANSFER_IN");
    expect(out?.account).toBe("Broker A - Brokerage");
    expect(into?.account).toBe("Broker B - Brokerage");
    expect(Number(out?.quantity)).toBe(10);
    expect(Number(into?.quantity)).toBe(10);
    expect(out?.linked).toBe(into?.id);
    expect(into?.linked).toBe(out?.id);
    expect(rows.some((r) => r.action === "ADD_SHARES")).toBe(false);
    expect(rows.some((r) => r.action === "REMOVE_SHARES")).toBe(false);

    // The destination holds the shares at the source's cost basis (505), and
    // the source holds none.
    expect(await holdingsOf("Broker A - Brokerage")).toEqual([]);
    const received = await holdingsOf("Broker B - Brokerage");
    expect(received).toHaveLength(1);
    expect(received[0].quantity).toBe(10);
    expect(received[0].cost).toBeCloseTo(505, 4);
  });

  it("imports a dividend with a withholding split as gross 10.00, a charge of 2.50 and a deposit of 7.50, both categories set (investment charges 7.4)", async () => {
    const xml = kmyFile({
      accounts: [
        kmyAccount(
          { id: "A000002", name: "Broker", type: 7 },
          { subaccounts: ["A000003"] },
        ),
        kmyAccount({
          id: "A000003",
          name: "Example Corp",
          type: 15,
          parentaccount: "A000002",
          currency: "E000001",
        }),
        kmyAccount({ id: "A000001", name: "Checking", type: 1 }),
        kmyAccount({
          id: "A000097",
          name: "Dividends",
          type: 12,
          parentaccount: "AStd::Income",
        }),
        kmyAccount({
          id: "A000096",
          name: "Withholding Tax",
          type: 13,
          parentaccount: "AStd::Expense",
        }),
        equity,
      ],
      securities: [kmySecurity()],
      transactions: [
        kmyTransaction(
          [
            kmySplit({
              id: "S0001",
              account: "A000001",
              value: "15/2",
              shares: "15/2",
            }),
            kmySplit({
              id: "S0002",
              account: "A000003",
              action: "Dividend",
              value: "0/1",
              shares: "0/1",
            }),
            kmySplit({
              id: "S0003",
              account: "A000097",
              value: "-10/1",
              shares: "-10/1",
            }),
            kmySplit({
              id: "S0004",
              account: "A000096",
              value: "5/2",
              shares: "5/2",
              memo: "US withholding",
            }),
          ],
          { id: kmyTxId(1), postdate: "2024-03-15" },
        ),
      ],
    });

    const job = await runKmy(toKmyBytes(xml, "gzip"));

    expect(job.status).toBe("completed");
    expect(
      job.result!.warnings.filter(
        (w) => w.code === "investmentCategoryNotHeld",
      ),
    ).toEqual([]);
    expect(await balanceOf("Checking")).toBe(7.5);

    const rows: {
      id: string;
      action: string;
      total_amount: string;
      commission: string;
      income_category: string | null;
      cash_category_id: string | null;
    }[] = await dataSource.query(
      `SELECT it.id, it.action, it.total_amount, it.commission,
              ic.name AS income_category, t.category_id AS cash_category_id
         FROM investment_transactions it
         LEFT JOIN categories ic ON ic.id = it.income_category_id
         LEFT JOIN transactions t ON t.id = it.transaction_id
        WHERE it.user_id = $1`,
      [userId],
    );
    expect(rows).toHaveLength(1);
    const [row] = rows;
    expect(row.action).toBe("DIVIDEND");
    expect(Number(row.total_amount)).toBe(7.5);
    expect(Number(row.commission)).toBe(2.5);
    // The gross the row reports is its net plus its charges.
    expect(Number(row.total_amount) + Number(row.commission)).toBe(10);
    expect(row.income_category).toBe("Dividends");
    // The cash row holds no category (spec 11.4).
    expect(row.cash_category_id).toBeNull();

    const lines: {
      kind: string;
      amount: string;
      category: string | null;
      memo: string | null;
    }[] = await dataSource.query(
      `SELECT c.kind, c.amount, cat.name AS category, c.memo
         FROM investment_transaction_charges c
         LEFT JOIN categories cat ON cat.id = c.category_id
        WHERE c.investment_transaction_id = $1
        ORDER BY c.sort_order`,
      [row.id],
    );
    expect(
      lines.map((line) => [
        line.kind,
        Number(line.amount),
        line.category,
        line.memo,
      ]),
    ).toEqual([["FEE", 2.5, "Withholding Tax", "US withholding"]]);
  });
});

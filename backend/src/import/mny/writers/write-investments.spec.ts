import { EntityManager } from "typeorm";
import { InvestmentAction } from "../../../securities/entities/investment-transaction.entity";
import { InvestmentChargeKind } from "../../../securities/entities/investment-transaction-charge.entity";
import { TransactionStatus } from "../../../transactions/entities/transaction.entity";
import {
  MappedInvestmentTransaction,
  MappedSecurity,
} from "../model/mny-import-model";
import { MnyWarning } from "../model/mny-warnings";
import { writeInvestments, writeSecurities } from "./write-investments";
import { currencyKindRows } from "../../../test-helpers/currency-kind-testing";

/**
 * The investment writer's contract: securities are find-or-create by symbol, a
 * cash leg is one plain transaction in the cash sleeve (never a transfer pair
 * that would give the brokerage side a balance the file never had), and the
 * share-transfer link is back-patched after every row exists because the column
 * is a self-referencing foreign key.
 */

function security(overrides: Partial<MappedSecurity> = {}): MappedSecurity {
  return {
    handle: 1,
    symbol: "VOO",
    moneySymbol: "VOO",
    name: "Vanguard S&P 500",
    currencyCode: "USD",
    skipPriceUpdates: false,
    ...overrides,
  };
}

function investment(
  overrides: Partial<MappedInvestmentTransaction> = {},
): MappedInvestmentTransaction {
  return {
    id: "11111111-1111-1111-1111-111111111111",
    handle: 1,
    accountKey: "acct-10",
    cashAccountKey: "acct-11",
    fundingAccountKey: null,
    cashTransactionId: null,
    transactionSplitId: null,
    securityHandle: 1,
    action: InvestmentAction.BUY,
    transactionDate: "2026-01-15",
    quantity: 10,
    price: 100,
    commission: 9.99,
    accruedInterest: 0,
    totalAmount: 1009.99,
    currencyCode: "USD",
    securityCurrencyCode: "USD",
    exchangeRate: 1,
    cashAmount: -1009.99,
    status: TransactionStatus.CLEARED,
    payeeHandle: null,
    incomeCategoryHandle: null,
    description: null,
    linkedInvestmentId: null,
    tagHandles: [],
    ...overrides,
  };
}

interface Doubles {
  manager: EntityManager;
  securities: Record<string, jest.Mock>;
  investments: Record<string, jest.Mock>;
  transactions: Record<string, jest.Mock>;
  /** The charge lines: one FEE line per row that states a commission. */
  charges: Record<string, jest.Mock>;
  /** The user_preferences repository: no row reads as every preference off. */
  preferences: Record<string, jest.Mock>;
  query: jest.Mock;
}

/** The statements that back-patch the transfer links. */
const linkUpdates = (query: jest.Mock) =>
  query.mock.calls.filter(([sql]) =>
    String(sql).includes("UPDATE investment_transactions"),
  );

function doubles(
  /** In USD, the mapped securities' currency, unless one says otherwise. */
  existingSecurities: {
    id: string;
    symbol: string;
    name?: string;
    currencyCode?: string;
  }[] = [],
  /** Securities the user has linked to a bond program, and the series on sale. */
  bond: {
    linked: string[];
    onSale: string[];
    /** Successive answers of the ledger read (before the write, after it); the last repeats. */
    ledgers?: Array<Array<Record<string, unknown>>>;
  } = { linked: [], onSale: [] },
) {
  let ledgerReads = 0;
  const securities = {
    find: jest
      .fn()
      .mockResolvedValue(
        existingSecurities.map((held) => ({ currencyCode: "USD", ...held })),
      ),
    insert: jest.fn().mockResolvedValue(undefined),
  } as unknown as Record<string, jest.Mock>;
  const investments = {
    insert: jest.fn().mockResolvedValue(undefined),
    // typeImportedOptionEventSecurity's read of a stored trade on the security.
    findOne: jest.fn().mockResolvedValue(null),
  } as unknown as Record<string, jest.Mock>;
  const transactions = {
    insert: jest.fn().mockResolvedValue(undefined),
  } as unknown as Record<string, jest.Mock>;
  const charges = {
    insert: jest.fn().mockResolvedValue(undefined),
  } as unknown as Record<string, jest.Mock>;
  const preferences = {
    findOne: jest.fn().mockResolvedValue(null),
  } as unknown as Record<string, jest.Mock>;
  const query = jest.fn(async (sql: string, params: unknown[] = []) => {
    // The `currencies` kind read (INV-CRYPTO-001) answers BTC as a coin.
    const kindRows = currencyKindRows(sql, params);
    if (kindRows) return kindRows;
    if (sql.includes("bond_auto_fetch")) {
      return [
        {
          id: "ssssssss-0000-0000-0000-000000000001",
          user_id: "user-1",
          symbol: "EDO",
          currency_code: "PLN",
          bond_program_id: "program-1",
          bond_auto_fetch: false,
        },
      ];
    }
    if (sql.includes("counterpart_account_id")) {
      const all = bond.ledgers ?? [[]];
      const rows = all[Math.min(ledgerReads, all.length - 1)];
      ledgerReads += 1;
      return rows;
    }
    if (sql.includes("s.bond_program_id AS id")) {
      // The real lookup: a security that is not linked has no program.
      return bond.linked.includes(params[0] as string)
        ? [{ id: "program-1", program_code: "EDO" }]
        : [{ id: null, program_code: null }];
    }
    if (sql.includes("saleWindow")) return bond.onSale.map((id) => ({ id }));
    return [[], 0];
  });

  const manager = {
    getRepository: jest.fn((entity: { name?: string }) => {
      if (entity?.name === "Security") return securities;
      if (entity?.name === "InvestmentTransaction") return investments;
      if (entity?.name === "InvestmentTransactionCharge") return charges;
      if (entity?.name === "UserPreference") return preferences;
      return transactions;
    }),
    query,
  } as unknown as EntityManager;

  return {
    manager,
    securities,
    investments,
    transactions,
    charges,
    preferences,
    query,
  } as Doubles;
}

const baseInput = {
  accountIdByKey: new Map([
    ["acct-10", "aaaaaaaa-0000-0000-0000-000000000010"],
    ["acct-11", "aaaaaaaa-0000-0000-0000-000000000011"],
  ]),
  securityIdByHandle: new Map([[1, "ssssssss-0000-0000-0000-000000000001"]]),
  categoryIdByHandle: new Map<number, string>(),
  payeeIdByHandle: new Map<number, string>(),
  payeeNameByHandle: new Map<number, string>(),
  symbolByHandle: new Map([[1, "VOO"]]),
  tagIdByHandle: new Map([[552, "tag-552"]]),
};

describe("writeSecurities", () => {
  it("refuses a security in a CRYPTO currency before inserting any (INV-CRYPTO-001)", async () => {
    const { manager, securities } = doubles();

    await expect(
      writeSecurities(manager, "user-1", [
        security({ handle: 1, symbol: "VOO" }),
        security({ handle: 2, symbol: "XBT", currencyCode: "BTC" }),
      ]),
    ).rejects.toThrow(/BTC is a cryptocurrency/);
    expect(securities.insert).not.toHaveBeenCalled();
  });

  it("creates the securities the user does not have", async () => {
    const { manager, securities } = doubles();

    const result = await writeSecurities(manager, "user-1", [
      security({ handle: 1, symbol: "VOO" }),
      security({ handle: 2, symbol: "VTI", name: "Total Market" }),
    ]);

    expect(result.created).toBe(2);
    expect(result.reused).toBe(0);
    expect(result.idByHandle.size).toBe(2);
    expect(securities.insert).toHaveBeenCalledTimes(1);
    expect(securities.insert.mock.calls[0][0]).toHaveLength(2);
  });

  it("writes an option after its underlying, with the underlying's id, whatever order they came in", async () => {
    const { manager, securities } = doubles();

    const result = await writeSecurities(manager, "user-1", [
      security({
        handle: 139,
        symbol: "GRANT19",
        name: "Nectar Corporation 2019 Grant",
        securityType: "EMPLOYEE_OPTION",
        optionTerms: {
          underlyingHandle: 138,
          optionRight: "CALL",
          strikePrice: 350,
          expirationDate: "2029-04-16",
          contractSize: 1,
          grantDate: "2019-04-16",
          optionTaxKind: "NSO",
        },
      }),
      security({ handle: 138, symbol: "NECTAR", name: "Nectar Corporation" }),
    ]);

    const inserted = securities.insert.mock.calls[0][0];
    expect(inserted.map((row: { symbol: string }) => row.symbol)).toEqual([
      "NECTAR",
      "GRANT19",
    ]);
    expect(inserted[1]).toMatchObject({
      securityType: "EMPLOYEE_OPTION",
      underlyingSecurityId: result.idByHandle.get(138),
      strikePrice: 350,
      expirationDate: "2029-04-16",
      grantDate: "2019-04-16",
      contractSize: 1,
      optionTaxKind: "NSO",
    });
    expect(inserted[0]).not.toHaveProperty("underlyingSecurityId");
  });

  it("reuses a security the user already has, matched case-insensitively", async () => {
    const { manager, securities } = doubles([
      { id: "existing", symbol: "voo" },
    ]);

    const result = await writeSecurities(manager, "user-1", [
      security({ handle: 1, symbol: "VOO" }),
    ]);

    expect(result.reused).toBe(1);
    expect(result.created).toBe(0);
    expect(result.idByHandle.get(1)).toBe("existing");
    expect(securities.insert).not.toHaveBeenCalled();
  });

  // Issue #3424: BRL trades landed on a USD security and were exported as USD.
  describe("when the symbol is held in another currency", () => {
    const real = security({
      handle: 1,
      symbol: "TSTA*",
      name: "TST",
      currencyCode: "BRL",
    });
    const dollars = { id: "usd", symbol: "tsta*", name: "TST" };

    it("creates one beside it, unpriced, and says so", async () => {
      const { manager, securities } = doubles([dollars]);

      const result = await writeSecurities(manager, "user-1", [real]);

      expect([result.created, result.reused]).toEqual([1, 0]);
      expect(securities.insert.mock.calls[0][0]).toEqual([
        expect.objectContaining({
          id: result.idByHandle.get(1),
          symbol: "TSTA*-2",
          currencyCode: "BRL",
          skipPriceUpdates: true,
        }),
      ]);
      expect(result.storedSymbols).toEqual(new Map([[1, "TSTA*-2"]]));
      expect(result.warnings).toEqual([
        {
          code: "securityCurrencyConflict",
          subject: "tsta* (USD) -> TSTA*-2 (BRL)",
        },
      ]);
    });

    it("reuses the one an earlier import put there", async () => {
      const { manager, securities } = doubles([
        dollars,
        { id: "brl", symbol: "TSTA*-2", name: "TST", currencyCode: "BRL" },
      ]);

      const result = await writeSecurities(manager, "user-1", [real]);

      expect(result.idByHandle.get(1)).toBe("brl");
      expect([result.created, result.reused]).toEqual([0, 1]);
      expect(result.warnings).toHaveLength(1);
      expect(securities.insert).not.toHaveBeenCalled();
    });

    it("takes no suffixed symbol that is another security's, held or in the file", async () => {
      const { manager } = doubles([
        dollars,
        { id: "other", symbol: "TSTA*-2", name: "Other", currencyCode: "BRL" },
        { id: "usd-3", symbol: "TSTA*-3", name: "TST" },
      ]);

      const result = await writeSecurities(manager, "user-1", [
        real,
        security({
          handle: 2,
          symbol: "TSTA*-4",
          name: "Fourth",
          currencyCode: "BRL",
        }),
      ]);

      expect(result.storedSymbols).toEqual(new Map([[1, "TSTA*-5"]]));
    });

    // Both importers' mappers suffix the file's own duplicates the same way.
    it("never lands a second security of the file on the one kept apart before", async () => {
      const kept = {
        id: "brl",
        symbol: "TSTA*-2",
        name: "TST",
        currencyCode: "BRL",
      };
      const second = security({
        handle: 2,
        symbol: "TSTA*-2",
        name: "Second",
        currencyCode: "BRL",
      });

      const again = doubles([dollars, kept]);
      const reimport = await writeSecurities(again.manager, "user-1", [
        real,
        second,
      ]);
      expect(reimport.idByHandle.get(1)).toBe("brl");
      expect(reimport.storedSymbols?.get(2)).toBe("TSTA*-2-2");

      // A sync hands over only what it has not mapped, and names the rest.
      const synced = doubles([dollars, kept]);
      const sync = await writeSecurities(
        synced.manager,
        "user-1",
        [second],
        ["brl"],
      );
      expect(sync.created).toBe(1);
      expect(sync.storedSymbols).toEqual(new Map([[2, "TSTA*-2-2"]]));
      // Its symbol is taken, not held in another currency.
      expect(sync.warnings).toEqual([
        { code: "duplicateSecuritySymbol", subject: "TSTA*-2 -> TSTA*-2-2" },
      ]);
    });

    it("lands two of the file's securities of one name where the first import did", async () => {
      const twin = { ...real, handle: 2, symbol: "TSTA*-2" };
      const first = doubles([dollars]);
      const imported = await writeSecurities(first.manager, "user-1", [
        real,
        twin,
      ]);
      const rows = first.securities.insert.mock.calls[0][0];
      expect(rows.map((row: { symbol: string }) => row.symbol)).toEqual([
        "TSTA*-3",
        "TSTA*-2",
      ]);

      const again = doubles([dollars, ...rows]);
      const reimport = await writeSecurities(again.manager, "user-1", [
        real,
        twin,
      ]);
      expect(reimport.idByHandle).toEqual(imported.idByHandle);
      expect(again.securities.insert).not.toHaveBeenCalled();
    });

    it("keeps a long symbol inside the column", async () => {
      const symbol = "ABCDEFGHIJKLMNOPQRST";
      const { manager } = doubles([{ id: "usd", symbol }]);

      const result = await writeSecurities(manager, "user-1", [
        { ...real, symbol },
      ]);

      expect(result.storedSymbols?.get(1)).toBe("ABCDEFGHIJKLMNOPQ-2");
    });
  });

  it("leaves the security type unset rather than guessing from Money's sct", async () => {
    const { manager, securities } = doubles();

    await writeSecurities(manager, "user-1", [security()]);

    expect(securities.insert.mock.calls[0][0][0]).toMatchObject({
      securityType: null,
      exchange: null,
      isActive: true,
    });
  });

  it("writes the security type a source supplies", async () => {
    const { manager, securities } = doubles();

    await writeSecurities(manager, "user-1", [
      security({ securityType: "ETF" }),
    ]);

    expect(securities.insert.mock.calls[0][0][0]).toMatchObject({
      securityType: "ETF",
    });
  });

  it("carries the placeholder-symbol flag through so quotes are not fetched", async () => {
    const { manager, securities } = doubles();

    await writeSecurities(manager, "user-1", [
      security({ symbol: "AGF*", skipPriceUpdates: true }),
    ]);

    expect(securities.insert.mock.calls[0][0][0].skipPriceUpdates).toBe(true);
  });

  it("does nothing, and does not query, when there are no securities", async () => {
    const { manager, securities } = doubles();

    const result = await writeSecurities(manager, "user-1", []);

    expect(result.created).toBe(0);
    expect(securities.find).not.toHaveBeenCalled();
  });
});

describe("writeSecurities: an option matched to a security the user had", () => {
  const STORED_ID = "eeeeeeee-0000-0000-0000-000000000001";
  const NO_TERMS = {
    underlyingSecurityId: null,
    optionRight: null,
    strikePrice: null,
    expirationDate: null,
    contractSize: null,
    grantDate: null,
    optionTaxKind: null,
  };
  const grant = security({
    handle: 139,
    symbol: "GRANT19",
    name: "Nectar 2019 Grant",
    securityType: "EMPLOYEE_OPTION",
    optionTerms: {
      underlyingHandle: 138,
      optionRight: "CALL",
      strikePrice: 350,
      expirationDate: "2029-04-16",
      contractSize: 1,
      grantDate: "2019-04-16",
      optionTaxKind: "NSO",
    },
  });
  const call = security({
    handle: 2,
    symbol: "TSTKC60",
    name: "TSTK Call 60",
    securityType: "OPTION",
    optionTerms: {
      underlyingHandle: 138,
      optionRight: "CALL",
      strikePrice: 60,
      expirationDate: "2027-12-17",
      contractSize: 100,
      grantDate: null,
      optionTaxKind: null,
    },
  });
  const stock = security({ handle: 138, symbol: "NECTAR", name: "Nectar" });

  /**
   * One stored security under `symbol`; the reads the rules make answer as
   * the database would: whether another option names it as its underlying,
   * and the type of the underlying an option would be given.
   */
  function storedDoubles(
    stored: Record<string, unknown>,
    {
      namedAsUnderlying = false,
      underlyingType = null,
    }: { namedAsUnderlying?: boolean; underlyingType?: string | null } = {},
  ) {
    const all = doubles([{ id: STORED_ID, ...NO_TERMS, ...stored } as never]);
    all.securities.findOne = jest.fn().mockResolvedValue({
      id: STORED_ID,
      symbol: stored.symbol,
      securityType: stored.securityType ?? null,
    });
    const answer = all.query.getMockImplementation() as (
      sql: string,
      params?: unknown[],
    ) => Promise<unknown>;
    all.query.mockImplementation(async (sql: string, params?: unknown[]) => {
      if (sql.includes("WHERE underlying_security_id = $1")) {
        return namedAsUnderlying ? [{ symbol: "OTHER" }] : [];
      }
      if (sql.includes("SELECT security_type, symbol FROM securities")) {
        return [{ security_type: underlyingType, symbol: "NECTAR" }];
      }
      return answer(sql, params);
    });
    const update = jest.fn().mockResolvedValue(undefined);
    Object.assign(all.manager, { update });
    return { ...all, update };
  }

  const updates = (update: jest.Mock) =>
    update.mock.calls.map(([, where, values]) => [where, values]);

  it("types an untyped one EMPLOYEE_OPTION and fills only the terms it lacks", async () => {
    const { manager, update } = storedDoubles({
      symbol: "grant19",
      securityType: null,
      strikePrice: 400,
    });

    const result = await writeSecurities(manager, "user-1", [stock, grant]);

    expect(result.optionRowsRefused?.size).toBe(0);
    expect(updates(update)).toEqual([
      [
        { id: STORED_ID, userId: "user-1" },
        { securityType: "EMPLOYEE_OPTION" },
      ],
      [
        { id: STORED_ID, userId: "user-1" },
        {
          // The stored strike of 400 stays; the file's 350 is not written.
          optionRight: "CALL",
          expirationDate: "2029-04-16",
          contractSize: 1,
          grantDate: "2019-04-16",
          optionTaxKind: "NSO",
          underlyingSecurityId: result.idByHandle.get(138),
        },
      ],
    ]);
  });

  it("refuses the rows of an employee option matched to a stock, writing nothing on it", async () => {
    const { manager, update } = storedDoubles({
      symbol: "GRANT19",
      securityType: "STOCK",
    });

    const result = await writeSecurities(manager, "user-1", [grant]);

    expect([...(result.optionRowsRefused ?? [])]).toEqual([139]);
    expect(update).not.toHaveBeenCalled();
  });

  it("types an untyped one OPTION for a traded option, and refuses an employee option's type", async () => {
    const untyped = storedDoubles({ symbol: "TSTKC60", securityType: null });
    const employee = storedDoubles({
      symbol: "TSTKC60",
      securityType: "EMPLOYEE_OPTION",
    });

    const typed = await writeSecurities(untyped.manager, "user-1", [call]);
    const refused = await writeSecurities(employee.manager, "user-1", [call]);

    expect(typed.optionRowsRefused?.size).toBe(0);
    expect(updates(untyped.update)[0]).toEqual([
      { id: STORED_ID, userId: "user-1" },
      { securityType: "OPTION" },
    ]);
    expect(updates(untyped.update)[1][1]).toMatchObject({
      optionRight: "CALL",
      strikePrice: 60,
      contractSize: 100,
    });
    expect([...(refused.optionRowsRefused ?? [])]).toEqual([2]);
    expect(employee.update).not.toHaveBeenCalled();
  });

  it("refuses an untyped security another option names as its underlying", async () => {
    const { manager, update } = storedDoubles(
      { symbol: "TSTKC60", securityType: null },
      { namedAsUnderlying: true },
    );

    const result = await writeSecurities(manager, "user-1", [call]);

    expect([...(result.optionRowsRefused ?? [])]).toEqual([2]);
    expect(update).not.toHaveBeenCalled();
  });

  it("leaves the underlying unset when the security it names is itself an option", async () => {
    const { manager, update } = storedDoubles(
      { symbol: "TSTKC60", securityType: "OPTION" },
      { underlyingType: "OPTION" },
    );

    await writeSecurities(manager, "user-1", [stock, call]);

    expect(updates(update)).toHaveLength(1);
    expect(updates(update)[0][1]).not.toHaveProperty("underlyingSecurityId");
  });
});

describe("writeInvestments", () => {
  const refusedOptionInput = {
    securityIdByHandle: new Map([
      [1, "ssssssss-0000-0000-0000-000000000001"],
      [2, "ssssssss-0000-0000-0000-000000000002"],
    ]),
    symbolByHandle: new Map([
      [1, "VOO"],
      [2, "TSTKC60"],
    ]),
    optionRowsRefused: new Set([2]),
  };
  const warningsOf = (result: { warnings: readonly MnyWarning[] }) =>
    result.warnings.map((warning) => [
      warning.code,
      warning.subject,
      warning.detail,
      warning.row?.handle,
    ]);

  it("skips and names the rows of an option whose security refused them, and writes the stock leg as Money wrote it", async () => {
    const { manager, investments, query } = doubles();
    const optionLeg = investment({
      id: "11111111-1111-1111-1111-000000000002",
      handle: 2,
      securityHandle: 2,
      action: InvestmentAction.EXERCISE,
      cashAccountKey: null,
      cashAmount: 0,
      linkedInvestmentId: "11111111-1111-1111-1111-000000000003",
    });
    // Rebuilt at the 60.00 strike; Money bought at 63.507, the premium in.
    const stockLeg = investment({
      id: "11111111-1111-1111-1111-000000000003",
      handle: 3,
      securityHandle: 1,
      price: 60,
      commission: 19.98,
      totalAmount: 6019.98,
      cashAccountKey: null,
      cashAmount: 0,
      linkedInvestmentId: optionLeg.id,
      basisAdjustment: 350.65,
      exerciseLeg: true,
      asMoneyWrote: {
        price: 63.507,
        commission: 9.99,
        totalAmount: 6360.69,
        charges: undefined,
        basisAdjustment: undefined,
        exerciseLeg: false,
      },
    });

    const result = await writeInvestments(manager, "user-1", {
      ...baseInput,
      ...refusedOptionInput,
      transactions: [optionLeg, stockLeg],
    });

    const written = investments.insert.mock.calls.flatMap(([rows]) => rows);
    expect(written).toHaveLength(1);
    expect(written[0]).toMatchObject({
      id: stockLeg.id,
      price: 63.507,
      commission: 9.99,
      totalAmount: 6360.69,
      basisAdjustment: null,
      linkedTransactionId: null,
      exerciseLeg: false,
    });
    expect(result.investmentTransactionsCreated).toBe(1);
    expect(linkUpdates(query)).toHaveLength(0);
    expect(warningsOf(result)).toEqual([
      ["optionSecurityTypeConflict", "TSTKC60", InvestmentAction.EXERCISE, 2],
    ]);
  });

  it("skips an employee exercise's legs with its refused grant row, naming each", async () => {
    const { manager, investments, transactions } = doubles();
    const exercise = investment({
      id: "11111111-1111-1111-1111-000000000002",
      handle: 21,
      securityHandle: 2,
      action: InvestmentAction.OPTION_EXERCISE,
      price: 20,
      commission: 0,
      totalAmount: 0,
      cashAccountKey: null,
      cashAmount: 0,
      linkedInvestmentId: "11111111-1111-1111-1111-000000000003",
    });
    const leg = (
      id: string,
      action: InvestmentAction.BUY | InvestmentAction.SELL,
      cashAmount: number,
    ) =>
      investment({
        id,
        handle: null,
        sourceHandle: 21,
        securityHandle: 1,
        action,
        totalAmount: Math.abs(cashAmount),
        cashAmount,
        linkedInvestmentId: exercise.id,
        basisAdjustment: action === InvestmentAction.BUY ? 750 : 0,
      });
    const unrelated = investment({
      id: "11111111-1111-1111-1111-000000000009",
      handle: 9,
    });

    const result = await writeInvestments(manager, "user-1", {
      ...baseInput,
      ...refusedOptionInput,
      transactions: [
        exercise,
        leg("11111111-1111-1111-1111-000000000003", InvestmentAction.BUY, -500),
        leg(
          "11111111-1111-1111-1111-000000000004",
          InvestmentAction.SELL,
          1250,
        ),
        unrelated,
      ],
    });

    const written = investments.insert.mock.calls.flatMap(([rows]) => rows);
    expect(written.map((row: { id: string }) => row.id)).toEqual([
      unrelated.id,
    ]);
    // The unrelated trade's own cash leg, then Money's one row for the
    // Exercise & Sell: the legs' -500.00 and +1,250.00, kept as 750.00 with
    // no investment row behind it.
    const cash = transactions.insert.mock.calls.flatMap(([rows]) => rows);
    expect(
      cash.map((row: Record<string, unknown>) => [
        row.accountId,
        row.amount,
        row.isTransfer,
      ]),
    ).toEqual([
      ["aaaaaaaa-0000-0000-0000-000000000011", -1009.99, false],
      ["aaaaaaaa-0000-0000-0000-000000000011", 750, false],
    ]);
    expect(result.cashTransactionsCreated).toBe(2);
    expect(warningsOf(result)).toEqual([
      [
        "optionSecurityTypeConflict",
        "TSTKC60",
        InvestmentAction.OPTION_EXERCISE,
        21,
      ],
      ["optionSecurityTypeConflict", "TSTKC60", InvestmentAction.BUY, 21],
      ["optionSecurityTypeConflict", "TSTKC60", InvestmentAction.SELL, 21],
    ]);
  });

  it("keeps the cash of refused option trades on a symbol the user holds as a stock", async () => {
    // The user already has TSTKC60 as a STOCK, so writeSecurities refuses the
    // call; Money's sleeve rows were dropped because the trades were to
    // write them, so their cash is written alone.
    const { manager, investments, transactions } = doubles([
      {
        id: "ssssssss-0000-0000-0000-000000000002",
        symbol: "TSTKC60",
        securityType: "STOCK",
      } as never,
    ]);
    const written = await writeSecurities(manager, "user-1", [
      security({
        handle: 2,
        symbol: "TSTKC60",
        securityType: "OPTION",
        optionTerms: {
          underlyingHandle: null,
          optionRight: "CALL",
          strikePrice: 60,
          expirationDate: "2027-12-17",
          contractSize: 100,
          grantDate: null,
          optionTaxKind: null,
        },
      }),
    ]);
    expect([...(written.optionRowsRefused ?? [])]).toEqual([2]);

    const trade = (
      handle: number,
      action: InvestmentAction,
      cashAmount: number,
    ) =>
      investment({
        id: `11111111-1111-1111-1111-00000000000${handle}`,
        handle,
        securityHandle: 2,
        action,
        quantity: 100,
        totalAmount: Math.abs(cashAmount),
        cashAmount,
        tagHandles: handle === 2 ? [552] : [],
      });
    const result = await writeInvestments(manager, "user-1", {
      ...baseInput,
      ...refusedOptionInput,
      securityIdByHandle: written.idByHandle,
      optionRowsRefused: written.optionRowsRefused,
      transactions: [
        trade(2, InvestmentAction.BUY_TO_OPEN, -701.3),
        trade(4, InvestmentAction.SELL_TO_CLOSE, 499.35),
      ],
    });

    expect(investments.insert).not.toHaveBeenCalled();
    // The doubles hand the tag links the transactions repository too; the
    // first insert is the cash rows, the second the buy's tag link.
    const cash = transactions.insert.mock.calls[0][0];
    expect(transactions.insert.mock.calls[1][0]).toEqual([
      { transactionId: cash[0].id, tagId: "tag-552" },
    ]);
    expect(
      cash.map((row: Record<string, unknown>) => [
        row.accountId,
        row.amount,
        row.isTransfer,
        row.categoryId,
      ]),
    ).toEqual([
      ["aaaaaaaa-0000-0000-0000-000000000011", -701.3, false, null],
      ["aaaaaaaa-0000-0000-0000-000000000011", 499.35, false, null],
    ]);
    expect(result.cashTransactionsCreated).toBe(2);
    expect(result.investmentTransactionsCreated).toBe(0);
    expect(result.tagLinksApplied).toBe(1);
    expect(result.affectedAccountIds).toEqual(
      new Set(["aaaaaaaa-0000-0000-0000-000000000011"]),
    );
    expect(warningsOf(result)).toEqual([
      [
        "optionSecurityTypeConflict",
        "TSTKC60",
        InvestmentAction.BUY_TO_OPEN,
        2,
      ],
      [
        "optionSecurityTypeConflict",
        "TSTKC60",
        InvestmentAction.SELL_TO_CLOSE,
        4,
      ],
    ]);
  });

  it("turns the split leg a refused option trade was embedded in into a plain line", async () => {
    const SPLIT_LEG = "cccccccc-0000-0000-0000-000000000001";
    const { manager, investments, transactions, query } = doubles();

    await writeInvestments(manager, "user-1", {
      ...baseInput,
      ...refusedOptionInput,
      writtenSplitIds: new Set([SPLIT_LEG]),
      transactions: [
        investment({
          handle: 2,
          securityHandle: 2,
          action: InvestmentAction.BUY_TO_OPEN,
          cashAmount: -701.3,
          transactionSplitId: SPLIT_LEG,
        }),
      ],
    });

    expect(investments.insert).not.toHaveBeenCalled();
    // The leg itself is the cash: nothing is written beside it.
    expect(transactions.insert).not.toHaveBeenCalled();
    const splitUpdates = query.mock.calls.filter(([sql]) =>
      String(sql).includes("UPDATE transaction_splits"),
    );
    expect(splitUpdates).toEqual([
      [expect.stringContaining("SET kind = 'category'"), [[SPLIT_LEG]]],
    ]);
  });

  it("writes the investment row and its cash leg, linked", async () => {
    const { manager, investments, transactions } = doubles();

    const result = await writeInvestments(manager, "user-1", {
      ...baseInput,
      transactions: [investment()],
    });

    expect(result.investmentTransactionsCreated).toBe(1);
    expect(result.cashTransactionsCreated).toBe(1);

    const cashRow = transactions.insert.mock.calls[0][0][0];
    const investmentRow = investments.insert.mock.calls[0][0][0];

    expect(cashRow).toMatchObject({
      accountId: "aaaaaaaa-0000-0000-0000-000000000011",
      amount: -1009.99,
      isTransfer: false,
      status: TransactionStatus.CLEARED,
    });
    expect(investmentRow).toMatchObject({
      id: "11111111-1111-1111-1111-111111111111",
      accountId: "aaaaaaaa-0000-0000-0000-000000000010",
      transactionId: cashRow.id,
      securityId: "ssssssss-0000-0000-0000-000000000001",
      action: InvestmentAction.BUY,
      quantity: 10,
      totalAmount: 1009.99,
      linkedTransactionId: null,
    });
  });

  it("stores the basis adjustment a rebuilt option exercise carries, NULL otherwise", async () => {
    const { manager, investments } = doubles();

    await writeInvestments(manager, "user-1", {
      ...baseInput,
      transactions: [
        investment({ basisAdjustment: 750 }),
        investment({ id: "22222222-2222-2222-2222-222222222222", handle: 2 }),
      ],
    });

    expect(
      investments.insert.mock.calls
        .flatMap(([rows]) => rows)
        .map((row: { basisAdjustment: number | null }) => row.basisAdjustment),
    ).toEqual([750, null]);
  });

  it("marks a stock leg exerciseLeg only while its partner is written beside it", async () => {
    const { manager, investments } = doubles();
    const partner = investment({
      id: "33333333-3333-3333-3333-333333333333",
      handle: 3,
      action: InvestmentAction.EXERCISE,
    });

    await writeInvestments(manager, "user-1", {
      ...baseInput,
      transactions: [
        partner,
        investment({ exerciseLeg: true, linkedInvestmentId: partner.id }),
        // Its partner is not in this write, so no link and no mark.
        investment({
          id: "22222222-2222-2222-2222-222222222222",
          handle: 2,
          exerciseLeg: true,
          linkedInvestmentId: "44444444-4444-4444-4444-444444444444",
        }),
        // A trade linked to its accrued interest is no stock leg.
        investment({
          id: "55555555-5555-5555-5555-555555555555",
          handle: 5,
          linkedInvestmentId: partner.id,
        }),
      ],
    });

    expect(
      investments.insert.mock.calls
        .flatMap(([rows]) => rows)
        .map((row: { exerciseLeg: boolean }) => row.exerciseLeg),
    ).toEqual([false, true, false, false]);
  });

  it("labels the cash leg with the description as payee when the preference is on (#2663)", async () => {
    const { manager, transactions, preferences } = doubles();
    preferences.findOne.mockResolvedValue({
      investmentDescriptionAsCashPayee: true,
    });

    await writeInvestments(manager, "user-1", {
      ...baseInput,
      transactions: [investment({ description: "Vanguard S&P 500" })],
    });

    const cashRow = transactions.insert.mock.calls[0][0][0];
    expect(cashRow.payeeName).toBe("Vanguard S&P 500");
    expect(cashRow.description).toMatch(/^Buy: VOO /);
  });

  it("keeps the generated payee when the preference is off (#2663)", async () => {
    const { manager, transactions } = doubles();

    await writeInvestments(manager, "user-1", {
      ...baseInput,
      transactions: [investment({ description: "Vanguard S&P 500" })],
    });

    const cashRow = transactions.insert.mock.calls[0][0][0];
    expect(cashRow.payeeName).toMatch(/^Buy: VOO /);
    expect(cashRow.description).toBe("Vanguard S&P 500");
  });

  it("moves a distribution's Income category off the cash rows it wrote, for this user (spec 11.4)", async () => {
    const { manager, query, transactions } = doubles();

    await writeInvestments(manager, "user-1", {
      ...baseInput,
      transactions: [investment()],
    });

    const moves = query.mock.calls.filter(([sql]) =>
      String(sql).includes("move_investment_cash_row_income_categories"),
    );
    expect(moves).toEqual([
      [
        "SELECT move_investment_cash_row_income_categories($1::uuid)",
        ["user-1"],
      ],
    ]);
    // After the rows it reads exist.
    expect(
      query.mock.invocationCallOrder[query.mock.invocationCallOrder.length - 1],
    ).toBeGreaterThan(transactions.insert.mock.invocationCallOrder[0]);
  });

  it("writes the cash leg at its currency's own places when the source names them", async () => {
    const coin = doubles();
    await writeInvestments(coin.manager, "user-1", {
      ...baseInput,
      moneyPlaces: new Map([["BTC", 8]]),
      transactions: [
        investment({ cashAmount: -0.123456789, currencyCode: "BTC" }),
      ],
    });
    expect(coin.transactions.insert.mock.calls[0][0][0].amount).toBe(
      -0.12345679,
    );

    const fiat = doubles();
    await writeInvestments(fiat.manager, "user-1", {
      ...baseInput,
      transactions: [investment({ cashAmount: -0.123456789 })],
    });
    expect(fiat.transactions.insert.mock.calls[0][0][0].amount).toBe(-0.1235);
  });

  it("puts the trade's Money classification on the cash leg it writes", async () => {
    const { manager, transactions } = doubles();

    const result = await writeInvestments(manager, "user-1", {
      ...baseInput,
      transactions: [investment({ tagHandles: [552, 999] })],
    });

    // The doubles hand every other entity the transactions repository, so the
    // link insert is the second call on it, after the cash row. The unknown
    // item writes nothing.
    const cashRow = transactions.insert.mock.calls[0][0][0];
    expect(result.tagLinksApplied).toBe(1);
    expect(transactions.insert).toHaveBeenCalledTimes(2);
    expect(transactions.insert.mock.calls[1][0]).toEqual([
      { transactionId: cashRow.id, tagId: "tag-552" },
    ]);
  });

  it("writes no tag link when the trade has no cash leg of its own", async () => {
    const { manager, transactions } = doubles();

    await writeInvestments(manager, "user-1", {
      ...baseInput,
      transactions: [
        investment({
          action: InvestmentAction.ADD_SHARES,
          cashAmount: 0,
          cashAccountKey: null,
          tagHandles: [552],
        }),
      ],
    });

    expect(transactions.insert).not.toHaveBeenCalled();
  });

  it("persists the mapped status on the investment row, not only the cash leg", async () => {
    // The writer used to carry the status onto the cash leg alone, so a
    // Money-voided trade's shares stayed counted while its cash claimed not to
    // have moved -- and rows with no cash leg dropped the status entirely.
    const { manager, investments } = doubles();

    await writeInvestments(manager, "user-1", {
      ...baseInput,
      transactions: [investment({ status: TransactionStatus.RECONCILED })],
    });

    expect(investments.insert.mock.calls[0][0][0].status).toBe(
      TransactionStatus.RECONCILED,
    );
  });

  it("writes a Money-voided trade as VOID on both the investment row and its cash leg", async () => {
    const { manager, investments, transactions } = doubles();

    await writeInvestments(manager, "user-1", {
      ...baseInput,
      transactions: [investment({ status: TransactionStatus.VOID })],
    });

    expect(investments.insert.mock.calls[0][0][0].status).toBe(
      TransactionStatus.VOID,
    );
    expect(transactions.insert.mock.calls[0][0][0].status).toBe(
      TransactionStatus.VOID,
    );
  });

  it("inserts the cash row before the investment row that references it", async () => {
    const { manager, investments, transactions } = doubles();
    const order: string[] = [];
    transactions.insert.mockImplementation(() => {
      order.push("cash");
      return Promise.resolve();
    });
    investments.insert.mockImplementation(() => {
      order.push("investment");
      return Promise.resolve();
    });

    await writeInvestments(manager, "user-1", {
      ...baseInput,
      transactions: [investment()],
    });

    expect(order).toEqual(["cash", "investment"]);
  });

  it("writes no cash leg for a share-only action", async () => {
    const { manager, transactions } = doubles();

    const result = await writeInvestments(manager, "user-1", {
      ...baseInput,
      transactions: [
        investment({
          action: InvestmentAction.ADD_SHARES,
          cashAccountKey: null,
          cashAmount: 0,
          totalAmount: 0,
        }),
      ],
    });

    expect(result.cashTransactionsCreated).toBe(0);
    expect(transactions.insert).not.toHaveBeenCalled();
  });

  it("back-patches the share-transfer link once both legs exist", async () => {
    const { manager, query } = doubles();
    const outId = "22222222-2222-2222-2222-222222222222";

    await writeInvestments(manager, "user-1", {
      ...baseInput,
      transactions: [
        investment({
          action: InvestmentAction.TRANSFER_IN,
          cashAccountKey: null,
          cashAmount: 0,
          linkedInvestmentId: outId,
        }),
        investment({
          id: outId,
          handle: 2,
          action: InvestmentAction.TRANSFER_OUT,
          cashAccountKey: null,
          cashAmount: 0,
          linkedInvestmentId: "11111111-1111-1111-1111-111111111111",
        }),
      ],
    });

    expect(linkUpdates(query)).toHaveLength(1);
    expect(linkUpdates(query)[0][1]).toHaveLength(4);
  });

  it("leaves a link alone when its partner was not inserted", async () => {
    const { manager, query } = doubles();

    await writeInvestments(manager, "user-1", {
      ...baseInput,
      transactions: [
        investment({
          linkedInvestmentId: "99999999-9999-9999-9999-999999999999",
        }),
      ],
    });

    expect(linkUpdates(query)).toHaveLength(0);
  });

  describe("a security linked to a bond program (INV-BOND-007)", () => {
    const linkedId = "ssssssss-0000-0000-0000-000000000001";

    it("stores the series the date puts on sale on an acquisition of a linked security", async () => {
      const { manager, investments } = doubles([], {
        linked: [linkedId],
        onSale: ["series-1"],
      });
      await writeInvestments(manager, "user-1", {
        ...baseInput,
        transactions: [investment()],
      });
      expect(investments.insert).toHaveBeenCalledWith([
        expect.objectContaining({ bondInstrumentId: "series-1" }),
      ]);
    });

    it("leaves a removal without a series, and an unlinked security's rows without one", async () => {
      const linked = doubles([], { linked: [linkedId], onSale: ["series-1"] });
      await writeInvestments(linked.manager, "user-1", {
        ...baseInput,
        transactions: [
          investment({ action: InvestmentAction.SELL, cashAmount: 1009.99 }),
        ],
      });
      expect(linked.investments.insert).toHaveBeenCalledWith([
        expect.objectContaining({ bondInstrumentId: null }),
      ]);
      const unlinked = doubles();
      await writeInvestments(unlinked.manager, "user-1", {
        ...baseInput,
        transactions: [investment()],
      });
      expect(unlinked.investments.insert).toHaveBeenCalledWith([
        expect.objectContaining({ bondInstrumentId: null }),
      ]);
    });

    it("stores NULL for an acquisition with no series on sale that day, and counts it, instead of refusing the import", async () => {
      const { manager, investments } = doubles([], {
        linked: [linkedId],
        onSale: [],
      });
      const result = await writeInvestments(manager, "user-1", {
        ...baseInput,
        transactions: [investment()],
      });
      expect(investments.insert).toHaveBeenCalledWith([
        expect.objectContaining({ bondInstrumentId: null }),
      ]);
      expect(result.bondRowsWithoutSeries).toBe(1);
      expect(result.investmentTransactionsCreated).toBe(1);
    });

    it("never infers the series of an ADD_SHARES or an unpaired TRANSFER_IN from its date: NULL, counted", async () => {
      const { manager, investments } = doubles([], {
        linked: [linkedId],
        onSale: ["series-1"],
      });
      const result = await writeInvestments(manager, "user-1", {
        ...baseInput,
        transactions: [
          investment({ action: InvestmentAction.ADD_SHARES, cashAmount: 0 }),
          investment({
            id: "22222222-2222-2222-2222-222222222222",
            handle: 2,
            action: InvestmentAction.TRANSFER_IN,
            cashAmount: 0,
            // The partner is not part of this import: an unpaired leg.
            linkedInvestmentId: "99999999-9999-9999-9999-999999999999",
          }),
        ],
      });
      expect(investments.insert).toHaveBeenCalledWith([
        expect.objectContaining({ bondInstrumentId: null }),
        expect.objectContaining({ bondInstrumentId: null }),
      ]);
      expect(result.bondRowsWithoutSeries).toBe(2);
    });

    it("leaves the two legs of a paired transfer without a series and does not count them", async () => {
      const { manager, investments } = doubles([], {
        linked: [linkedId],
        onSale: ["series-1"],
      });
      const inId = "11111111-1111-1111-1111-111111111111";
      const outId = "33333333-3333-3333-3333-333333333333";
      const result = await writeInvestments(manager, "user-1", {
        ...baseInput,
        transactions: [
          investment({
            id: inId,
            action: InvestmentAction.TRANSFER_IN,
            cashAmount: 0,
            cashAccountKey: null,
            linkedInvestmentId: outId,
          }),
          investment({
            id: outId,
            handle: 2,
            action: InvestmentAction.TRANSFER_OUT,
            cashAmount: 0,
            cashAccountKey: null,
            linkedInvestmentId: inId,
          }),
        ],
      });
      expect(investments.insert).toHaveBeenCalledWith([
        expect.objectContaining({ bondInstrumentId: null }),
        expect.objectContaining({ bondInstrumentId: null }),
      ]);
      expect(result.bondRowsWithoutSeries).toBe(0);
    });

    it("looks the security's program up once per run, not once per row", async () => {
      const { manager, query } = doubles([], {
        linked: [linkedId],
        onSale: ["series-1"],
      });
      await writeInvestments(manager, "user-1", {
        ...baseInput,
        transactions: [
          investment(),
          investment({ id: "22222222-2222-2222-2222-222222222222", handle: 2 }),
          investment({ id: "33333333-3333-3333-3333-333333333333", handle: 3 }),
        ],
      });
      const programLookups = query.mock.calls.filter(([sql]) =>
        String(sql).includes("s.bond_program_id AS id"),
      );
      expect(programLookups).toHaveLength(1);
    });

    it("infers the series on sale once per (program, date) across the whole import", async () => {
      const { manager, query } = doubles([], {
        linked: [linkedId],
        onSale: ["series-1"],
      });
      await writeInvestments(manager, "user-1", {
        ...baseInput,
        transactions: [
          investment(),
          investment({ id: "22222222-2222-2222-2222-222222222222", handle: 2 }),
          investment({ id: "33333333-3333-3333-3333-333333333333", handle: 3 }),
          investment({
            id: "44444444-4444-4444-4444-444444444444",
            handle: 4,
            transactionDate: "2026-02-02",
          }),
        ],
      });
      const inferences = query.mock.calls.filter(([sql]) =>
        String(sql).includes("ORDER BY s.series_code"),
      );
      expect(inferences).toHaveLength(2);
    });

    it("leaves an unlinked security untouched: no inference, no ledger read, no count", async () => {
      const { manager, query, investments } = doubles([], {
        linked: [],
        onSale: ["series-1"],
      });
      const result = await writeInvestments(manager, "user-1", {
        ...baseInput,
        transactions: [
          investment(),
          investment({
            id: "22222222-2222-2222-2222-222222222222",
            handle: 2,
            action: InvestmentAction.ADD_SHARES,
            cashAmount: 0,
          }),
        ],
      });
      expect(investments.insert).toHaveBeenCalledWith([
        expect.objectContaining({ bondInstrumentId: null }),
        expect.objectContaining({ bondInstrumentId: null }),
      ]);
      expect(result.bondRowsWithoutSeries).toBe(0);
      const bondReads = query.mock.calls.filter(([sql]) =>
        /ORDER BY s.series_code|counterpart_account_id/.test(String(sql)),
      );
      expect(bondReads).toHaveLength(0);
    });

    it("refuses the import as a whole when a removal is not covered by the lots after it (OVER_REMOVAL), and not one that already was", async () => {
      const sell = {
        id: "sell-1",
        action: "SELL",
        status: "CLEARED",
        tx_date: "2026-02-01",
        quantity: "9",
        account_id: "aaaaaaaa-0000-0000-0000-000000000010",
        bond_instrument_id: null,
        counterpart_account_id: null,
      };
      const first = doubles([], {
        linked: [linkedId],
        onSale: ["series-1"],
        ledgers: [[], [sell]],
      });
      await expect(
        writeInvestments(first.manager, "user-1", {
          ...baseInput,
          transactions: [investment()],
        }),
      ).rejects.toMatchObject({ response: { errorCode: "OVER_REMOVAL" } });

      const already = doubles([], {
        linked: [linkedId],
        onSale: ["series-1"],
        ledgers: [[sell], [sell]],
      });
      await expect(
        writeInvestments(already.manager, "user-1", {
          ...baseInput,
          transactions: [investment()],
        }),
      ).resolves.toBeDefined();
    });
  });

  it("skips rows whose account was not created", async () => {
    const { manager, investments } = doubles();

    const result = await writeInvestments(manager, "user-1", {
      ...baseInput,
      transactions: [investment({ accountKey: "acct-77" })],
    });

    expect(result.investmentTransactionsCreated).toBe(0);
    expect(investments.insert).not.toHaveBeenCalled();
  });

  it("reports both the brokerage and the cash account as affected", async () => {
    const { manager } = doubles();

    const result = await writeInvestments(manager, "user-1", {
      ...baseInput,
      transactions: [investment()],
    });

    expect([...result.affectedAccountIds].sort()).toEqual([
      "aaaaaaaa-0000-0000-0000-000000000010",
      "aaaaaaaa-0000-0000-0000-000000000011",
    ]);
    expect([...result.brokerageAccountIds]).toEqual([
      "aaaaaaaa-0000-0000-0000-000000000010",
    ]);
  });

  it("falls back to the security symbol when Money recorded no memo", async () => {
    const { manager, investments } = doubles();

    await writeInvestments(manager, "user-1", {
      ...baseInput,
      transactions: [investment({ description: null })],
    });

    expect(investments.insert.mock.calls[0][0][0].description).toBe("VOO");
  });

  it("labels the cash leg with the activity when Money recorded no payee", async () => {
    // Issue #1204: Money files carry no payee on a trade, so every imported
    // cash leg rendered as a bare "-" in the register -- the one column that
    // could say why the money moved. The label is the same one a natively
    // entered and a QIF-imported trade already store.
    const { manager, transactions } = doubles();

    await writeInvestments(manager, "user-1", {
      ...baseInput,
      transactions: [investment()],
    });

    expect(transactions.insert.mock.calls[0][0][0]).toMatchObject({
      payeeId: null,
      payeeName: "Buy: VOO 10 @ $100.00",
    });
  });

  it("quotes the label in the currency the price and total are in", async () => {
    const { manager, transactions } = doubles();

    await writeInvestments(manager, "user-1", {
      ...baseInput,
      transactions: [investment({ securityCurrencyCode: "EUR" })],
    });

    expect(transactions.insert.mock.calls[0][0][0].payeeName).toBe(
      "Buy: VOO 10 @ €100.00",
    );
  });

  it("keeps the cash row in the account currency when the trade is in another", async () => {
    const { manager, transactions } = doubles();

    await writeInvestments(manager, "user-1", {
      ...baseInput,
      transactions: [
        investment({
          currencyCode: "CAD",
          securityCurrencyCode: "USD",
          exchangeRate: 1.25,
          totalAmount: 1000,
          price: 100,
          commission: 0,
          cashAmount: -1250,
        }),
      ],
    });

    expect(transactions.insert.mock.calls[0][0][0]).toMatchObject({
      amount: -1250,
      currencyCode: "CAD",
      exchangeRate: 1,
      payeeName: "Buy: VOO 10 @ $100.00",
    });
  });

  it("labels an income leg with its total rather than a unit price", async () => {
    const { manager, transactions } = doubles();

    await writeInvestments(manager, "user-1", {
      ...baseInput,
      transactions: [
        investment({
          action: InvestmentAction.DIVIDEND,
          quantity: null,
          price: null,
          commission: 0,
          totalAmount: 42.5,
          cashAmount: 42.5,
        }),
      ],
    });

    expect(transactions.insert.mock.calls[0][0][0].payeeName).toBe(
      "Dividend: VOO $42.50",
    );
  });

  it("says Unknown when the security handle resolves to nothing", async () => {
    const { manager, transactions } = doubles();

    await writeInvestments(manager, "user-1", {
      ...baseInput,
      symbolByHandle: new Map<number, string>(),
      transactions: [investment()],
    });

    expect(transactions.insert.mock.calls[0][0][0].payeeName).toBe(
      "Buy: Unknown 10 @ $100.00",
    );
  });

  it("carries Money's own payee onto the cash leg, and no category (investment charges spec 11.4)", async () => {
    const { manager, transactions } = doubles();

    await writeInvestments(manager, "user-1", {
      ...baseInput,
      payeeIdByHandle: new Map([[4, "payee-4"]]),
      payeeNameByHandle: new Map([[4, "Broker"]]),
      categoryIdByHandle: new Map([[9, "category-9"]]),
      categoryTypeById: new Map([["category-9", "income" as const]]),
      transactions: [
        investment({
          action: InvestmentAction.DIVIDEND,
          payeeHandle: 4,
          incomeCategoryHandle: 9,
        }),
      ],
    });

    // The synthesized label is a fallback, never an override: a payee the
    // user recorded in Money is not replaced by generated text.
    expect(transactions.insert.mock.calls[0][0][0]).toMatchObject({
      payeeId: "payee-4",
      payeeName: "Broker",
      categoryId: null,
    });
  });

  describe("an investment row's categories (docs/specs/investment-charges.md 7.4)", () => {
    const categories = {
      categoryIdByHandle: new Map([
        [8, "cat-dividends"],
        [15, "cat-withholding"],
        [16, "cat-fees"],
      ]),
      categoryTypeById: new Map([
        ["cat-dividends", "income" as const],
        ["cat-withholding", "expense" as const],
        ["cat-fees", "expense" as const],
      ]),
    };

    it("writes the KMyMoney dividend of 10.00 with a withholding split as gross 10.00, a charge of 2.50 and a deposit of 7.50, both categories set", async () => {
      const { manager, investments, transactions, charges } = doubles();

      const result = await writeInvestments(manager, "user-1", {
        ...baseInput,
        ...categories,
        transactions: [
          investment({
            action: InvestmentAction.DIVIDEND,
            quantity: null,
            price: 10,
            commission: 2.5,
            totalAmount: 7.5,
            cashAmount: 7.5,
            incomeCategoryHandle: 8,
            charges: [
              {
                kind: InvestmentChargeKind.FEE,
                amount: 2.5,
                categoryHandle: 15,
                memo: "Withholding tax",
              },
            ],
          }),
        ],
      });

      const row = investments.insert.mock.calls[0][0][0];
      expect(row).toMatchObject({
        action: InvestmentAction.DIVIDEND,
        totalAmount: 7.5,
        commission: 2.5,
        incomeCategoryId: "cat-dividends",
      });
      // The gross the row reports: total plus its charges.
      expect(row.totalAmount + row.commission).toBe(10);
      expect(transactions.insert.mock.calls[0][0][0]).toMatchObject({
        amount: 7.5,
        categoryId: null,
      });
      expect(charges.insert.mock.calls[0][0]).toEqual([
        {
          userId: "user-1",
          investmentTransactionId: row.id,
          kind: "FEE",
          amount: 2.5,
          categoryId: "cat-withholding",
          memo: "Withholding tax",
          sortOrder: 0,
          needsReview: false,
        },
      ]);
      expect(result.warnings).toEqual([]);
    });

    it("leaves off and reports a category of the wrong type, keeping every amount", async () => {
      const { manager, investments, charges } = doubles();

      const result = await writeInvestments(manager, "user-1", {
        ...baseInput,
        ...categories,
        transactions: [
          investment({
            handle: 42,
            action: InvestmentAction.DIVIDEND,
            commission: 3,
            totalAmount: 7,
            cashAmount: 7,
            // An Expense category as the income one, an Income one on a fee.
            incomeCategoryHandle: 16,
            charges: [
              {
                kind: InvestmentChargeKind.FEE,
                amount: 1,
                categoryHandle: 16,
                memo: null,
              },
              {
                kind: InvestmentChargeKind.FEE,
                amount: 2,
                categoryHandle: 8,
                memo: null,
              },
            ],
          }),
        ],
      });

      expect(investments.insert.mock.calls[0][0][0]).toMatchObject({
        incomeCategoryId: null,
        commission: 3,
        totalAmount: 7,
      });
      expect(
        charges.insert.mock.calls[0][0].map(
          (line: { amount: number; categoryId: string | null }) => [
            line.amount,
            line.categoryId,
          ],
        ),
      ).toEqual([
        [1, "cat-fees"],
        [2, null],
      ]);
      expect(result.warnings).toEqual([
        expect.objectContaining({
          code: "investmentCategoryNotHeld",
          detail: "income, fee",
          row: expect.objectContaining({ handle: 42 }),
        }),
      ]);
    });

    it.each([
      ["keeps an Income one", 8, "cat-dividends", []],
      ["reports an Expense one on the redemption's row", 16, null, [42]],
    ])(
      "writes a redemption's interest category on its companion: %s",
      async (_label, incomeCategoryHandle, stored, flagged) => {
        const { manager, investments } = doubles();
        const redemptionId = "11111111-1111-1111-1111-111111111111";
        const companionId = "22222222-2222-2222-2222-222222222222";

        const result = await writeInvestments(manager, "user-1", {
          ...baseInput,
          ...categories,
          transactions: [
            investment({
              id: redemptionId,
              handle: 42,
              action: InvestmentAction.REDEEM,
              linkedInvestmentId: companionId,
            }),
            investment({
              id: companionId,
              handle: null,
              action: InvestmentAction.INTEREST,
              cashAccountKey: null,
              cashAmount: 0,
              linkedInvestmentId: redemptionId,
              incomeCategoryHandle,
            }),
          ],
        });

        expect(
          investments.insert.mock.calls[0][0].map(
            (row: { incomeCategoryId: unknown }) => row.incomeCategoryId,
          ),
        ).toEqual([null, stored]);
        // The companion is no row of Money's: the redemption is what to open.
        expect(result.warnings.map((w) => [w.subject, w.row?.handle])).toEqual(
          flagged.map((handle) => [`transaction ${handle}`, handle]),
        );
      },
    );

    it("writes no income category on an action that takes none, and no category of an unread type", async () => {
      const { manager, investments } = doubles();

      await writeInvestments(manager, "user-1", {
        ...baseInput,
        ...categories,
        transactions: [
          investment({
            id: "11111111-1111-1111-1111-111111111111",
            incomeCategoryHandle: 8,
          }),
          investment({
            id: "22222222-2222-2222-2222-222222222222",
            action: InvestmentAction.DIVIDEND,
            incomeCategoryHandle: 8,
          }),
        ],
        categoryTypeById: new Map(),
      });

      const rows = investments.insert.mock.calls[0][0];
      expect(
        rows.map((row: { incomeCategoryId: unknown }) => row.incomeCategoryId),
      ).toEqual([null, null]);
    });
  });

  it("labels the leg rather than linking half a payee", async () => {
    // A handle that resolves to an id but no name (or the reverse) is not a
    // payee: writing one half leaves the register showing whichever survived.
    const { manager, transactions } = doubles();

    await writeInvestments(manager, "user-1", {
      ...baseInput,
      payeeIdByHandle: new Map([[4, "payee-4"]]),
      payeeNameByHandle: new Map<number, string>(),
      transactions: [investment({ payeeHandle: 4 })],
    });

    expect(transactions.insert.mock.calls[0][0][0]).toMatchObject({
      payeeId: null,
      payeeName: "Buy: VOO 10 @ $100.00",
    });
  });

  describe("a trade whose cash a banking row already records", () => {
    // Issues #1211 and #1212. Money paired the trade with a row it wrote in a
    // real account -- the chequing account that paid, or a leg of a paycheque.
    // That row is the cash movement, so writing a sleeve row as well is the
    // duplicate the user sees in the register.
    const FUNDING_ROW = "bbbbbbbb-0000-0000-0000-000000000001";
    const SPLIT_LEG = "cccccccc-0000-0000-0000-000000000001";

    it("writes the file's commission as one FEE line, after the row it belongs to (INV-CHARGE-001)", async () => {
      const { manager, investments, charges } = doubles();
      const order: string[] = [];
      investments.insert.mockImplementation(async () => {
        order.push("investment");
      });
      charges.insert.mockImplementation(async () => {
        order.push("charges");
      });

      await writeInvestments(manager, "user-1", {
        ...baseInput,
        transactions: [investment({})],
      });

      const row = investments.insert.mock.calls[0][0][0];
      expect(order).toEqual(["investment", "charges"]);
      expect(charges.insert.mock.calls[0][0]).toEqual([
        {
          userId: "user-1",
          investmentTransactionId: row.id,
          kind: "FEE",
          amount: row.commission,
          categoryId: null,
          memo: null,
          sortOrder: 0,
          needsReview: false,
        },
      ]);
    });

    it("adopts the funding row instead of writing a cash leg", async () => {
      const { manager, transactions, investments } = doubles();

      await writeInvestments(manager, "user-1", {
        ...baseInput,
        writtenTransactionIds: new Set([FUNDING_ROW]),
        transactions: [
          investment({
            cashAccountKey: "acct-11",
            fundingAccountKey: "acct-11",
            cashTransactionId: FUNDING_ROW,
          }),
        ],
      });

      expect(transactions.insert).not.toHaveBeenCalled();
      expect(investments.insert.mock.calls[0][0][0]).toMatchObject({
        transactionId: FUNDING_ROW,
        transactionSplitId: null,
        fundingAccountId: "aaaaaaaa-0000-0000-0000-000000000011",
      });
    });

    it("embeds itself in a split leg and writes no cash row anywhere", async () => {
      const { manager, transactions, investments } = doubles();

      const result = await writeInvestments(manager, "user-1", {
        ...baseInput,
        writtenSplitIds: new Set([SPLIT_LEG]),
        transactions: [
          investment({
            cashAccountKey: "acct-11",
            transactionSplitId: SPLIT_LEG,
          }),
        ],
      });

      expect(transactions.insert).not.toHaveBeenCalled();
      expect(result.cashTransactionsCreated).toBe(0);
      expect(investments.insert.mock.calls[0][0][0]).toMatchObject({
        transactionId: null,
        transactionSplitId: SPLIT_LEG,
        fundingAccountId: null,
      });
    });

    it("drops a reference to a row that was not written", async () => {
      // Both columns are foreign keys, so a dangling id aborts the whole
      // import rather than losing one row.
      const { manager, investments } = doubles();

      await writeInvestments(manager, "user-1", {
        ...baseInput,
        writtenTransactionIds: new Set<string>(),
        writtenSplitIds: new Set<string>(),
        transactions: [
          investment({
            cashAccountKey: "acct-11",
            cashTransactionId: FUNDING_ROW,
            transactionSplitId: SPLIT_LEG,
          }),
        ],
      });

      expect(investments.insert.mock.calls[0][0][0]).toMatchObject({
        transactionId: null,
        transactionSplitId: null,
      });
    });

    it("stores the rate the settlement happened at, not 1", async () => {
      // A trade funded from an account in another currency: 1 here would post
      // the cash unconverted.
      const { manager, investments } = doubles();

      await writeInvestments(manager, "user-1", {
        ...baseInput,
        writtenTransactionIds: new Set([FUNDING_ROW]),
        transactions: [
          investment({
            cashAccountKey: "acct-11",
            fundingAccountKey: "acct-11",
            cashTransactionId: FUNDING_ROW,
            exchangeRate: 1.3652,
          }),
        ],
      });

      expect(investments.insert.mock.calls[0][0][0]).toMatchObject({
        exchangeRate: 1.3652,
      });
    });
  });

  /**
   * Money's "Redeem CD/Bond" (`act` 30) is a REDEEM, and the code map asserting
   * that is not enough on its own: what the user sees is the row this writer
   * persists. The companion carrying the accrued interest is written beside it
   * with no cash row of its own, and the pair is linked by the same back-patch
   * pass a share transfer uses.
   */
  describe("a redemption carrying accrued interest", () => {
    const REDEMPTION = "22222222-2222-2222-2222-222222222222";
    const COMPANION = "33333333-3333-3333-3333-333333333333";

    const pair = (): MappedInvestmentTransaction[] => [
      investment({
        id: REDEMPTION,
        action: InvestmentAction.REDEEM,
        quantity: 10,
        price: 1000,
        commission: 25,
        totalAmount: 9975,
        cashAmount: 10062.5,
        linkedInvestmentId: COMPANION,
      }),
      investment({
        id: COMPANION,
        handle: null,
        action: InvestmentAction.INTEREST,
        quantity: null,
        price: 87.5,
        commission: 0,
        totalAmount: 87.5,
        cashAccountKey: null,
        cashAmount: 0,
        linkedInvestmentId: REDEMPTION,
      }),
    ];

    it("persists act=30 as REDEEM, not as a sale", async () => {
      const { manager, investments } = doubles();

      await writeInvestments(manager, "user-1", {
        ...baseInput,
        transactions: pair(),
      });

      const rows = investments.insert.mock.calls[0][0];
      expect(rows[0]).toMatchObject({
        id: REDEMPTION,
        action: InvestmentAction.REDEEM,
        totalAmount: 9975,
      });
    });

    it("writes one cash row, for the proceeds plus the interest", async () => {
      const { manager, transactions, investments } = doubles();

      const result = await writeInvestments(manager, "user-1", {
        ...baseInput,
        transactions: pair(),
      });

      expect(result.cashTransactionsCreated).toBe(1);
      expect(transactions.insert.mock.calls[0][0]).toHaveLength(1);
      expect(transactions.insert.mock.calls[0][0][0]).toMatchObject({
        accountId: "aaaaaaaa-0000-0000-0000-000000000011",
        amount: 10062.5,
      });
      expect(investments.insert.mock.calls[0][0][1]).toMatchObject({
        action: InvestmentAction.INTEREST,
        totalAmount: 87.5,
        transactionId: null,
      });
    });

    it("links the pair through the back-patch pass", async () => {
      const { manager, query } = doubles();

      const result = await writeInvestments(manager, "user-1", {
        ...baseInput,
        transactions: pair(),
      });

      expect(result.linksApplied).toBe(2);
      const linkCall = query.mock.calls.find(([sql]: [string]) =>
        String(sql).includes("linked_transaction_id"),
      );
      expect(linkCall?.[1]).toEqual(
        expect.arrayContaining([REDEMPTION, COMPANION]),
      );
    });
  });

  it("reports progress after every chunk", async () => {
    const { manager } = doubles();
    const onProgress = jest.fn().mockResolvedValue(undefined);

    await writeInvestments(manager, "user-1", {
      ...baseInput,
      transactions: [investment(), investment({ id: "b", handle: 2 })],
      onProgress,
    });

    expect(onProgress).toHaveBeenCalledWith(2, 2);
  });
});

import { randomUUID } from "node:crypto";
import { TestingModule } from "@nestjs/testing";
import { DataSource } from "typeorm";
import { ActionHistoryService } from "@/action-history/action-history.service";
import { addDaysYMD, formatDateYMD } from "@/common/date-utils";
import { withScopedDb } from "@/common/db/scoped-db";
import { withUserContext } from "@/common/db/with-context";
import { loadPriceSeries } from "@/common/time-series/price-series.util";
import { SecuritiesModule } from "@/securities/securities.module";
import { SecuritiesService } from "@/securities/securities.service";
import {
  SecurityPriceService,
  settlePendingPriceWrites,
} from "@/securities/security-price.service";
import { YahooFinanceService } from "@/securities/yahoo-finance.service";
import {
  TermDepositCompounding,
  TermDepositDayCount,
  TermDepositPaymentDay,
  TermDepositPaymentFrequency,
} from "@/term-deposits/entities/term-deposit.entity";
import {
  cleanTables,
  createIntegrationModule,
  createTestUserDirect,
} from "../helpers/integration-setup";
import { holdLock, waitForLockWaiters } from "../helpers/race";
import { createTestAccount } from "../helpers/test-factories";

/**
 * A GIC's contract terms written with its security, undone and redone, against
 * a real database (docs/specs/term-deposits.md section 4). All figures are
 * invented.
 */
describe("Term deposit writes (integration)", () => {
  let module: TestingModule;
  let dataSource: DataSource;
  let securities: SecuritiesService;
  let prices: SecurityPriceService;
  let history: ActionHistoryService;
  let userId: string;

  const asUser = <T>(fn: () => Promise<T>, id = userId): Promise<T> =>
    withUserContext(id, fn);

  const rowOf = async (securityId: string) => {
    const [row] = await dataSource.query(
      `SELECT id, user_id, previous_id, contract_number, annual_rate::float8,
              TO_CHAR(issue_date, 'YYYY-MM-DD') AS issue_date,
              TO_CHAR(maturity_date, 'YYYY-MM-DD') AS maturity_date,
              payment_frequency, payment_day, compounding, day_count
         FROM term_deposits WHERE security_id = $1`,
      [securityId],
    );
    return row ?? null;
  };
  const typeOf = async (securityId: string) =>
    (
      await dataSource.query(
        `SELECT security_type FROM securities WHERE id = $1`,
        [securityId],
      )
    )[0]?.security_type;
  const newestEntry = async (): Promise<string | undefined> =>
    (
      await dataSource.query(
        `SELECT id FROM action_history ORDER BY created_at DESC LIMIT 1`,
      )
    )[0]?.id;

  /** Run a write and wait for its undo entry, which is written after it answers. */
  const recorded = async <T>(write: () => Promise<T>): Promise<T> => {
    const before = await newestEntry();
    const result = await asUser(write);
    for (let attempt = 0; attempt < 100; attempt++) {
      const newest = await newestEntry();
      if (newest && newest !== before) return result;
      await new Promise((resolve) => setTimeout(resolve, 50));
    }
    throw new Error("Timed out waiting for the undo entry");
  };
  let symbols = 0;
  const create = (termDeposit?: object | null, over: object = {}) =>
    recorded(() =>
      securities.create(userId, {
        symbol: `GIC-${++symbols}`,
        name: "Sample GIC",
        securityType: "GIC",
        currencyCode: "USD",
        ...(termDeposit === undefined ? {} : { termDeposit }),
        ...over,
      } as never),
    );
  const update = (id: string, dto: object) =>
    recorded(() => securities.update(userId, id, dto as never));
  const undo = () => asUser(() => history.undo(userId));
  const redo = () => asUser(() => history.redo(userId));

  /** Every term filled in. */
  const FULL = {
    contractNumber: "SAMPLE-0001",
    annualRate: 3.5,
    issueDate: "2025-09-24",
    maturityDate: "2026-09-24",
    paymentFrequency: TermDepositPaymentFrequency.MONTHLY,
    paymentDay: TermDepositPaymentDay.MONTH_END,
    compounding: TermDepositCompounding.NONE,
    dayCount: TermDepositDayCount.THIRTY_360,
  };

  beforeAll(async () => {
    module = await createIntegrationModule([SecuritiesModule]);
    dataSource = module.get(DataSource);
    securities = module.get(SecuritiesService);
    prices = module.get(SecurityPriceService);
    history = module.get(ActionHistoryService, { strict: false });
  });

  afterAll(async () => {
    await module.close();
  });

  let fetchSpy: jest.SpyInstance;
  beforeEach(async () => {
    fetchSpy = jest
      .spyOn(global, "fetch")
      .mockRejectedValue(new Error("no network in tests"));
    await cleanTables(dataSource, [
      "action_history",
      "term_deposits",
      "securities",
      "users",
    ]);
    await dataSource.query(
      `INSERT INTO currencies (code, name, symbol, decimal_places) VALUES ('USD', 'US Dollar', '$', 2) ON CONFLICT DO NOTHING`,
    );
    userId = (await createTestUserDirect(dataSource)).id;
  });
  afterEach(() => fetchSpy.mockRestore());

  describe("writing", () => {
    it("saves a GIC with no terms as before: no row and no asset class", async () => {
      const gic = await create();
      expect(await rowOf(gic.id)).toBeNull();
      expect(gic.assetWeightings).toBeNull();
      expect(gic.termDeposit).toBeNull();
    });

    it("saves a maturity date alone, the rest unknown", async () => {
      const gic = await create({ maturityDate: "2026-09-24" });
      expect(await rowOf(gic.id)).toMatchObject({
        user_id: userId,
        maturity_date: "2026-09-24",
        issue_date: null,
        annual_rate: null,
        day_count: null,
      });
      expect(gic.assetWeightings).toBeNull();
    });

    it("keeps the day count unstated until one is chosen", async () => {
      const { dayCount: _unstated, ...rest } = FULL;
      const gic = await create(rest);
      expect((await rowOf(gic.id))?.day_count).toBeNull();
      expect(gic.termDeposit?.dayCount).toBeNull();

      const edited = await update(gic.id, { termDeposit: { annualRate: 4 } });
      expect(edited.termDeposit?.dayCount).toBeNull();
      expect((await rowOf(gic.id))?.day_count).toBeNull();

      const dayCount = TermDepositDayCount.ACTUAL_365_366;
      await update(gic.id, { termDeposit: { dayCount } });
      expect((await rowOf(gic.id))?.day_count).toBe(dayCount);
      await update(gic.id, { termDeposit: { dayCount: null } });
      expect((await rowOf(gic.id))?.day_count).toBeNull();
    });

    it("starts a new GIC in the class its length suggests, unless one was sent", async () => {
      const short = await create(FULL, { assetWeightings: [] });
      expect(short.assetWeightings).toEqual([{ name: "Cash", weight: 1 }]);
      const long = await create({ ...FULL, maturityDate: "2030-09-24" });
      expect(long.assetWeightings).toEqual([
        { name: "Fixed Income", weight: 1 },
      ]);
      const own = await create(FULL, {
        assetWeightings: [{ name: "Ladder", weight: 1 }],
      });
      expect(own.assetWeightings).toEqual([{ name: "Ladder", weight: 1 }]);
    });

    it("gives an existing GIC no asset class when terms are added", async () => {
      const gic = await create();
      const saved = await update(gic.id, { termDeposit: FULL });
      expect(saved.assetWeightings).toBeNull();
      expect(saved.termDeposit).toMatchObject(FULL);
    });

    it("leaves omitted terms, clears null ones, and removes them all on null", async () => {
      const gic = await create(FULL);
      await update(gic.id, { name: "Renamed" });
      expect(await rowOf(gic.id)).toMatchObject({ annual_rate: 3.5 });
      await update(gic.id, {
        termDeposit: { annualRate: 4, contractNumber: null },
      });
      expect(await rowOf(gic.id)).toMatchObject({
        annual_rate: 4,
        contract_number: null,
        maturity_date: "2026-09-24",
      });
      await update(gic.id, { termDeposit: null });
      expect(await rowOf(gic.id)).toBeNull();
    });

    it("stores compounding beside a periodic payment", async () => {
      const gic = await create({
        ...FULL,
        compounding: TermDepositCompounding.SEMI_ANNUAL,
      });
      expect(await rowOf(gic.id)).toMatchObject({
        compounding: "SEMI_ANNUAL",
        payment_frequency: "MONTHLY",
      });
    });

    it("answers the terms with the security", async () => {
      const gic = await create(FULL);
      expect(
        (await asUser(() => securities.findOneWithTermDeposit(userId, gic.id)))
          .termDeposit,
      ).toMatchObject({ ...FULL, previousId: null });
    });
  });

  describe("refusing, with nothing written", () => {
    it("refuses a payment day when interest is paid at maturity", async () => {
      const atMaturity = {
        ...FULL,
        paymentFrequency: TermDepositPaymentFrequency.AT_MATURITY,
      };
      await expect(
        asUser(() =>
          securities.create(userId, {
            symbol: "REFUSED",
            name: "Sample GIC",
            securityType: "GIC",
            currencyCode: "USD",
            termDeposit: atMaturity,
          } as never),
        ),
      ).rejects.toThrow(/payment day applies only/);
      expect(
        await dataSource.query(`SELECT 1 FROM securities WHERE symbol = $1`, [
          "REFUSED",
        ]),
      ).toEqual([]);

      // The stored payment day counts too, and the rename goes with the refusal.
      const gic = await create(FULL);
      const before = await rowOf(gic.id);
      await expect(
        asUser(() =>
          securities.update(userId, gic.id, {
            name: "Renamed",
            termDeposit: {
              paymentFrequency: TermDepositPaymentFrequency.AT_MATURITY,
            },
          } as never),
        ),
      ).rejects.toThrow(/payment day applies only/);
      expect(await rowOf(gic.id)).toEqual(before);
      expect(
        (await asUser(() => securities.findOne(userId, gic.id))).name,
      ).toBe("Sample GIC");

      await update(gic.id, {
        termDeposit: {
          paymentFrequency: TermDepositPaymentFrequency.AT_MATURITY,
          paymentDay: null,
        },
      });
      expect(await rowOf(gic.id)).toMatchObject({
        payment_frequency: "AT_MATURITY",
        payment_day: null,
      });
    });

    it("refuses a new date against the stored other one", async () => {
      const gic = await create(FULL);
      await expect(
        asUser(() =>
          securities.update(userId, gic.id, {
            termDeposit: { maturityDate: "2025-09-24" },
          } as never),
        ),
      ).rejects.toThrow(/after the issue date/);
      expect((await rowOf(gic.id)).maturity_date).toBe("2026-09-24");
    });

    it("refuses terms on another type", async () => {
      const stock = await create(undefined, { securityType: "STOCK" });
      await expect(
        asUser(() =>
          securities.update(userId, stock.id, { termDeposit: FULL } as never),
        ),
      ).rejects.toThrow(/type GIC/);
      expect(await rowOf(stock.id)).toBeNull();
    });

    it("refuses a predecessor that is missing, another person's, or loops", async () => {
      const first = await create(FULL);
      const firstTerm = (await rowOf(first.id)).id;
      const second = await create({ ...FULL, previousId: firstTerm });
      const secondTerm = (await rowOf(second.id)).id;
      const link = (previousId: string) => () =>
        asUser(() =>
          securities.update(userId, first.id, {
            termDeposit: { previousId },
          } as never),
        );
      await expect(link(randomUUID())()).rejects.toThrow(/not found/);
      await expect(link(firstTerm)()).rejects.toThrow(/cannot renew/);
      await expect(link(secondTerm)()).rejects.toThrow(/cannot renew/);

      const other = (await createTestUserDirect(dataSource)).id;
      const theirs = await asUser(
        () =>
          securities.create(other, {
            symbol: "THEIRS",
            name: "Sample GIC",
            securityType: "GIC",
            currencyCode: "USD",
            termDeposit: FULL,
          } as never),
        other,
      );
      await expect(link((await rowOf(theirs.id)).id)()).rejects.toThrow(
        /not found/,
      );
      expect((await rowOf(first.id)).previous_id).toBeNull();
    });

    it("lets only one of two edits link two terms to each other (INV-GIC-007)", async () => {
      for (let round = 0; round < 5; round++) {
        const a = await create(FULL);
        const b = await create(FULL);
        const [aTerm, bTerm] = [(await rowOf(a.id)).id, (await rowOf(b.id)).id];
        const outcomes = await Promise.allSettled([
          asUser(() =>
            securities.update(userId, a.id, {
              termDeposit: { previousId: bTerm },
            } as never),
          ),
          asUser(() =>
            securities.update(userId, b.id, {
              termDeposit: { previousId: aTerm },
            } as never),
          ),
        ]);
        expect(outcomes.map((o) => o.status).sort()).toEqual([
          "fulfilled",
          "rejected",
        ]);
        const refused = outcomes.find((o) => o.status === "rejected");
        expect(String((refused as PromiseRejectedResult).reason)).toMatch(
          /cannot renew/,
        );
      }
    });
  });

  describe("beside a write to the GIC it renews", () => {
    /** `next` renews `first`, and its term sorts before the one it renews. */
    const renewal = async () => {
      const first = await create(FULL);
      const next = await create(FULL);
      await dataSource.query(
        `UPDATE term_deposits SET id = '00000000-0000-4000-8000-000000000001'
          WHERE security_id = $1`,
        [next.id],
      );
      const firstTerm = (await rowOf(first.id)).id;
      await update(next.id, { termDeposit: { previousId: firstTerm } });
      return { first, firstTerm, next, nextTerm: (await rowOf(next.id)).id };
    };

    it("edits a term while the one it renews is deleted, and leaves the link cleared", async () => {
      const { first, next } = await renewal();
      const deletion = await holdLock(
        dataSource,
        `DELETE FROM securities WHERE id = $1`,
        [first.id],
      );
      const edit = update(next.id, { termDeposit: { annualRate: 4 } });
      edit.catch(() => undefined);
      try {
        await waitForLockWaiters(dataSource, 1, { blockedBy: deletion });
      } finally {
        await deletion.release();
      }
      await edit;
      expect(await rowOf(next.id)).toMatchObject({
        annual_rate: 4,
        previous_id: null,
      });
    });

    it("records a link saved while the terms are being removed, so undo restores it", async () => {
      const first = await create(FULL);
      const next = await create(FULL);
      const firstTerm = (await rowOf(first.id)).id;
      const linking = await holdLock(
        dataSource,
        `UPDATE term_deposits SET previous_id = $1 WHERE security_id = $2`,
        [firstTerm, next.id],
      );
      const removal = update(first.id, { termDeposit: null });
      removal.catch(() => undefined);
      try {
        await waitForLockWaiters(dataSource, 1, { blockedBy: linking });
      } finally {
        await linking.release();
      }
      await removal;
      expect((await rowOf(next.id)).previous_id).toBeNull();
      await undo();
      expect((await rowOf(next.id)).previous_id).toBe(firstTerm);
    });

    it.each([
      [
        "a delete",
        (id: string) => recorded(() => securities.remove(userId, id)),
      ],
      ["a type change", (id: string) => update(id, { securityType: "STOCK" })],
      [
        "the undo of its creation",
        async (id: string) => {
          await dataSource.query(
            `DELETE FROM action_history WHERE entity_id <> $1`,
            [id],
          );
          return undo();
        },
      ],
    ])(
      "locks the terms in id order before %s, so it cannot deadlock",
      async (_name, write) => {
        const { first, firstTerm, next, nextTerm } = await renewal();
        const held = await holdLock(
          dataSource,
          `SELECT id FROM term_deposits WHERE id = $1 FOR UPDATE`,
          [nextTerm],
        );
        const removal: Promise<unknown> = write(first.id);
        removal.catch(() => undefined);
        try {
          await waitForLockWaiters(dataSource, 1, { blockedBy: held });
          // Waiting for the first lock, it holds none of the later ones.
          await expect(
            dataSource.query(
              `SELECT id FROM term_deposits WHERE id = $1 FOR UPDATE NOWAIT`,
              [firstTerm],
            ),
          ).resolves.toHaveLength(1);
        } finally {
          await held.release();
        }
        await removal;
        expect(await rowOf(first.id)).toBeNull();
        expect((await rowOf(next.id)).previous_id).toBeNull();
      },
    );
  });

  describe("undo and redo", () => {
    /** Three terms in a row; the middle one has a link each way. */
    const chainOfThree = async () => {
      const first = await create(FULL);
      const middle = await create({
        ...FULL,
        previousId: (await rowOf(first.id)).id,
      });
      const last = await create({
        ...FULL,
        previousId: (await rowOf(middle.id)).id,
      });
      return { first, middle, last };
    };

    it("brings every term back exactly when a type change away is undone", async () => {
      const { middle, last } = await chainOfThree();
      const before = await rowOf(middle.id);
      const lastBefore = await rowOf(last.id);
      expect(before).toMatchObject({
        previous_id: expect.any(String),
        day_count: "THIRTY_360",
        payment_day: "MONTH_END",
      });

      await update(middle.id, { securityType: "OTHER" });
      expect(await rowOf(middle.id)).toBeNull();
      expect((await rowOf(last.id)).previous_id).toBeNull();

      await undo();
      expect(await typeOf(middle.id)).toBe("GIC");
      expect(await rowOf(middle.id)).toEqual(before);
      // The deposit that renewed it is linked to it again.
      expect(await rowOf(last.id)).toEqual(lastBefore);

      await redo();
      expect(await typeOf(middle.id)).toBe("OTHER");
      expect(await rowOf(middle.id)).toBeNull();

      await undo();
      expect(await rowOf(middle.id)).toEqual(before);
      expect(await rowOf(last.id)).toEqual(lastBefore);
    });

    it("lets a form that resends the terms change the type away", async () => {
      const gic = await create(FULL);
      const before = await rowOf(gic.id);
      await update(gic.id, { securityType: "OTHER", termDeposit: FULL });
      expect(await rowOf(gic.id)).toBeNull();
      await undo();
      expect(await rowOf(gic.id)).toEqual(before);
    });

    it("undoes and redoes a type change to GIC with terms", async () => {
      const other = await create(undefined, { securityType: "OTHER" });
      await update(other.id, { securityType: "GIC", termDeposit: FULL });
      const after = await rowOf(other.id);
      expect(after).not.toBeNull();
      await undo();
      expect(await typeOf(other.id)).toBe("OTHER");
      expect(await rowOf(other.id)).toBeNull();
      await redo();
      expect(await typeOf(other.id)).toBe("GIC");
      expect(await rowOf(other.id)).toEqual(after);
    });

    it("undoes and redoes an edit of the terms, their first entry and their removal", async () => {
      const gic = await create();
      await update(gic.id, { termDeposit: FULL });
      const added = await rowOf(gic.id);
      await update(gic.id, { termDeposit: { annualRate: 4 } });
      const edited = await rowOf(gic.id);
      await update(gic.id, { termDeposit: null });

      await undo();
      expect(await rowOf(gic.id)).toEqual(edited);
      await undo();
      expect(await rowOf(gic.id)).toEqual(added);
      await undo();
      expect(await rowOf(gic.id)).toBeNull();
      await redo();
      expect(await rowOf(gic.id)).toEqual(added);
      await redo();
      expect(await rowOf(gic.id)).toEqual(edited);
      await redo();
      expect(await rowOf(gic.id)).toBeNull();
    });

    it("brings the terms back with a deleted security, and with a redone creation", async () => {
      const { middle, last } = await chainOfThree();
      const before = await rowOf(middle.id);
      const lastBefore = await rowOf(last.id);
      await recorded(() => securities.remove(userId, middle.id));
      expect((await rowOf(last.id)).previous_id).toBeNull();
      await undo();
      expect(await rowOf(middle.id)).toEqual(before);
      expect(await rowOf(last.id)).toEqual(lastBefore);

      const gic = await create(FULL);
      const created = await rowOf(gic.id);
      await undo();
      expect(await typeOf(gic.id)).toBeUndefined();
      await redo();
      expect(await rowOf(gic.id)).toEqual(created);
    });

    it("drops only the link to a predecessor that has gone since", async () => {
      const { first, middle } = await chainOfThree();
      const before = await rowOf(middle.id);
      await update(middle.id, { securityType: "OTHER" });
      // Removed behind the history's back, so no later entry stands in the way.
      await dataSource.query(
        `DELETE FROM term_deposits WHERE security_id = $1`,
        [first.id],
      );
      await undo();
      expect(await rowOf(middle.id)).toEqual({ ...before, previous_id: null });
    });

    it("brings the asset class back together with the terms", async () => {
      const allocationOf = async (id: string) =>
        (
          await dataSource.query(
            `SELECT asset_weightings FROM securities WHERE id = $1`,
            [id],
          )
        )[0]?.asset_weightings;
      const cash = [{ name: "Cash", weight: 1 }];
      const both = async (id: string) => ({
        type: await typeOf(id),
        terms: await rowOf(id),
        allocation: await allocationOf(id),
      });

      const gic = await create(FULL);
      const before = await both(gic.id);
      expect(before.allocation).toEqual(cash);

      // A type with no allocation of its own drops both.
      await update(gic.id, { securityType: "STOCK" });
      const asStock = { type: "STOCK", terms: null, allocation: null };
      expect(await both(gic.id)).toEqual(asStock);
      await undo();
      expect(await both(gic.id)).toEqual(before);
      await redo();
      expect(await both(gic.id)).toEqual(asStock);
      await undo();

      // An allocation edited together with a term.
      await update(gic.id, {
        assetWeightings: [
          { name: "Cash", weight: 0.4 },
          { name: "Fixed Income", weight: 0.6 },
        ],
        termDeposit: { annualRate: 4 },
      });
      const edited = await both(gic.id);
      await undo();
      expect(await both(gic.id)).toEqual(before);
      await redo();
      expect(await both(gic.id)).toEqual(edited);

      // Deleted and brought back, then a creation undone and redone.
      await recorded(() => securities.remove(userId, gic.id));
      await undo();
      expect(await both(gic.id)).toEqual(edited);

      const second = await create(FULL);
      const created = await both(second.id);
      expect(created.allocation).toEqual(cash);
      await undo();
      expect(await typeOf(second.id)).toBeUndefined();
      await redo();
      expect(await both(second.id)).toEqual(created);
    });

    it("leaves the terms alone when the entry did not change them", async () => {
      const gic = await create(FULL);
      const before = await rowOf(gic.id);
      await update(gic.id, { name: "Renamed" });
      await undo();
      expect(await rowOf(gic.id)).toEqual(before);
    });
  });

  it("sends no quote provider request for a GIC (INV-GIC-003)", async () => {
    const gic = await create(FULL, { quoteProvider: "yahoo" });
    const row = await asUser(() => securities.findOne(userId, gic.id));
    await asUser(async () => {
      await prices.backfillSecurityRange(row, "max", { force: true });
      await prices.refreshPricesForSecurities([gic.id]);
      const answer = await prices.backfillSecurityHoldingPeriod(userId, gic.id);
      expect(answer.success).toBe(false);
      expect(answer.error).toMatch(/no market price/);
    });
    expect(fetchSpy).not.toHaveBeenCalled();
  });

  describe("prices fetched under another type (INV-GIC-003)", () => {
    let bars: jest.SpyInstance;
    const today = formatDateYMD(new Date());
    const day = (ago: number) => addDaysYMD(today, -ago);
    const bar = (date: string, close: number) => ({
      date: new Date(`${date}T00:00:00.000Z`),
      open: close,
      high: close,
      low: close,
      close,
      adjClose: close,
      volume: 10,
    });

    beforeEach(() => {
      bars = jest
        .spyOn(
          module.get(YahooFinanceService, { strict: false }),
          "fetchHistoricalSeries",
        )
        .mockResolvedValue({
          prices: [bar(day(3), 41), bar(day(2), 42)],
          currencyCode: "USD",
        } as never);
    });
    afterEach(async () => {
      await settlePendingPriceWrites();
      bars.mockRestore();
    });

    const stored = async (id: string): Promise<string[]> =>
      (
        await dataSource.query(
          `SELECT source || ' ' || close_price::float8 AS price
             FROM security_prices WHERE security_id = $1 ORDER BY price_date`,
          [id],
        )
      ).map((row: { price: string }) => row.price);

    /** Its trade's day was taken by a provider's price. */
    const pricedAsOther = async (): Promise<string> => {
      const sec = await create(undefined, {
        securityType: "OTHER",
        skipPriceUpdates: true,
      });
      await settlePendingPriceWrites();
      const account = await createTestAccount(dataSource, userId, {
        name: "Sample brokerage",
        currencyCode: "USD",
      });
      await dataSource.query(
        `INSERT INTO investment_transactions
           (user_id, account_id, security_id, action, transaction_date,
            quantity, price, total_amount, exchange_rate)
         VALUES ($1, $2, $3, 'BUY', $4, 10, 100, 1000, 1)`,
        [userId, account.id, sec.id, day(9)],
      );
      await dataSource.query(
        `UPDATE securities SET skip_price_updates = false WHERE id = $1`,
        [sec.id],
      );
      await dataSource.query(
        `INSERT INTO security_prices (security_id, price_date, close_price, source)
         VALUES ($1, $2, 40, 'yahoo_finance'), ($1, $3, 101, 'manual'),
                ($1, $4, 102, 'mny_import'), ($1, $5, 43, 'msn_finance')`,
        [sec.id, day(9), day(8), day(7), day(6)],
      );
      return sec.id;
    };
    const OWN = ["buy 100", "manual 101", "mny_import 102"];
    const FETCHED = ["yahoo_finance 41", "yahoo_finance 42"];

    it("go when it becomes a GIC, by edit and by redo, and are fetched again on undo", async () => {
      const id = await pricedAsOther();

      await update(id, { securityType: "GIC", termDeposit: FULL });
      await settlePendingPriceWrites();
      expect(await stored(id)).toEqual(OWN);
      expect(bars).not.toHaveBeenCalled();

      await undo();
      await settlePendingPriceWrites();
      expect(await typeOf(id)).toBe("OTHER");
      expect(await stored(id)).toEqual([...OWN, ...FETCHED]);

      bars.mockClear();
      await redo();
      await settlePendingPriceWrites();
      expect(await typeOf(id)).toBe("GIC");
      expect(await stored(id)).toEqual(OWN);
      expect(bars).not.toHaveBeenCalled();
    });

    it("go when a change away from GIC is undone", async () => {
      const gic = await create(FULL);
      await update(gic.id, { securityType: "ETF" });
      await settlePendingPriceWrites();
      expect(await stored(gic.id)).toEqual(FETCHED);

      await undo();
      await settlePendingPriceWrites();
      expect(await stored(gic.id)).toEqual([]);
      expect((await rowOf(gic.id)).contract_number).toBe("SAMPLE-0001");
    });

    it("are not fetched on undo while updates are switched off", async () => {
      const id = await pricedAsOther();
      await dataSource.query(
        `UPDATE securities SET skip_price_updates = true WHERE id = $1`,
        [id],
      );
      await update(id, { securityType: "GIC" });
      await undo();
      await settlePendingPriceWrites();
      expect(await stored(id)).toEqual(OWN);
      expect(bars).not.toHaveBeenCalled();
    });

    it("leave no trade price in the old currency when the currency changes too", async () => {
      const sec = await create(undefined, {
        securityType: "ETF",
        skipPriceUpdates: true,
      });
      const trade = async (
        currencyCode: string,
        ago: number,
        price: number,
        rate: number,
      ) => {
        const account = await createTestAccount(dataSource, userId, {
          name: `Sample ${currencyCode} brokerage ${ago}`,
          currencyCode,
        });
        await dataSource.query(
          `INSERT INTO investment_transactions
             (user_id, account_id, security_id, action, transaction_date,
              quantity, price, total_amount, exchange_rate)
           VALUES ($1, $2, $3, 'BUY', $4, 10, $5, $6, $7)`,
          [
            userId,
            account.id,
            sec.id,
            day(ago),
            price,
            price * 10 * rate,
            rate,
          ],
        );
      };
      // Priced in USD: one settled in USD, one converted into CAD at its rate.
      await trade("USD", 9, 100, 1);
      await trade("CAD", 8, 110, 1.35);
      await dataSource.query(
        `INSERT INTO security_prices (security_id, price_date, close_price, source)
         VALUES ($1, $2, 100, 'buy'), ($1, $3, 109, 'yahoo_finance'),
                ($1, $4, 101, 'manual')`,
        [sec.id, day(9), day(8), day(7)],
      );

      await update(sec.id, { securityType: "GIC", currencyCode: "CAD" });
      await settlePendingPriceWrites();
      expect(await stored(sec.id)).toEqual(["manual 101"]);

      // A trade priced in CAD while it is a GIC in CAD.
      await trade("CAD", 5, 140, 1);
      await asUser(() => prices.upsertTransactionPrice(sec.id, day(5)));
      expect(await stored(sec.id)).toEqual(["manual 101", "buy 140"]);

      await undo();
      await settlePendingPriceWrites();
      expect(await typeOf(sec.id)).toBe("ETF");
      expect(await stored(sec.id)).toEqual(["buy 100", "manual 101"]);

      await redo();
      await settlePendingPriceWrites();
      expect(await typeOf(sec.id)).toBe("GIC");
      expect(await stored(sec.id)).toEqual(["manual 101", "buy 140"]);
    });

    it("leave no adjusted close behind on a price corrected by hand", async () => {
      const sec = await create(undefined, {
        securityType: "ETF",
        skipPriceUpdates: true,
      });
      await dataSource.query(
        `UPDATE securities SET skip_price_updates = false WHERE id = $1`,
        [sec.id],
      );
      await dataSource.query(
        `INSERT INTO security_prices
           (security_id, price_date, close_price, adjusted_close, source)
         VALUES ($1, $2, 40, 38, 'yahoo_finance'),
                ($1, $3, 42, 39, 'yahoo_finance')`,
        [sec.id, day(4), day(3)],
      );
      // Corrected through the app, on a day the provider answers for too.
      const typed = (date: string, closePrice: number) =>
        asUser(() =>
          prices.createManualPrice(
            sec.id,
            { priceDate: date, closePrice },
            userId,
          ),
        );
      await typed(day(3), 50);
      const adjusted = async () =>
        (
          await dataSource.query(
            `SELECT adjusted_close::float8 AS adjusted FROM security_prices
              WHERE security_id = $1 AND price_date = $2`,
            [sec.id, day(3)],
          )
        )[0].adjusted;
      expect(await adjusted()).toBe(39);
      const series = async () =>
        (
          await asUser(() =>
            withScopedDb(dataSource, (m) =>
              loadPriceSeries(m, {
                table: "security_prices",
                ids: [sec.id],
                fromDate: day(30),
              }),
            ),
          )
        ).get(sec.id);

      for (const change of [
        () => update(sec.id, { securityType: "GIC" }),
        redo,
      ]) {
        await change();
        await settlePendingPriceWrites();
        expect(await stored(sec.id)).toEqual(["manual 50"]);
        expect(await adjusted()).toBeNull();

        await undo();
        await settlePendingPriceWrites();
        expect(await typeOf(sec.id)).toBe("ETF");
        // The provider's price for the same day does not replace the typed one.
        expect(await stored(sec.id)).toEqual(["manual 50", "yahoo_finance 42"]);
      }

      await redo();
      await typed(day(1), 51);
      expect(await series()).toEqual({
        points: [
          { date: day(3), close: 50 },
          { date: day(1), close: 51 },
        ],
        basis: "RAW",
      });
    });

    /** Stops the change to GIC once it has cleared the prices, before it commits. */
    const pauseOnceCleared = () => {
      let clearedInEdit!: () => void;
      const cleared = new Promise<void>((resolve) => {
        clearedInEdit = resolve;
      });
      let goOn!: () => void;
      const parked = new Promise<void>((resolve) => {
        goOn = resolve;
      });
      const derive = jest
        .spyOn(prices, "rederiveTradePrices")
        .mockImplementationOnce(async (securityId, currencyChanged) => {
          clearedInEdit();
          await parked;
          derive.mockRestore();
          await prices.rederiveTradePrices(securityId, currencyChanged);
        });
      return { cleared, goOn: () => goOn() };
    };

    // An insert locks the security only after its row exists, so without a lock
    // taken first the two writes for one day would wait on each other.
    it.each([
      [
        "a trade's price",
        (id: string) => prices.upsertTransactionPrice(id, day(9)),
        "buy 100",
      ],
      [
        "a typed price",
        (id: string) =>
          prices.createManualPrice(
            id,
            { priceDate: day(9), closePrice: 99 },
            userId,
          ),
        "manual 99",
      ],
    ])(
      "do not deadlock with %s saved for the same day",
      async (_name, write, kept) => {
        const id = await pricedAsOther();
        // A stored row would park the insert before it holds anything.
        await dataSource.query(
          `DELETE FROM security_prices WHERE security_id = $1 AND price_date = $2`,
          [id, day(9)],
        );
        const { cleared, goOn } = pauseOnceCleared();
        const edit = update(id, { securityType: "GIC" });
        edit.catch(() => undefined);
        await cleared;
        const writing = asUser<unknown>(() => write(id));
        writing.catch(() => undefined);
        try {
          await waitForLockWaiters(dataSource, 1);
        } finally {
          goOn();
        }
        await expect(Promise.all([edit, writing])).resolves.toHaveLength(2);
        await settlePendingPriceWrites();
        expect(await typeOf(id)).toBe("GIC");
        expect(await stored(id)).toEqual([kept, ...OWN.slice(1)]);
      },
    );

    it("do not come back when one is edited while it is being deleted", async () => {
      const id = await pricedAsOther();
      const [{ id: priceId }] = await dataSource.query(
        `SELECT id FROM security_prices
          WHERE security_id = $1 AND source = 'msn_finance'`,
        [id],
      );
      const { cleared, goOn } = pauseOnceCleared();
      const edit = update(id, { securityType: "GIC" });
      edit.catch(() => undefined);
      await cleared;
      const correction = asUser(() =>
        prices.updatePrice(id, Number(priceId), { closePrice: 50 }, userId),
      );
      correction.catch(() => undefined);
      try {
        await waitForLockWaiters(dataSource, 1);
      } finally {
        goOn();
      }
      await edit;
      // Told that the price is gone, rather than that it was saved.
      await expect(correction).rejects.toThrow(/price not found/);
      await settlePendingPriceWrites();
      expect(await stored(id)).toEqual(OWN);
    });

    it("change with the type or not at all, trade price included", async () => {
      const id = await pricedAsOther();
      const before = await stored(id);
      // Fails after the prices are cleared and the trade price is written.
      const failing = jest
        .spyOn(prices, "rederiveTradePrices")
        .mockImplementation(async (securityId, currencyChanged) => {
          failing.mockRestore();
          await prices.rederiveTradePrices(securityId, currencyChanged);
          expect(
            await withScopedDb(dataSource, (m) =>
              m.query(
                `SELECT source FROM security_prices
                  WHERE security_id = $1 AND source = 'buy'`,
                [securityId],
              ),
            ),
          ).toHaveLength(1);
          throw new Error("stopped before the commit");
        });
      await expect(
        asUser(() => securities.update(userId, id, { securityType: "GIC" })),
      ).rejects.toThrow("stopped before the commit");
      expect(await typeOf(id)).toBe("OTHER");
      expect(await stored(id)).toEqual(before);
    });
  });

  it("keeps one person's terms out of another's reach", async () => {
    const gic = await create(FULL);
    const other = (await createTestUserDirect(dataSource)).id;
    await expect(
      asUser(() => securities.findOneWithTermDeposit(other, gic.id), other),
    ).rejects.toThrow(/not found/);
    await expect(
      asUser(
        () =>
          withScopedDb(dataSource, async () =>
            securities.remove(other, gic.id),
          ),
        other,
      ),
    ).rejects.toThrow(/not found/);
    expect(await rowOf(gic.id)).not.toBeNull();
  });
});

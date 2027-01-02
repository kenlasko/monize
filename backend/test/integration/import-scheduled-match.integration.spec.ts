import { TestingModule } from "@nestjs/testing";
import { DataSource } from "typeorm";

import { Account, AccountType } from "@/accounts/entities/account.entity";
import {
  ActionHistoryService,
  settlePendingHistoryWrites,
} from "@/action-history/action-history.service";
import { withUserContext } from "@/common/db/with-context";
import type {
  ImportResultDto,
  ImportScheduledMatchDto,
  ImportScheduledPostDto,
} from "@/import/dto/import.dto";
import { ImportModule } from "@/import/import.module";
import { ImportService } from "@/import/import.service";
import { PayeeAlias } from "@/payees/entities/payee-alias.entity";
import { ScheduledTransaction } from "@/scheduled-transactions/entities/scheduled-transaction.entity";
import { ScheduledTransactionSplit } from "@/scheduled-transactions/entities/scheduled-transaction-split.entity";

import {
  cleanTables,
  createEnforcedIntegrationModule,
  createTestUserDirect,
  EnforcedIntegrationHarness,
} from "../helpers/integration-setup";
import {
  createTestAccount,
  createTestCategory,
  createTestPayee,
} from "../helpers/test-factories";

/**
 * A row of a file import that pays a scheduled bill posts the occurrence in
 * the row's place, inside the import's transaction (INV-IMPORT-010,
 * docs/specs/import-scheduled-match.md section 5), against a real PostgreSQL
 * enforcing RLS.
 */
describe("file import matched with scheduled transactions (integration)", () => {
  jest.setTimeout(180000);

  const OPENING = 5000;
  const FEB = "2026-02-01";
  const MAR = "2026-03-01";
  const APR = "2026-04-01";

  let harness: EnforcedIntegrationHarness;
  let module: TestingModule;
  let db: DataSource;
  let importer: ImportService;
  let history: ActionHistoryService;

  let userId: string;
  let checkingId: string;
  let rentCategoryId: string;
  let waterCategoryId: string;
  let payeeId: string;

  const asUser = <T>(fn: () => Promise<T>) => withUserContext(userId, fn);

  const row = (fitId: string, date: string, amount: string, name: string) =>
    `<STMTTRN>\n<TRNTYPE>DEBIT\n<DTPOSTED>${date.replaceAll("-", "")}\n` +
    `<TRNAMT>${amount}\n<FITID>${fitId}\n<NAME>${name}\n</STMTTRN>\n`;
  const ofx = (...rows: string[]) =>
    "OFXHEADER:100\n<OFX>\n<BANKMSGSRSV1>\n<STMTTRNRS>\n<STMTRS>\n" +
    `<BANKTRANLIST>\n${rows.join("")}</BANKTRANLIST>\n` +
    "</STMTRS>\n</STMTTRNRS>\n</BANKMSGSRSV1>\n</OFX>\n";

  const FEB_ROW = row("feb-1", FEB, "-1500.00", "OAKWOOD 4471");
  const MAR_ROW = row("mar-1", MAR, "-1500.00", "OAKWOOD 4472");
  const FUEL = row("feb-2", "2026-02-02", "-20.00", "Fuel");

  const check = (content: string) =>
    asUser(() =>
      importer.findOfxDuplicates(userId, {
        content,
        accountId: checkingId,
        categoryMappings: [],
      } as never),
    );
  const run = (
    content: string,
    scheduledPosts?: ImportScheduledPostDto[],
  ): Promise<ImportResultDto> =>
    asUser(() =>
      importer.importOfxFile(userId, {
        content,
        accountId: checkingId,
        categoryMappings: [],
        accountMappings: [],
        scheduledPosts,
      } as never),
    );

  /** The match confirmed as shown, with a difference on `differenceLineId`. */
  function confirm(
    match: ImportScheduledMatchDto,
    differenceLineId = match.scheduled.differenceLineId,
  ): ImportScheduledPostDto {
    const { scheduled } = match;
    const difference =
      match.amount - scheduled.lines.reduce((sum, l) => sum + l.amount, 0);
    return {
      row: match.row,
      scheduledTransactionId: scheduled.scheduledTransactionId,
      occurrenceDate: scheduled.occurrenceDate,
      ...(scheduled.overrideId ? { overrideId: scheduled.overrideId } : {}),
      ...(scheduled.lines.length > 0
        ? {
            lines: scheduled.lines.map(({ id, amount }) => ({
              id,
              amount:
                id === differenceLineId
                  ? Math.round((amount + difference) * 100) / 100
                  : amount,
            })),
          }
        : {}),
    };
  }

  async function makeSchedule(
    fields: Partial<ScheduledTransaction> = {},
    lines: Partial<ScheduledTransactionSplit>[] = [],
  ): Promise<string> {
    const { id } = await db.manager.save(
      db.manager.create(ScheduledTransaction, {
        userId,
        accountId: checkingId,
        name: "Rent",
        payeeId,
        payeeName: "Oakwood Homes",
        amount: -1500,
        currencyCode: "USD",
        frequency: "MONTHLY",
        nextDueDate: FEB,
        startDate: FEB,
        isActive: true,
        autoPost: false,
        isSplit: lines.length > 0,
        ...fields,
      } as Partial<ScheduledTransaction>),
    );
    for (const line of lines) {
      await db.manager.save(
        db.manager.create(ScheduledTransactionSplit, {
          scheduledTransactionId: id,
          ...line,
        } as Partial<ScheduledTransactionSplit>),
      );
    }
    return id;
  }
  const makeRent = () =>
    makeSchedule({}, [
      { categoryId: rentCategoryId, amount: -1400, memo: "Rent" },
      { categoryId: waterCategoryId, amount: -100, memo: "Water" },
    ]);

  const stored = (accountId = checkingId) =>
    db.query(
      `SELECT id, payee_name, amount::float8 AS amount, status, external_id,
              is_split, category_id, is_transfer,
              TO_CHAR(transaction_date, 'YYYY-MM-DD') AS date
         FROM transactions WHERE account_id = $1
        ORDER BY transaction_date, payee_name`,
      [accountId],
    ) as Promise<
      {
        id: string;
        payee_name: string;
        amount: number;
        status: string;
        external_id: string | null;
        is_split: boolean;
        category_id: string | null;
        is_transfer: boolean;
        date: string;
      }[]
    >;
  const splitsOf = (transactionId: string) =>
    db.query(
      `SELECT category_id, amount::float8 AS amount, memo
         FROM transaction_splits WHERE transaction_id = $1 ORDER BY amount`,
      [transactionId],
    );
  const balanceOf = async (accountId: string): Promise<number> =>
    Number(
      (
        await db.query(`SELECT current_balance FROM accounts WHERE id = $1`, [
          accountId,
        ])
      )[0].current_balance,
    );
  const nextDue = async (id: string): Promise<string> =>
    (
      await db.query(
        `SELECT TO_CHAR(next_due_date, 'YYYY-MM-DD') AS d
           FROM scheduled_transactions WHERE id = $1`,
        [id],
      )
    )[0].d;
  const claims = async (id: string): Promise<string[]> =>
    (
      await db.query(
        `SELECT TO_CHAR(original_due_date, 'YYYY-MM-DD') AS d
           FROM scheduled_transaction_postings
          WHERE scheduled_transaction_id = $1 ORDER BY 1`,
        [id],
      )
    ).map((r: { d: string }) => r.d);

  beforeAll(async () => {
    harness = await createEnforcedIntegrationModule([ImportModule]);
    module = harness.module;
    db = harness.owner;
    importer = module.get(ImportService);
    history = module.get(ActionHistoryService, { strict: false });
  });

  afterAll(async () => {
    await harness.close();
  });

  beforeEach(async () => {
    jest.restoreAllMocks();
    await settlePendingHistoryWrites();
    await cleanTables(db, [
      "action_history",
      "payroll_deduction_rules",
      "scheduled_transaction_postings",
      "scheduled_transaction_overrides",
      "scheduled_transaction_splits",
      "scheduled_transactions",
      "transaction_splits",
      "transactions",
      "monthly_account_balances",
      "accounts",
      "categories",
      "payee_aliases",
      "payees",
      "users",
    ]);
    await db.query(
      `INSERT INTO currencies (code, name, symbol, decimal_places) VALUES ('USD', 'US Dollar', '$', 2) ON CONFLICT DO NOTHING`,
    );
    userId = (await createTestUserDirect(db)).id;
    checkingId = (
      await createTestAccount(db, userId, {
        name: "Checking",
        currencyCode: "USD",
        openingBalance: OPENING,
        currentBalance: OPENING,
      })
    ).id;
    rentCategoryId = (await createTestCategory(db, userId, { name: "Rent" }))
      .id;
    waterCategoryId = (await createTestCategory(db, userId, { name: "Water" }))
      .id;
    payeeId = (await createTestPayee(db, userId, { name: "Oakwood Homes" })).id;
    await db.manager.save(
      db.manager.create(PayeeAlias, { userId, payeeId, alias: "OAKWOOD*" }),
    );
  });

  it("lists an exact match with its lines and writes nothing", async () => {
    const id = await makeRent();
    const answer = await check(ofx(FEB_ROW, FUEL));
    expect(answer.rows).toEqual([]);
    expect(answer.scheduledBlocked).toEqual([]);
    expect(answer.scheduledMatches).toEqual([
      expect.objectContaining({
        row: 0,
        exact: true,
        amount: -1500,
        scheduled: expect.objectContaining({
          scheduledTransactionId: id,
          occurrenceDate: FEB,
          dueDate: FEB,
          amount: -1500,
          payeeName: "Oakwood Homes",
        }),
      }),
    ]);
    const { lines, differenceLineId } = answer.scheduledMatches[0].scheduled;
    expect(lines.map((l) => [l.categoryName, l.amount]).sort()).toEqual([
      ["Rent", -1400],
      ["Water", -100],
    ]);
    expect(lines.find((l) => l.id === differenceLineId)?.categoryName).toBe(
      "Rent",
    );
    expect(await stored()).toEqual([]);
    expect(await claims(id)).toEqual([]);
  });

  it("imports the row as usual and leaves the bill due when nobody confirmed", async () => {
    const id = await makeRent();
    const result = await run(ofx(FEB_ROW));
    expect(result).toMatchObject({ imported: 1, errors: 0 });
    expect(result.scheduledPosted ?? 0).toBe(0);
    expect((await stored())[0].is_split).toBe(false);
    expect(await nextDue(id)).toBe(FEB);
  });

  it("posts the bill with its splits in the row's place, and knows the row next time", async () => {
    const id = await makeRent();
    const content = ofx(FEB_ROW, FUEL);
    const { scheduledMatches } = await check(content);
    const result = await run(content, [confirm(scheduledMatches[0])]);
    expect(result).toMatchObject({
      imported: 1,
      scheduledPosted: 1,
      errors: 0,
    });

    const rows = await stored();
    expect(rows).toHaveLength(2);
    expect(rows[0]).toMatchObject({
      payee_name: "Oakwood Homes",
      amount: -1500,
      date: FEB,
      status: "CLEARED",
      external_id: "ofx:feb-1",
      is_split: true,
    });
    expect(await splitsOf(rows[0].id)).toEqual([
      { category_id: rentCategoryId, amount: -1400, memo: "Rent" },
      { category_id: waterCategoryId, amount: -100, memo: "Water" },
    ]);
    expect(await balanceOf(checkingId)).toBe(OPENING - 1520);
    expect(await claims(id)).toEqual([FEB]);
    expect(await nextDue(id)).toBe(MAR);

    const again = await run(content);
    expect(again.imported).toBe(0);
    expect(again.skippedRows.map((r) => r.reason)).toEqual([
      "alreadyImported",
      "alreadyImported",
    ]);
  });

  it("books the bank's amount and date, with the difference on the chosen line", async () => {
    const id = await makeRent();
    const content = ofx(row("feb-9", "2026-02-03", "-1510.00", "OAKWOOD 4471"));
    const [match] = (await check(content)).scheduledMatches;
    expect(match.exact).toBe(false);
    const water = match.scheduled.lines.find(
      (l) => l.categoryName === "Water",
    )!;
    await run(content, [confirm(match, water.id)]);
    const [posted] = await stored();
    expect(posted).toMatchObject({ amount: -1510, date: "2026-02-03" });
    expect(await splitsOf(posted.id)).toEqual([
      { category_id: rentCategoryId, amount: -1400, memo: "Rent" },
      { category_id: waterCategoryId, amount: -110, memo: "Water" },
    ]);
    expect(await balanceOf(checkingId)).toBe(OPENING - 1510);
    // The slot is the claim, whatever day the bank moved the money.
    expect(await claims(id)).toEqual([FEB]);
    expect(await nextDue(id)).toBe(MAR);
  });

  describe("a row that is also a possible duplicate (spec section 3)", () => {
    // A transaction of the account with the rent's amount, entered by hand.
    const entered = (date: string) =>
      db.query(
        `INSERT INTO transactions
           (user_id, account_id, transaction_date, amount, currency_code)
         VALUES ($1, $2, $3, -1500, 'USD')`,
        [userId, checkingId, date],
      );
    const WEEK_2 = "2026-02-09";
    const row2 = row("wk-2", WEEK_2, "-1500.00", "OAKWOOD 4471");
    const weekly = (nextDueDate: string) =>
      makeSchedule({ frequency: "WEEKLY", nextDueDate, startDate: FEB });

    it("is offered the bill that is nearer than last week's entry, and imported when not confirmed", async () => {
      const id = await weekly(WEEK_2);
      await entered(FEB);
      const answer = await check(ofx(row2));
      expect(answer.rows).toEqual([]);
      expect(answer.scheduledMatches).toEqual([
        expect.objectContaining({ row: 0, exact: true }),
      ]);

      const result = await run(ofx(row2));
      expect(result).toMatchObject({ imported: 1, errors: 0 });
      expect(await stored()).toHaveLength(2);
      expect(await nextDue(id)).toBe(WEEK_2);
    });

    it("posts that bill when confirmed", async () => {
      const id = await weekly(WEEK_2);
      await entered(FEB);
      const { scheduledMatches } = await check(ofx(row2));
      const result = await run(ofx(row2), [confirm(scheduledMatches[0])]);
      expect(result).toMatchObject({ scheduledPosted: 1, errors: 0 });
      expect(await stored()).toHaveLength(2);
      expect(await nextDue(id)).toBe("2026-02-16");
    });

    it("stays a possible duplicate when the bill is as near as the entry", async () => {
      await makeRent();
      await entered(FEB);
      // Booked five days late; the February rent is still due on its day.
      const late = ofx(row("late", "2026-02-06", "-1500.00", "OAKWOOD 4471"));
      const answer = await check(late);
      expect(answer.rows).toEqual([expect.objectContaining({ row: 0 })]);
      expect(answer.scheduledMatches).toEqual([]);
      expect((await run(late)).imported).toBe(0);
    });

    it("stays a possible duplicate when the nearer bill waits for an earlier one", async () => {
      await weekly(FEB);
      await entered(FEB);
      const answer = await check(ofx(row2));
      expect(answer.rows).toEqual([expect.objectContaining({ row: 0 })]);
      expect(answer.scheduledMatches).toEqual([]);
      expect(answer.scheduledBlocked).toEqual([]);
      expect((await run(ofx(row2))).imported).toBe(0);
    });
  });

  it("posts two occurrences of one bill from one file, in order", async () => {
    const id = await makeRent();
    const content = ofx(MAR_ROW, FEB_ROW);
    const { scheduledMatches } = await check(content);
    expect(
      scheduledMatches.map((m) => m.scheduled.occurrenceDate).sort(),
    ).toEqual([FEB, MAR]);
    const result = await run(
      content,
      scheduledMatches.map((m) => confirm(m)),
    );
    expect(result).toMatchObject({ scheduledPosted: 2, errors: 0 });
    expect(await claims(id)).toEqual([FEB, MAR]);
    expect(await nextDue(id)).toBe(APR);
    expect(await balanceOf(checkingId)).toBe(OPENING - 3000);
  });

  it("refuses a later occurrence without the earlier one, before any write", async () => {
    await makeRent();
    const content = ofx(FEB_ROW, MAR_ROW);
    const { scheduledMatches } = await check(content);
    const march = scheduledMatches.find(
      (m) => m.scheduled.occurrenceDate === MAR,
    )!;
    await expect(run(content, [confirm(march)])).rejects.toMatchObject({
      status: 400,
    });
    expect(await stored()).toEqual([]);
  });

  it("refuses the import when the bill changed after it was reviewed", async () => {
    const id = await makeRent();
    const content = ofx(FEB_ROW, FUEL);
    const { scheduledMatches } = await check(content);
    await db.query(
      `UPDATE scheduled_transactions SET next_due_date = $2 WHERE id = $1`,
      [id, MAR],
    );
    await expect(
      run(content, [confirm(scheduledMatches[0])]),
    ).rejects.toMatchObject({ status: 409 });
    expect(await stored()).toEqual([]);
    expect(await balanceOf(checkingId)).toBe(OPENING);
  });

  it("posts a transfer's two legs; the bank confirms only its own", async () => {
    const savingsId = (
      await createTestAccount(db, userId, {
        name: "Savings",
        currencyCode: "USD",
        openingBalance: 0,
        currentBalance: 0,
      })
    ).id;
    const id = await makeSchedule({
      name: "Savings plan",
      payeeId: null,
      payeeName: null,
      amount: -200,
      isTransfer: true,
      transferAccountId: savingsId,
    } as Partial<ScheduledTransaction>);
    const content = ofx(row("tr-1", FEB, "-210.00", "SAVINGS PLAN"));
    const { scheduledMatches } = await check(content);
    expect(scheduledMatches[0].scheduled.transferAccountName).toBe("Savings");
    const result = await run(content, [confirm(scheduledMatches[0])]);
    expect(result).toMatchObject({ scheduledPosted: 1, errors: 0 });
    expect(await stored()).toEqual([
      expect.objectContaining({
        amount: -210,
        is_transfer: true,
        status: "CLEARED",
        external_id: "ofx:tr-1",
      }),
    ]);
    expect(await stored(savingsId)).toEqual([
      expect.objectContaining({
        amount: 210,
        is_transfer: true,
        status: "UNRECONCILED",
        external_id: null,
      }),
    ]);
    expect(await balanceOf(checkingId)).toBe(OPENING - 210);
    expect(await balanceOf(savingsId)).toBe(210);
    expect(await nextDue(id)).toBe(MAR);
  });

  it("splits each loan payment of the file from the balance the one before it left", async () => {
    const loan = await createTestAccount(db, userId, {
      name: "Loan",
      currencyCode: "USD",
      openingBalance: -10000,
      currentBalance: -10000,
    });
    const id = await makeSchedule(
      { name: "Loan Payment", payeeId: null, payeeName: null, amount: -500 },
      [
        { kind: "transfer", transferAccountId: loan.id, amount: -400 },
        { categoryId: rentCategoryId, amount: -100 },
      ] as Partial<ScheduledTransactionSplit>[],
    );
    await db.manager.update(Account, loan.id, {
      accountType: AccountType.LOAN,
      interestRate: 12,
      paymentFrequency: "MONTHLY",
      paymentAmount: 500,
      paymentStartDate: FEB as never,
      interestCategoryId: rentCategoryId,
      scheduledTransactionId: id,
    });
    const content = ofx(
      row("loan-1", FEB, "-500.00", "LOAN PAYMENT"),
      row("loan-2", MAR, "-500.00", "LOAN PAYMENT"),
    );
    const { scheduledMatches } = await check(content);
    const shown = scheduledMatches.map((m) =>
      m.scheduled.lines.map((l) => l.amount).sort((a, b) => a - b),
    );
    expect(shown[0]).not.toEqual(shown[1]);
    const result = await run(
      content,
      scheduledMatches.map((m) => confirm(m)),
    );
    expect(result).toMatchObject({ scheduledPosted: 2, errors: 0 });
    const rows = await stored();
    const booked: number[][] = [];
    for (const { id: transactionId } of rows) {
      booked.push(
        (await splitsOf(transactionId)).map(
          (s: { amount: number }) => s.amount,
        ),
      );
    }
    // What was posted is what the review showed.
    expect(booked).toEqual(shown);
    const principal = shown.reduce((sum, lines) => sum + -lines[0], 0);
    expect(await balanceOf(loan.id)).toBeCloseTo(-10000 + principal, 2);
  });

  it("keeps the file's order within a day between posted and imported rows", async () => {
    await makeRent();
    const content = ofx(
      row("pay-1", FEB, "2000.00", "ACME PAYROLL"),
      FEB_ROW,
      row("fuel-1", FEB, "-20.00", "Fuel"),
    );
    const { scheduledMatches } = await check(content);
    await run(content, [confirm(scheduledMatches[0])]);
    const rows = await db.query(
      `SELECT external_id FROM transactions WHERE account_id = $1
        ORDER BY transaction_date, created_at`,
      [checkingId],
    );
    expect(rows.map((r: { external_id: string }) => r.external_id)).toEqual([
      "ofx:pay-1",
      "ofx:feb-1",
      "ofx:fuel-1",
    ]);
  });

  it("undoes two postings of one bill, the later one first", async () => {
    const id = await makeRent();
    const content = ofx(FEB_ROW, MAR_ROW);
    const { scheduledMatches } = await check(content);
    await run(
      content,
      scheduledMatches.map((m) => confirm(m)),
    );
    // No settling: the import's answer already waits for both entries.
    await asUser(() => history.undo(userId));
    expect(await claims(id)).toEqual([FEB]);
    await asUser(() => history.undo(userId));
    expect(await claims(id)).toEqual([]);
    expect(await nextDue(id)).toBe(FEB);
    expect(await balanceOf(checkingId)).toBe(OPENING);
  });

  it("goes on over an occurrence a settlement rule already claimed", async () => {
    const id = await makeRent();
    await db.query(
      `INSERT INTO scheduled_transaction_postings
         (scheduled_transaction_id, original_due_date, posted_date)
       VALUES ($1, $2, $2)`,
      [id, MAR],
    );
    const content = ofx(FEB_ROW, row("apr-1", APR, "-1500.00", "OAKWOOD 4473"));
    const { scheduledMatches, scheduledBlocked } = await check(content);
    expect(scheduledBlocked).toEqual([]);
    expect(scheduledMatches.map((m) => m.scheduled.occurrenceDate)).toEqual([
      FEB,
      APR,
    ]);
    const result = await run(
      content,
      scheduledMatches.map((m) => confirm(m)),
    );
    expect(result).toMatchObject({ scheduledPosted: 2, errors: 0 });
    expect(await claims(id)).toEqual([FEB, MAR, APR]);
  });

  it("holds a deduction to the maximum of the year the bank paid in", async () => {
    const id = await makeSchedule(
      { name: "Pay", amount: 950, nextDueDate: "2026-01-01" },
      [
        { categoryId: rentCategoryId, amount: 1000 },
        { categoryId: waterCategoryId, amount: -50 },
      ],
    );
    await db.query(
      `INSERT INTO payroll_deduction_rules
         (user_id, scheduled_transaction_id, category_id, yearly_maximum, reset_date)
       VALUES ($1, $2, $3, 50, '2026-01-01')`,
      [userId, id, waterCategoryId],
    );
    // December's maximum is used up; January's is not.
    await run(
      ofx(row("dec-1", "2025-12-15", "-50.00", "Deduction before")),
      [],
    );
    await db.query(
      `UPDATE transactions SET category_id = $1 WHERE account_id = $2`,
      [waterCategoryId, checkingId],
    );

    const early = ofx(row("dec-2", "2025-12-31", "1000.00", "OAKWOOD PAY"));
    const onTime = ofx(row("jan-1", "2026-01-01", "950.00", "OAKWOOD PAY"));
    const amounts = async (content: string) => {
      const { scheduledMatches } = await check(content);
      const { amount, lines } = scheduledMatches[0].scheduled;
      return [amount, ...lines.map((l) => l.amount).sort((a, b) => a - b)];
    };
    expect(await amounts(onTime)).toEqual([950, -50, 1000]);
    expect(await amounts(early)).toEqual([1000, 0, 1000]);

    const { scheduledMatches } = await check(early);
    const result = await run(early, [confirm(scheduledMatches[0])]);
    expect(result).toMatchObject({ scheduledPosted: 1, errors: 0 });
    expect(await nextDue(id)).toBe("2026-02-01");
  });

  it("gives a second paycheque only what the first leaves of a maximum", async () => {
    const id = await makeSchedule(
      { name: "Pay", amount: 900, nextDueDate: FEB },
      [
        { categoryId: rentCategoryId, amount: 1000 },
        { categoryId: waterCategoryId, amount: -100 },
      ],
    );
    await db.query(
      `INSERT INTO payroll_deduction_rules
         (user_id, scheduled_transaction_id, category_id, yearly_maximum, reset_date)
       VALUES ($1, $2, $3, 150, '2026-01-01')`,
      [userId, id, waterCategoryId],
    );
    const content = ofx(
      row("pay-1", FEB, "900.00", "OAKWOOD PAY"),
      row("pay-2", MAR, "950.00", "OAKWOOD PAY"),
    );
    const { scheduledMatches } = await check(content);
    expect(
      scheduledMatches.map((m) =>
        m.scheduled.lines.map((l) => l.amount).sort((a, b) => a - b),
      ),
    ).toEqual([
      [-100, 1000],
      [-50, 1000],
    ]);
    const result = await run(
      content,
      scheduledMatches.map((m) => confirm(m)),
    );
    expect(result).toMatchObject({ scheduledPosted: 2, errors: 0 });
  });

  it("says why the later postings of a bill were not made when an earlier one fails", async () => {
    const id = await makeRent();
    const content = ofx(FEB_ROW, MAR_ROW, FUEL);
    const { scheduledMatches } = await check(content);
    await db.query(
      `CREATE FUNCTION test_refuse_first() RETURNS trigger AS $$
       BEGIN RAISE EXCEPTION 'row failed'; END $$ LANGUAGE plpgsql`,
    );
    await db.query(
      `CREATE TRIGGER test_refuse_first BEFORE UPDATE OF external_id ON transactions
         FOR EACH ROW WHEN (NEW.external_id = 'ofx:feb-1')
         EXECUTE FUNCTION test_refuse_first()`,
    );
    let result: ImportResultDto;
    try {
      result = await run(
        content,
        scheduledMatches.map((m) => confirm(m)),
      );
    } finally {
      await db.query(`DROP TRIGGER test_refuse_first ON transactions`);
      await db.query(`DROP FUNCTION test_refuse_first()`);
    }
    expect(result).toMatchObject({ imported: 1, errors: 2 });
    expect(result.errorMessages[0]).toContain("row failed");
    expect(result.errorMessages[1]).toContain("earlier occurrence");
    expect(await claims(id)).toEqual([]);
    expect(await balanceOf(checkingId)).toBe(OPENING - 20);
  });

  it("offers a scheduled transfer to a row the bank marks as a transfer, once", async () => {
    const savingsId = (
      await createTestAccount(db, userId, {
        name: "Savings",
        currencyCode: "USD",
        openingBalance: 0,
        currentBalance: 0,
      })
    ).id;
    await makeSchedule({
      name: "To savings",
      payeeId: null,
      payeeName: null,
      amount: -200,
      isTransfer: true,
      transferAccountId: savingsId,
    });
    const xfer = row("x-1", FEB, "-200.00", "To savings").replace(
      "<TRNTYPE>DEBIT",
      "<TRNTYPE>XFER",
    );
    const { scheduledMatches } = await check(ofx(xfer));
    expect(scheduledMatches).toEqual([
      expect.objectContaining({
        exact: true,
        scheduled: expect.objectContaining({ transferAccountIds: [savingsId] }),
      }),
    ]);
    const result = await run(ofx(xfer), [confirm(scheduledMatches[0])]);
    expect(result).toMatchObject({ scheduledPosted: 1, errors: 0 });
    expect(await balanceOf(checkingId)).toBe(OPENING - 200);
    expect(await balanceOf(savingsId)).toBe(200);
    // The same transfer under another bank id is in the account already.
    const again = await check(ofx(xfer.replace("x-1", "x-2")));
    expect(again.scheduledMatches).toEqual([]);
  });

  it("checks a file with a mistyped year in one row", async () => {
    await makeRent();
    const { scheduledMatches } = await check(
      ofx(FEB_ROW, row("far", "9999-12-31", "-5.00", "Typo")),
    );
    expect(scheduledMatches).toHaveLength(1);
  });

  it("undo of the posting puts the bill back", async () => {
    const id = await makeRent();
    const content = ofx(FEB_ROW);
    const { scheduledMatches } = await check(content);
    await run(content, [confirm(scheduledMatches[0])]);
    await settlePendingHistoryWrites();
    await asUser(() => history.undo(userId));
    expect(await stored()).toEqual([]);
    expect(await balanceOf(checkingId)).toBe(OPENING);
    expect(await claims(id)).toEqual([]);
    expect(await nextDue(id)).toBe(FEB);
  });

  it("leaves nothing of a posting whose row failed, and imports the rest", async () => {
    const id = await makeRent();
    const content = ofx(FEB_ROW, FUEL);
    const { scheduledMatches } = await check(content);
    // The last write of the row's savepoint, after the posting itself.
    await db.query(
      `CREATE FUNCTION test_refuse_cleared() RETURNS trigger AS $$
       BEGIN RAISE EXCEPTION 'row failed'; END $$ LANGUAGE plpgsql`,
    );
    await db.query(
      `CREATE TRIGGER test_refuse_cleared BEFORE UPDATE OF external_id ON transactions
         FOR EACH ROW WHEN (NEW.external_id = 'ofx:feb-1')
         EXECUTE FUNCTION test_refuse_cleared()`,
    );
    let result: ImportResultDto;
    try {
      result = await run(content, [confirm(scheduledMatches[0])]);
    } finally {
      await db.query(`DROP TRIGGER test_refuse_cleared ON transactions`);
      await db.query(`DROP FUNCTION test_refuse_cleared()`);
    }
    expect(result).toMatchObject({ imported: 1, errors: 1 });
    expect(result.scheduledPosted ?? 0).toBe(0);
    expect((await stored()).map((r) => r.payee_name)).toEqual(["Fuel"]);
    expect(await balanceOf(checkingId)).toBe(OPENING - 20);
    expect(await claims(id)).toEqual([]);
    expect(await nextDue(id)).toBe(FEB);
    await settlePendingHistoryWrites();
    expect(
      await db.query(
        `SELECT id FROM action_history WHERE entity_type = 'scheduled_posting'`,
      ),
    ).toEqual([]);
  });
});

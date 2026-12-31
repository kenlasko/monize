import { randomUUID } from "crypto";
import { TestingModule } from "@nestjs/testing";
import { DataSource } from "typeorm";
import { TermDeposit } from "@/term-deposits/entities/term-deposit.entity";
import {
  cleanTables,
  createIntegrationModule,
  createTestUserDirect,
} from "../helpers/integration-setup";
import { createTestAccount } from "../helpers/test-factories";

/**
 * The `term_deposits` table against a real database
 * (docs/specs/term-deposits.md section 4): what each constraint refuses, and
 * what goes with a deleted security, account or predecessor. The harness
 * carries the constraints of `database/schema.sql`
 * (test/helpers/schema-constraints.ts). Row-level security is covered for
 * every table by rls-enforcement.integration.spec.ts. All figures are invented.
 */
describe("term_deposits table (integration)", () => {
  let module: TestingModule;
  let dataSource: DataSource;
  let userId: string;
  let securityId: string;
  let accountId: string;

  const insert = async (row: Record<string, unknown>): Promise<string> => {
    const values = { user_id: userId, ...row };
    const columns = Object.keys(values);
    const [{ id }] = await dataSource.query(
      `INSERT INTO term_deposits (${columns.join(", ")})
       VALUES (${columns.map((_, i) => `$${i + 1}`).join(", ")}) RETURNING id`,
      Object.values(values),
    );
    return id;
  };
  const onSecurity = (row: Record<string, unknown> = {}) =>
    insert({ security_id: securityId, ...row });
  const onAccount = (row: Record<string, unknown> = {}) =>
    insert({ account_id: accountId, ...row });
  const newSecurity = async (symbol: string): Promise<string> => {
    const id = randomUUID();
    await dataSource.query(
      `INSERT INTO securities (id, user_id, symbol, name, security_type, currency_code)
       VALUES ($1, $2, $3, 'Sample GIC', 'GIC', 'USD')`,
      [id, userId, symbol],
    );
    return id;
  };

  beforeAll(async () => {
    module = await createIntegrationModule([]);
    dataSource = module.get(DataSource);
  });

  afterAll(async () => {
    await module.close();
  });

  beforeEach(async () => {
    await cleanTables(dataSource, [
      "term_deposits",
      "securities",
      "accounts",
      "users",
    ]);
    await dataSource.query(
      `INSERT INTO currencies (code, name, symbol, decimal_places)
       VALUES ('USD', 'US Dollar', '$', 2) ON CONFLICT DO NOTHING`,
    );
    userId = (await createTestUserDirect(dataSource)).id;
    securityId = await newSecurity("GIC-A");
    accountId = (await createTestAccount(dataSource, userId)).id;
  });

  it("keeps every term as it was given, dates as calendar days", async () => {
    const id = await onAccount({
      contract_number: "SAMPLE-001",
      principal: "10000.12345678",
      closed_on: "2026-09-24",
      annual_rate: "3.3125",
      issue_date: "2025-09-24",
      maturity_date: "2026-09-24",
      payment_frequency: "MONTHLY",
      payment_day: "MONTH_END",
      compounding: "NONE",
      day_count: "ACTUAL_365_366",
    });

    expect(
      await dataSource.manager.findOneByOrFail(TermDeposit, { id }),
    ).toMatchObject({
      securityId: null,
      accountId,
      previousId: null,
      contractNumber: "SAMPLE-001",
      principal: 10000.12345678,
      closedOn: "2026-09-24",
      annualRate: 3.3125,
      issueDate: "2025-09-24",
      maturityDate: "2026-09-24",
      paymentFrequency: "MONTHLY",
      paymentDay: "MONTH_END",
      compounding: "NONE",
      dayCount: "ACTUAL_365_366",
    });
  });

  it("accepts a term with nothing filled in, and reads it as unknown", async () => {
    const id = await onSecurity();

    expect(
      await dataSource.manager.findOneByOrFail(TermDeposit, { id }),
    ).toMatchObject({
      principal: null,
      annualRate: null,
      issueDate: null,
      maturityDate: null,
      dayCount: null,
    });
  });

  it.each([0, 100, 1000])("accepts a rate of %s percent", async (rate) => {
    await expect(onSecurity({ annual_rate: rate })).resolves.toBeDefined();
  });

  it.each<[string, string, () => Promise<unknown>]>([
    ["no source", "source", () => insert({})],
    [
      "both sources",
      "source",
      () => insert({ security_id: securityId, account_id: accountId }),
    ],
    [
      "a principal on a security",
      "account_only",
      () => onSecurity({ principal: 10000 }),
    ],
    [
      "a closing date on a security",
      "account_only",
      () => onSecurity({ closed_on: "2026-09-24" }),
    ],
    ["a zero principal", "principal", () => onAccount({ principal: 0 })],
    ["a negative principal", "principal", () => onAccount({ principal: -1 })],
    ["a negative rate", "annual_rate", () => onSecurity({ annual_rate: -0.1 })],
    [
      "a rate above 1000",
      "annual_rate",
      () => onSecurity({ annual_rate: 1000.0001 }),
    ],
    [
      "a maturity on the issue date",
      "dates",
      () =>
        onSecurity({ issue_date: "2026-01-15", maturity_date: "2026-01-15" }),
    ],
    [
      "a maturity before the issue date",
      "dates",
      () =>
        onSecurity({ issue_date: "2026-01-15", maturity_date: "2026-01-14" }),
    ],
    [
      "a closing date before the issue date",
      "closed_on",
      () => onAccount({ issue_date: "2026-01-15", closed_on: "2026-01-14" }),
    ],
    [
      "an unknown payment frequency",
      "payment_frequency",
      () => onSecurity({ payment_frequency: "WEEKLY" }),
    ],
    [
      "an unknown payment day",
      "payment_day",
      () => onSecurity({ payment_day: "FRIDAY" }),
    ],
    [
      "an unknown compounding",
      "compounding",
      () => onSecurity({ compounding: "DAILY" }),
    ],
    [
      "an unknown day count",
      "day_count",
      () => onSecurity({ day_count: "ACTUAL_364" }),
    ],
  ])("refuses %s", async (_case, check, write) => {
    await expect(write()).rejects.toMatchObject({
      code: "23514",
      constraint: `term_deposits_${check}_check`,
    });
  });

  it("refuses a term that is its own predecessor", async () => {
    const id = randomUUID();
    await expect(onSecurity({ id, previous_id: id })).rejects.toMatchObject({
      code: "23514",
      constraint: "term_deposits_previous_check",
    });
  });

  it("keeps one term per security, and several per account", async () => {
    await onSecurity();
    await expect(onSecurity()).rejects.toMatchObject({
      code: "23505",
      constraint: "uq_term_deposits_security",
    });

    const first = await onAccount();
    await expect(onAccount({ previous_id: first })).resolves.toBeDefined();
  });

  it("lets one term have several successors", async () => {
    const first = await onSecurity();
    await insert({
      security_id: await newSecurity("GIC-B"),
      previous_id: first,
    });
    await expect(
      insert({ security_id: await newSecurity("GIC-C"), previous_id: first }),
    ).resolves.toBeDefined();
  });

  it("goes with its security or account, and a successor outlives it", async () => {
    const first = await onSecurity();
    const second = await onAccount({ previous_id: first });

    await dataSource.query(`DELETE FROM securities WHERE id = $1`, [
      securityId,
    ]);
    expect(
      await dataSource.query(`SELECT id, previous_id FROM term_deposits`),
    ).toEqual([{ id: second, previous_id: null }]);

    await dataSource.query(`DELETE FROM accounts WHERE id = $1`, [accountId]);
    expect(await dataSource.query(`SELECT id FROM term_deposits`)).toEqual([]);
  });
});

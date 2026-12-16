import { DataSource, EntityTarget, FindOperator } from "typeorm";
import { RetirementPlanProjectionsService } from "../retirement-plan-projections/retirement-plan-projections.service";
import { ReportCurrencyService } from "../built-in-reports/report-currency.service";
import { Account } from "../accounts/entities/account.entity";
import { Category } from "../categories/entities/category.entity";
import { Currency } from "../currencies/entities/currency.entity";
import { Payee } from "../payees/entities/payee.entity";
import { TaxForm } from "../tax-forms/entities/tax-form.entity";
import { TaxFormLine } from "../tax-forms/entities/tax-form-line.entity";
import { RetirementPlan } from "./entities/retirement-plan.entity";
import { RetirementPlanAccount } from "./entities/retirement-plan-account.entity";
import { RetirementPlanKind } from "./entities/retirement-plan-kind.entity";
import { RetirementPlanLimit } from "./entities/retirement-plan-limit.entity";
import { RetirementPlanLimitYear } from "./entities/retirement-plan-limit-year.entity";
import { RetirementPlanYear } from "./entities/retirement-plan-year.entity";
import { RetirementPlansService } from "./retirement-plans.service";

/**
 * Spec support for the `retirement-plans.service*.spec.ts` suites: the service
 * over an in-memory table per entity, so a spec can seed rows, run a write and
 * assert both what was stored and, for a refusal, that no write reached the
 * manager at all (`docs/financial-calculation-contract.md` section 7.1). The
 * real-database half of that proof is
 * `test/integration/retirement-plans.integration.spec.ts`.
 *
 * The fake answers the `where` shapes the service uses: equality and `In`.
 * Each importing spec mocks `withScopedDb` with `scopedDbMockModule`.
 */

type Row = Record<string, unknown>;

export const USER = "11111111-1111-4111-8111-111111111111";
export const OTHER_USER = "99999999-9999-4999-8999-999999999999";

export const ids = {
  cash: "a0000000-0000-4000-8000-000000000001",
  brokerage: "a0000000-0000-4000-8000-000000000002",
  chequing: "a0000000-0000-4000-8000-000000000003",
  otherUsersAccount: "a0000000-0000-4000-8000-000000000009",
  rrspCategory: "c0000000-0000-4000-8000-000000000001",
  otherUsersCategory: "c0000000-0000-4000-8000-000000000009",
  employer: "e0000000-0000-4000-8000-000000000001",
  otherUsersPayee: "e0000000-0000-4000-8000-000000000009",
  t1: "f0000000-0000-4000-8000-000000000001",
  schedule: "f0000000-0000-4000-8000-000000000002",
  line20800: "f1000000-0000-4000-8000-000000000001",
  scheduleLine: "f1000000-0000-4000-8000-000000000002",
  otherUsersLine: "f1000000-0000-4000-8000-000000000009",
};

const matches = (row: Row, where: Row): boolean =>
  Object.entries(where).every(([key, expected]) => {
    if (expected instanceof FindOperator) {
      if (expected.type === "in") {
        return (expected.value as unknown[]).includes(row[key]);
      }
      throw new Error(`fake repository: no ${expected.type} operator`);
    }
    return row[key] === expected;
  });

let sequence = 0;
const nextId = () =>
  `d${String(++sequence).padStart(7, "0")}-0000-4000-8000-000000000000`;

/** One entity's table and the repository methods the service calls. */
export class FakeTable {
  rows: Row[] = [];
  constructor(
    private readonly name: string,
    private readonly writes: string[],
    /** Columns a unique index spans: a write that duplicates them throws. */
    private readonly unique: readonly string[] = [],
  ) {}

  /** The unique index's check, as PostgreSQL makes it after each statement. */
  private assertUnique(): void {
    if (this.unique.length === 0) return;
    const seen = new Set<string>();
    for (const row of this.rows) {
      const key = JSON.stringify(this.unique.map((column) => row[column]));
      if (seen.has(key)) {
        throw new Error(
          `fake ${this.name}: duplicate key value violates unique constraint (${this.unique.join(", ")})`,
        );
      }
      seen.add(key);
    }
  }

  seed(...rows: Row[]): void {
    this.rows.push(...rows.map((row) => ({ ...row })));
  }

  find = jest.fn(async (options: { where?: Row; order?: Row } = {}) => {
    const found = this.rows.filter((row) => matches(row, options.where ?? {}));
    if (options.order && "position" in options.order) {
      found.sort((a, b) => Number(a.position) - Number(b.position));
    }
    return found.map((row) => ({ ...row }));
  });

  findOne = jest.fn(async (options: { where?: Row } = {}) => {
    const [first] = await this.find(options);
    return first ?? null;
  });

  create = jest.fn((value: Row) => ({ ...value }));

  save = jest.fn(async (value: Row) => {
    this.writes.push(`save ${this.name}`);
    const row = { id: nextId(), ...value };
    this.rows.push(row);
    this.assertUnique();
    return { ...row };
  });

  insert = jest.fn(async (value: Row | Row[]) => {
    this.writes.push(`insert ${this.name}`);
    for (const row of Array.isArray(value) ? value : [value]) {
      this.rows.push({ id: nextId(), ...row });
    }
    this.assertUnique();
    return { identifiers: [] };
  });

  update = jest.fn(async (where: Row, patch: Row) => {
    this.writes.push(`update ${this.name}`);
    let affected = 0;
    for (const row of this.rows) {
      if (matches(row, where)) {
        Object.assign(row, patch);
        affected += 1;
      }
    }
    this.assertUnique();
    return { affected };
  });

  delete = jest.fn(async (where: Row) => {
    this.writes.push(`delete ${this.name}`);
    const before = this.rows.length;
    this.rows = this.rows.filter((row) => !matches(row, where));
    return { affected: before - this.rows.length };
  });
}

export interface PlanHarness {
  service: RetirementPlansService;
  /** Every write a repository received, in order: `"<verb> <entity>"`. */
  writes: string[];
  /** Every statement `manager.query` received (the lock). */
  queries: string[];
  /**
   * True when the first `manager.query` call (the owner's advisory lock)
   * came before every repository call.
   */
  lockedFirst: () => boolean;
  tables: {
    plans: FakeTable;
    accounts: FakeTable;
    limits: FakeTable;
    kinds: FakeTable;
    years: FakeTable;
    limitYears: FakeTable;
    ledgerAccounts: FakeTable;
    categories: FakeTable;
    payees: FakeTable;
    forms: FakeTable;
    lines: FakeTable;
    currencies: FakeTable;
  };
}

/**
 * The service over a fresh fake: CAD (2 places), the RRSP investment pair
 * and a chequing account, a category, a payee, two forms with a line each,
 * and one row of each kind that belongs to another user.
 */
export function createPlanHarness(): PlanHarness {
  const writes: string[] = [];
  const queries: string[] = [];
  const table = (name: string, unique: readonly string[] = []) =>
    new FakeTable(name, writes, unique);
  const tables = {
    plans: table("plan"),
    accounts: table("planAccount"),
    // uq_retirement_plan_limits_plan_name and uq_retirement_plan_kinds_plan_name.
    limits: table("limit", ["planId", "name"]),
    kinds: table("kind", ["planId", "name"]),
    years: table("year"),
    limitYears: table("limitYear"),
    ledgerAccounts: table("account"),
    categories: table("category"),
    payees: table("payee"),
    forms: table("taxForm"),
    lines: table("taxFormLine"),
    currencies: table("currency"),
  };
  tables.currencies.seed(
    { code: "CAD", decimalPlaces: 2 },
    { code: "BTC", decimalPlaces: 8 },
  );
  tables.ledgerAccounts.seed(
    {
      id: ids.cash,
      userId: USER,
      name: "RRSP - Cash",
      accountSubType: "INVESTMENT_CASH",
      linkedAccountId: ids.brokerage,
    },
    {
      id: ids.brokerage,
      userId: USER,
      name: "RRSP - Brokerage",
      accountSubType: "INVESTMENT_BROKERAGE",
      linkedAccountId: ids.cash,
    },
    {
      id: ids.chequing,
      userId: USER,
      name: "Chequing",
      accountSubType: null,
      linkedAccountId: null,
    },
    {
      id: ids.otherUsersAccount,
      userId: OTHER_USER,
      name: "Theirs",
      accountSubType: null,
      linkedAccountId: null,
    },
  );
  tables.categories.seed(
    { id: ids.rrspCategory, userId: USER },
    { id: ids.otherUsersCategory, userId: OTHER_USER },
  );
  tables.payees.seed(
    { id: ids.employer, userId: USER },
    { id: ids.otherUsersPayee, userId: OTHER_USER },
  );
  tables.forms.seed(
    { id: ids.t1, userId: USER },
    { id: ids.schedule, userId: USER },
  );
  tables.lines.seed(
    { id: ids.line20800, userId: USER, taxFormId: ids.t1 },
    { id: ids.scheduleLine, userId: USER, taxFormId: ids.schedule },
    { id: ids.otherUsersLine, userId: OTHER_USER, taxFormId: ids.t1 },
  );

  const byEntity = new Map<EntityTarget<unknown>, FakeTable>([
    [RetirementPlan, tables.plans],
    [RetirementPlanAccount, tables.accounts],
    [RetirementPlanLimit, tables.limits],
    [RetirementPlanKind, tables.kinds],
    [RetirementPlanYear, tables.years],
    [RetirementPlanLimitYear, tables.limitYears],
    [Account, tables.ledgerAccounts],
    [Category, tables.categories],
    [Payee, tables.payees],
    [TaxForm, tables.forms],
    [TaxFormLine, tables.lines],
    [Currency, tables.currencies],
  ]);

  // A plan read with its relations, as `loadPlanViews` asks for it.
  const findPlans = tables.plans.find.getMockImplementation()!;
  tables.plans.find.mockImplementation(async (options = {}) => {
    const plans = await findPlans(options);
    return plans.map((plan) => ({
      ...plan,
      accounts: tables.accounts.rows.filter((r) => r.planId === plan.id),
      limits: tables.limits.rows
        .filter((r) => r.planId === plan.id)
        .map((limit) => ({
          ...limit,
          years: tables.limitYears.rows.filter((y) => y.limitId === limit.id),
        })),
      kinds: tables.kinds.rows.filter((r) => r.planId === plan.id),
      years: tables.years.rows.filter((r) => r.planId === plan.id),
    }));
  });

  const manager = {
    getRepository: jest.fn((entity: EntityTarget<unknown>) => {
      const fake = byEntity.get(entity);
      if (!fake) throw new Error("fake manager: unregistered entity");
      return fake;
    }),
    query: jest.fn(async (sql: string) => {
      queries.push(sql);
      return [];
    }),
  };
  const dataSource = {
    transaction: jest.fn(async (fn: (m: unknown) => unknown) => fn(manager)),
  };
  const service = new RetirementPlansService(
    dataSource as unknown as DataSource,
    // The summary read converts through it; the CRUD specs never reach it.
    {} as Partial<
      jest.Mocked<ReportCurrencyService>
    > as unknown as ReportCurrencyService,
    // Likewise the projection read.
    {} as RetirementPlanProjectionsService,
  );
  const lockedFirst = () => {
    const lock = manager.query.mock.invocationCallOrder[0];
    if (lock === undefined) return false;
    return Object.values(tables).every((fake) =>
      [
        fake.find,
        fake.findOne,
        fake.save,
        fake.insert,
        fake.update,
        fake.delete,
      ]
        .flatMap((fn) => fn.mock.invocationCallOrder)
        .every((order) => order > lock),
    );
  };
  return { service, writes, queries, lockedFirst, tables };
}

/** Seeds a stored plan: the RRSP pair from 2020, one limit, one kind. */
export function seedRrspPlan(h: PlanHarness): {
  planId: string;
  limitId: string;
  kindId: string;
} {
  const planId = "b0000000-0000-4000-8000-000000000001";
  const limitId = "b1000000-0000-4000-8000-000000000001";
  const kindId = "b2000000-0000-4000-8000-000000000001";
  h.tables.plans.seed({
    id: planId,
    userId: USER,
    name: "Ken's RRSP",
    holderName: "Ken",
    currencyCode: "CAD",
    deadlineMonth: 3,
    deadlineDay: 1,
    deadlineYearOffset: 1,
  });
  h.tables.accounts.seed(
    {
      id: "b3000000-0000-4000-8000-000000000001",
      userId: USER,
      planId,
      accountId: ids.cash,
      validFrom: "2020-01-01",
      validTo: null,
    },
    {
      id: "b3000000-0000-4000-8000-000000000002",
      userId: USER,
      planId,
      accountId: ids.brokerage,
      validFrom: "2020-01-01",
      validTo: null,
    },
  );
  h.tables.limits.seed({
    id: limitId,
    userId: USER,
    planId,
    name: "Contribution limit",
    position: 0,
    roomMode: "TOTAL",
  });
  h.tables.kinds.seed({
    id: kindId,
    userId: USER,
    planId,
    name: "Personal",
    position: 0,
    limitId,
    categoryId: ids.rrspCategory,
    payeeId: null,
    matchTransfersIn: false,
    taxTreatment: null,
    taxFormId: null,
    taxFormLineId: null,
    taxFormCopy: null,
  });
  return { planId, limitId, kindId };
}

/** A kind as a request sends it, matching the RRSP category, using limit 0. */
export const kind = (over: Record<string, unknown> = {}) => ({
  name: "Personal",
  limitIndex: 0 as number | null,
  categoryId: ids.rrspCategory,
  matchTransfersIn: false,
  ...over,
});

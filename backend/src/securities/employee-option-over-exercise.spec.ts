import { BadRequestException } from "@nestjs/common";
import { EntityManager } from "typeorm";
import { UserPreference } from "../users/entities/user-preference.entity";
import {
  InvestmentAction,
  InvestmentTransaction,
} from "./entities/investment-transaction.entity";
import { Security } from "./entities/security.entity";
import { EmployeeOptionRow } from "./employee-option-summary.util";
import {
  beginGrantExerciseGuard,
  firstDeepenedOverExercise,
} from "./employee-option-over-exercise";

/**
 * docs/specs/stock-options.md section 8, INV-OPTION-005: a write is refused
 * only when it makes a grant's over-exercise worse than it was. The scenario
 * is a QIF file's Grant of 1000 and Exercise of 500 with no Vest rows, which
 * the import records as the file has it.
 */

type Row = Record<string, unknown> & EmployeeOptionRow;

const row = (
  action: InvestmentAction,
  transactionDate: string,
  quantity: number,
  over: Partial<Row> = {},
): Row => ({
  id: `${action}-${transactionDate}-${quantity}`,
  userId: "u1",
  securityId: "grant",
  accountId: "acc",
  action,
  transactionDate,
  quantity,
  status: "UNRECONCILED",
  ...over,
});

const imported: Row[] = [
  row(InvestmentAction.OPTION_GRANT, "2024-01-10", 1000),
  row(InvestmentAction.OPTION_EXERCISE, "2024-06-10", 500),
];

describe("firstDeepenedOverExercise", () => {
  it("refuses any over-exercise when there is no history before the write", () => {
    expect(firstDeepenedOverExercise(null, imported, null)).toEqual({
      date: "2024-06-10",
      vested: 0,
      exercised: 500,
    });
  });

  it("passes a write that leaves the over-exercise as it was (a description edit, voiding the grant row)", () => {
    expect(firstDeepenedOverExercise(imported, imported, null)).toBeNull();
    const grantVoided = [{ ...imported[0], status: "VOID" }, imported[1]];
    expect(firstDeepenedOverExercise(imported, grantVoided, null)).toBeNull();
  });

  it.each([
    ["before the exercise", "2024-03-10"],
    ["after the exercise", "2024-09-10"],
  ])("passes a partial vest dated %s", (_when, date) => {
    const after = [...imported, row(InvestmentAction.OPTION_VEST, date, 200)];
    expect(firstDeepenedOverExercise(imported, after, null)).toBeNull();
  });

  it.each([
    ["on a later day", "2024-07-10"],
    ["on the same day", "2024-06-10"],
  ])("refuses a second exercise %s", (_when, date) => {
    const after = [
      ...imported,
      row(InvestmentAction.OPTION_EXERCISE, date, 10, { id: "second" }),
    ];
    expect(firstDeepenedOverExercise(imported, after, null)).toEqual({
      date,
      vested: 0,
      exercised: 510,
    });
  });

  it("refuses moving the over-exercise earlier, and passes moving it later", () => {
    const vested = [
      ...imported,
      row(InvestmentAction.OPTION_VEST, "2024-03-10", 200),
    ];
    const earlier = [
      vested[0],
      { ...vested[1], transactionDate: "2024-02-10" },
      vested[2],
    ];
    expect(firstDeepenedOverExercise(vested, earlier, null)).toEqual({
      date: "2024-02-10",
      vested: 0,
      exercised: 500,
    });
    const later = [
      vested[0],
      { ...vested[1], transactionDate: "2024-08-10" },
      vested[2],
    ];
    expect(firstDeepenedOverExercise(vested, later, null)).toBeNull();
  });

  it("refuses deleting a vest an exercise stands on, deepening the excess", () => {
    const vests = [
      ...imported,
      row(InvestmentAction.OPTION_VEST, "2024-03-10", 200),
    ];
    expect(firstDeepenedOverExercise(vests, imported, null)).toEqual({
      date: "2024-06-10",
      vested: 0,
      exercised: 500,
    });
  });

  it("leaves out rows after the expiry, as firstOverExercise does", () => {
    const after = [
      ...imported,
      row(InvestmentAction.OPTION_EXERCISE, "2025-02-01", 10),
    ];
    expect(firstDeepenedOverExercise(imported, after, "2025-01-10")).toBeNull();
  });
});

function makeManager(ledger: { rows: Row[] }, securityType: string) {
  const tables = new Map<unknown, () => Row[]>([
    [
      Security,
      () => [
        {
          id: "grant",
          userId: "u1",
          symbol: "ACME ESO",
          securityType,
          expirationDate: null,
        } as unknown as Row,
      ],
    ],
    [InvestmentTransaction, () => ledger.rows],
    [UserPreference, () => []],
  ]);
  const matches = (r: Row, where: Record<string, unknown>) =>
    Object.entries(where).every(([k, v]) =>
      v && typeof v === "object" && "_value" in v
        ? (v as { _value: unknown[] })._value.includes(r[k])
        : r[k] === v,
    );
  const find = jest.fn();
  const manager = {
    getRepository: (entity: unknown) => ({
      findOne: async ({ where }: { where: Record<string, unknown> }) =>
        (tables.get(entity)?.() ?? []).find((r) => matches(r, where)) ?? null,
      find: async ({ where }: { where: Record<string, unknown> }) => {
        find(entity);
        return (tables.get(entity)?.() ?? []).filter((r) => matches(r, where));
      },
    }),
  };
  return { manager: manager as unknown as EntityManager, find };
}

describe("beginGrantExerciseGuard", () => {
  const scope = [{ securityId: "grant", accountId: "acc" }];

  it("reads the grant before the write and passes a partial vest on an imported over-exercise", async () => {
    const ledger = { rows: [...imported] };
    const { manager } = makeManager(ledger, "EMPLOYEE_OPTION");
    const guard = await beginGrantExerciseGuard(manager, "u1", scope);
    ledger.rows = [
      ...ledger.rows,
      row(InvestmentAction.OPTION_VEST, "2024-03-10", 200),
    ];
    await expect(guard.verify()).resolves.toBeUndefined();
  });

  it("refuses a second exercise on the same grant, naming the day and the counts", async () => {
    const ledger = { rows: [...imported] };
    const { manager } = makeManager(ledger, "EMPLOYEE_OPTION");
    const guard = await beginGrantExerciseGuard(manager, "u1", scope);
    ledger.rows = [
      ...ledger.rows,
      row(InvestmentAction.OPTION_EXERCISE, "2024-07-10", 10),
    ];
    const err = await guard.verify().catch((e: unknown) => e);
    expect(err).toBeInstanceOf(BadRequestException);
    expect((err as Error).message).toBe(
      "By 2024-07-10, 510 options of ACME ESO would be exercised in this account, but only 0 had vested.",
    );
  });

  it("reads no rows for a security that is not an employee option, or a scope with no security", async () => {
    const ledger = { rows: [...imported] };
    const { manager, find } = makeManager(ledger, "STOCK");
    const guard = await beginGrantExerciseGuard(manager, "u1", [
      ...scope,
      { securityId: null, accountId: "acc" },
    ]);
    ledger.rows = [
      ...ledger.rows,
      row(InvestmentAction.OPTION_EXERCISE, "2024-07-10", 10),
    ];
    await expect(guard.verify()).resolves.toBeUndefined();
    expect(find).not.toHaveBeenCalled();
  });
});

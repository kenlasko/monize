import { BadRequestException, ConflictException } from "@nestjs/common";
import { DataSource } from "typeorm";
import { AccountsService } from "../accounts/accounts.service";
import { Account } from "../accounts/entities/account.entity";
import { createScopedDbMocks } from "../test-helpers/scoped-db-testing";
import { ApplyWhatIfDto } from "./dto/apply-what-if.dto";
import { FrequencyType } from "./dto/create-scheduled-transaction.dto";
import { ScheduledTransactionOverride } from "./entities/scheduled-transaction-override.entity";
import { ScheduledTransaction } from "./entities/scheduled-transaction.entity";
import { ScheduledTransactionsService } from "./scheduled-transactions.service";
import { ScheduledWhatIfService } from "./scheduled-what-if.service";

jest.mock("../common/db/scoped-db", () =>
  jest.requireActual("../test-helpers/scoped-db-testing").scopedDbMockModule(),
);
jest.mock("../common/db/locks", () => ({
  lockCategoryOwnerShared: jest.fn().mockResolvedValue(undefined),
}));

/**
 * Which write each change of a What If plan becomes, and which are refused
 * before any (docs/specs/bills-what-if.md section 8). That the writes are one
 * transaction and that a repeat stores nothing is
 * `scheduled-what-if-apply.integration.spec.ts`'s, on a real database.
 */
describe("ScheduledWhatIfService", () => {
  const AT = "2031-01-01T10:00:00.000Z";
  let schedule: ScheduledTransaction;
  let overrides: ScheduledTransactionOverride[];
  let intoAccounts: Partial<Account>[];
  let scheduled: Record<string, jest.Mock>;
  let service: ScheduledWhatIfService;

  const bill = (fields: Partial<ScheduledTransaction> = {}) =>
    ({
      id: "st-1",
      name: "Rent",
      amount: -800,
      frequency: "MONTHLY",
      nextDueDate: "2031-01-05",
      startDate: "2031-01-05",
      endDate: null,
      occurrencesRemaining: null,
      customRecurrence: null,
      isActive: true,
      isSplit: false,
      isTransfer: false,
      isInvestment: false,
      amountIsEstimated: false,
      originalCurrencyCode: null,
      originalAmount: null,
      transferAccountId: null,
      updatedAt: new Date(AT),
      ...fields,
    }) as ScheduledTransaction;

  const override = (
    slot: string,
    fields: Partial<ScheduledTransactionOverride> = {},
  ) =>
    ({
      id: `o-${slot}`,
      originalDate: slot,
      overrideDate: slot,
      amount: null,
      isSplit: null,
      updatedAt: new Date(AT),
      ...fields,
    }) as ScheduledTransactionOverride;

  beforeEach(() => {
    schedule = bill();
    overrides = [];
    intoAccounts = [];
    const { manager, dataSource } = createScopedDbMocks();
    manager.findOne = jest.fn(async () => schedule);
    manager.find = jest.fn(async (entity: unknown) =>
      entity === ScheduledTransactionOverride
        ? overrides
        : entity === Account
          ? intoAccounts
          : [{ transferAccountId: "loan-1" }],
    ) as never;
    manager.existsBy = jest.fn().mockResolvedValue(false);
    scheduled = {
      updateWithoutHistory: jest.fn(async (_user, id) => ({
        before: { id },
        after: { id },
      })),
      createWithoutHistory: jest.fn(async (_user, _dto, { id }) => ({ id })),
      createOverride: jest.fn().mockResolvedValue({}),
      updateOverride: jest.fn().mockResolvedValue({}),
      skip: jest.fn(async () => {
        schedule = bill({ nextDueDate: "2031-02-05" });
        return schedule;
      }),
      findOne: jest.fn(async () => schedule),
      recordUpdated: jest.fn(),
      recordCreated: jest.fn(),
    };
    service = new ScheduledWhatIfService(
      dataSource as unknown as DataSource,
      scheduled as unknown as ScheduledTransactionsService,
      {
        findOne: jest.fn().mockResolvedValue({ currencyCode: "CAD" }),
      } as unknown as AccountsService,
    );
  });

  const plan = (changes: Partial<ApplyWhatIfDto>): ApplyWhatIfDto => ({
    seen: [
      {
        id: "st-1",
        updatedAt: AT,
        nextDueDate: "2031-01-05",
        overrides: overrides.map(({ id }) => ({ id, updatedAt: AT })),
      },
    ],
    scheduleChanges: [],
    occurrenceChanges: [],
    newSchedules: [],
    ...changes,
  });

  const permanent = (from: string, fields: object = {}) =>
    plan({
      scheduleChanges: [
        { scheduledTransactionId: "st-1", from, stop: false, ...fields },
      ],
    });
  const payments = (slots: string[], fields: object = {}) =>
    plan({
      occurrenceChanges: [
        { scheduledTransactionId: "st-1", slots, skip: false, ...fields },
      ],
    });
  const apply = (dto: ApplyWhatIfDto) => service.apply("user-1", dto);
  const nothingWritten = () => {
    for (const name of [
      "updateWithoutHistory",
      "createWithoutHistory",
      "createOverride",
      "updateOverride",
      "skip",
      "recordUpdated",
      "recordCreated",
    ]) {
      expect(scheduled[name]).not.toHaveBeenCalled();
    }
  };

  it("ends an estimate when a permanent amount replaces it", async () => {
    schedule = bill({ amountIsEstimated: true });
    await expect(
      apply(permanent("2031-01-05", { amount: -900 })),
    ).resolves.toEqual({ changed: ["st-1"], created: [] });
    expect(scheduled.updateWithoutHistory).toHaveBeenCalledWith(
      "user-1",
      "st-1",
      { amount: -900, amountIsEstimated: false },
      { actorIsDelegate: false },
    );
    expect(scheduled.recordUpdated).toHaveBeenCalledTimes(1);
  });

  it("records a bill as its skips left it", async () => {
    await apply({
      ...permanent("2031-01-05", { amount: -900 }),
      occurrenceChanges: [
        { scheduledTransactionId: "st-1", slots: ["2031-01-05"], skip: true },
      ],
    });
    expect(scheduled.recordUpdated).toHaveBeenCalledWith("user-1", {
      before: { id: "st-1" },
      after: expect.objectContaining({ nextDueDate: "2031-02-05" }),
    });
  });

  it("reads an empty string beside a change as no change", async () => {
    await apply(
      permanent("2031-01-05", { firstDate: "", frequency: "", amount: -900 }),
    );
    expect(scheduled.updateWithoutHistory.mock.calls[0][2]).toEqual({
      amount: -900,
    });
  });

  it("refuses a change of nothing but empty strings", async () => {
    for (const dto of [
      permanent("2031-01-05", { firstDate: "", frequency: "", amount: "" }),
      payments(["2031-01-05"], { amount: "", shiftDays: "" }),
    ]) {
      await expect(apply(dto)).rejects.toThrow(BadRequestException);
    }
    nothingWritten();
  });

  it("takes the edited payments off a pattern it leaves", async () => {
    overrides = [override("2031-01-20"), override("2031-02-05")];
    await apply(permanent("2031-01-05", { firstDate: "2031-01-20" }));
    expect(scheduled.updateWithoutHistory.mock.calls[0][2]).toEqual({
      nextDueDate: "2031-01-20",
      removeOverrideIds: ["o-2031-02-05"],
    });
  });

  it("keeps an earlier payment that already states its lines", async () => {
    overrides = [override("2031-01-05", { isSplit: true })];
    await apply(permanent("2031-03-05", { amount: -900 }));
    expect(scheduled.updateOverride).not.toHaveBeenCalled();
    expect(scheduled.createOverride.mock.calls.map(([, , dto]) => dto)).toEqual(
      [
        {
          originalDate: "2031-02-05",
          overrideDate: "2031-02-05",
          amount: -800,
        },
      ],
    );
  });

  it("holds a later skipped payment of a split at 0 without its lines", async () => {
    schedule = bill({ isSplit: true });
    await apply(payments(["2031-02-05"], { skip: true }));
    expect(scheduled.skip).not.toHaveBeenCalled();
    expect(scheduled.createOverride.mock.calls[0][2]).toEqual({
      originalDate: "2031-02-05",
      overrideDate: "2031-02-05",
      amount: 0,
      autoPost: false,
      isSplit: false,
      splits: null,
    });
  });

  it("creates a made-up transfer in its account's currency", async () => {
    await expect(
      apply(
        plan({
          newSchedules: [
            {
              id: "n-1",
              name: "Save",
              accountId: "a-1",
              transferAccountId: "a-2",
              categoryId: "c-1",
              amount: -5,
              date: "2031-02-01",
              frequency: FrequencyType.MONTHLY,
              payments: 3,
            },
          ],
        }),
      ),
    ).resolves.toEqual({ changed: [], created: ["n-1"] });
    expect(scheduled.createWithoutHistory).toHaveBeenCalledWith(
      "user-1",
      {
        name: "Save",
        accountId: "a-1",
        amount: -5,
        currencyCode: "CAD",
        frequency: "MONTHLY",
        nextDueDate: "2031-02-01",
        occurrencesRemaining: 3,
        categoryId: "c-1",
        isTransfer: true,
        transferAccountId: "a-2",
      },
      { actorIsDelegate: false, id: "n-1" },
    );
    expect(scheduled.recordCreated).toHaveBeenCalledWith("user-1", {
      id: "n-1",
    });
  });

  it.each<[string, Partial<ScheduledTransaction>, () => ApplyWhatIfDto]>([
    [
      "a permanent amount of a foreign-currency bill",
      { originalCurrencyCode: "EUR", originalAmount: -500 },
      () => permanent("2031-01-05", { amount: -1 }),
    ],
    [
      "a later permanent amount of an estimated bill",
      { amountIsEstimated: true },
      () => permanent("2031-02-05", { amount: -1 }),
    ],
    [
      "a later frequency",
      {},
      () => permanent("2031-02-05", { frequency: FrequencyType.WEEKLY }),
    ],
    [
      "a later skip of an investment",
      { isInvestment: true },
      () => payments(["2031-02-05"], { skip: true }),
    ],
    [
      "a new amount of an investment",
      { isInvestment: true },
      () => payments(["2031-02-05"], { amount: -1 }),
    ],
    ["a permanent change of nothing", {}, () => permanent("2031-01-05")],
    ["a payment change of nothing", {}, () => payments(["2031-01-05"])],
    [
      "a payment past the end of the schedule",
      { occurrencesRemaining: 1 },
      () => payments(["2031-02-05"], { amount: -1 }),
    ],
  ])("refuses %s before any write", async (_name, fields, dto) => {
    schedule = bill(fields);
    await expect(apply(dto())).rejects.toThrow(BadRequestException);
    nothingWritten();
  });

  it("refuses a later skip of a split that pays a loan", async () => {
    schedule = bill({ isSplit: true });
    intoAccounts = [{ id: "loan-1", accountType: "LOAN" as never }];
    await expect(
      apply(payments(["2031-02-05"], { skip: true })),
    ).rejects.toThrow(BadRequestException);
    nothingWritten();
  });

  it("refuses a new amount on a payment that states its own lines", async () => {
    overrides = [override("2031-02-05", { isSplit: true })];
    await expect(
      apply(payments(["2031-02-05"], { amount: -1 })),
    ).rejects.toThrow(BadRequestException);
    nothingWritten();
  });

  it("holds a later amount back when too many payments come before it", async () => {
    schedule = bill({ frequency: "DAILY" });
    await expect(
      apply(permanent("2031-12-05", { amount: -1 })),
    ).rejects.toThrow(BadRequestException);
    nothingWritten();
  });

  it("refuses an inactive schedule and a repeated new id as changed", async () => {
    schedule = bill({ isActive: false });
    await expect(
      apply(payments(["2031-01-05"], { amount: -1 })),
    ).rejects.toThrow(ConflictException);
    nothingWritten();
  });
});

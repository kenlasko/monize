import {
  delegateOccurrenceAmount,
  delegateReadsWholeSchedule,
  delegateScheduleView,
} from "./delegate-schedule-view.util";

const SHARED = "shared";
const readable = new Set([SHARED]);

type Row = Parameters<typeof delegateScheduleView>[0];

const row = (overrides: Record<string, unknown> = {}): Row =>
  ({
    id: "st-1",
    accountId: "hidden",
    account: { id: "hidden", name: "Owner Chequing" },
    name: "Pay",
    payeeName: "Employer",
    amount: 4000,
    currencyCode: "USD",
    description: "gross 5000",
    tagIds: ["tag-1"],
    isSplit: true,
    splits: [
      { categoryId: "salary", transferAccountId: null, amount: 5000 },
      { transferAccountId: SHARED, amount: -600.1 },
      { transferAccountId: SHARED, amount: -0.2 },
      { transferAccountId: "other", amount: -399.7 },
    ],
    nextOverride: null,
    futureOverrides: [],
    ...overrides,
  }) as unknown as Row;

const override = (overrides: Record<string, unknown> = {}) => ({
  id: "ovr-1",
  scheduledTransactionId: "st-1",
  originalDate: "2026-12-31",
  overrideDate: "2026-12-30",
  amount: null,
  isSplit: null,
  splits: null,
  description: "bonus 9000",
  effectiveAmount: 9000,
  ...overrides,
});

describe("delegateReadsWholeSchedule", () => {
  it.each([
    ["on a readable account", { accountId: SHARED }, true],
    [
      "a transfer into one",
      { accountId: "x", isTransfer: true, transferAccountId: SHARED },
      true,
    ],
    ["on a hidden account", { accountId: "x" }, false],
    [
      "a transfer between hidden accounts",
      { accountId: "x", isTransfer: true, transferAccountId: "y" },
      false,
    ],
  ])("%s", (_name, schedule, expected) => {
    expect(delegateReadsWholeSchedule(schedule, readable)).toBe(expected);
  });
});

describe("delegateScheduleView", () => {
  it("is the readable transfer lines alone, at their own exact sum", () => {
    const view = delegateScheduleView(row(), readable)!;

    expect(view.amount).toBe(-600.3);
    expect(view.effectiveAmount).toBe(-600.3);
    expect(view.splits).toHaveLength(2);
    expect(view.account).toEqual({ id: "hidden", name: "Hidden account" });
    // Still a split of transfer lines, which a client reads as a transfer.
    expect(view).toMatchObject({ isSplit: true, isTransfer: false });
    expect(view).toMatchObject({ description: null, tagIds: [] });
  });

  it("carries no field of the row it was not written to carry", () => {
    const view = delegateScheduleView(
      row({ aColumnAddedLater: "secret" }),
      readable,
    );

    expect(JSON.stringify(view)).not.toMatch(
      /secret|Owner Chequing|salary|5000|4000|other|tag-1/,
    );
  });

  it("shows a readable line's account and amount, never its memo, category or tags", () => {
    const view = delegateScheduleView(
      row({
        splits: [
          {
            id: "line-1",
            kind: "transfer",
            transferAccountId: SHARED,
            transferAccount: {
              id: SHARED,
              name: "Joint Savings",
              accountType: "SAVINGS",
              currencyCode: "USD",
              currentBalance: 12345,
            },
            amount: -600,
            memo: "after the 5000 salary",
            categoryId: "cat-private",
            tags: [{ id: "tag-private", name: "private" }],
            investmentQuantity: 3,
          },
        ],
      }),
      readable,
    )!;

    expect(view.splits).toEqual([
      {
        id: "line-1",
        kind: "transfer",
        transferAccountId: SHARED,
        transferAccount: {
          id: SHARED,
          name: "Joint Savings",
          accountType: "SAVINGS",
          currencyCode: "USD",
        },
        amount: -600,
        categoryId: null,
        category: null,
        memo: null,
        tags: [],
        tagIds: [],
      },
    ]);
  });

  it("prices a loan bill's next occurrence from the template, and withholds a later one's", () => {
    const loanLine = {
      transferAccountId: SHARED,
      transferAccount: {
        id: SHARED,
        name: "Mortgage",
        accountType: "MORTGAGE",
      },
      amount: -1200,
    };
    const next = override({ originalDate: "2026-12-31", amount: 4500 });
    const later = override({
      id: "ovr-2",
      originalDate: "2027-01-31",
      amount: 4500,
    });
    const view = delegateScheduleView(
      row({
        nextDueDate: "2026-12-31",
        splits: [loanLine],
        nextOverride: next,
        futureOverrides: [next, later],
      }),
      readable,
    )!;

    expect(view).toMatchObject({
      effectiveAmount: -1200,
      effectiveAmountComplete: true,
    });
    expect(view.nextOverride).toMatchObject({
      effectiveAmount: -1200,
      effectiveAmountComplete: true,
    });
    expect(view.futureOverrides[1]).toMatchObject({
      effectiveAmount: null,
      effectiveAmountComplete: false,
    });
  });

  it("matches an override line whose account id was stored in upper case", () => {
    const view = delegateScheduleView(
      row({
        splits: [],
        futureOverrides: [
          override({
            isSplit: true,
            splits: [
              {
                categoryId: null,
                transferAccountId: "ABCDEF00-0000-4000-8000-000000000001",
                amount: -7,
              },
            ],
          }),
        ],
      }),
      new Set(["abcdef00-0000-4000-8000-000000000001"]),
    );

    expect(view?.futureOverrides[0].effectiveAmount).toBe(-7);
  });

  it("carries the payee as its id and name alone", () => {
    const view = delegateScheduleView(
      row({
        payeeId: "payee-1",
        payee: { id: "payee-1", name: "Employer", defaultCategoryId: "cat-x" },
      }),
      readable,
    )!;

    expect(view.payee).toEqual({ id: "payee-1", name: "Employer" });
  });

  it("is null when no line pays a readable account", () => {
    expect(
      delegateScheduleView(
        row({ splits: [{ transferAccountId: "other", amount: -1 }] }),
        readable,
      ),
    ).toBeNull();
    expect(
      delegateScheduleView(row({ isSplit: false, splits: [] }), readable),
    ).toBeNull();
  });

  it("narrows an override's own lines, and hides what it says of the rest", () => {
    const next = override({
      isSplit: true,
      amount: 8100,
      splits: [
        { categoryId: "salary", amount: 9000 },
        { categoryId: null, transferAccountId: SHARED, amount: -900 },
      ],
    });
    const view = delegateScheduleView(
      row({ nextOverride: next, futureOverrides: [next] }),
      readable,
    )!;

    expect(view.nextOverride).toMatchObject({
      overrideDate: "2026-12-30",
      amount: -900,
      effectiveAmount: -900,
      description: null,
    });
    expect(view.futureOverrides).toHaveLength(1);
    expect(JSON.stringify(view)).not.toMatch(/9000|8100|bonus/);
  });

  it("prices an override that states no lines from the schedule's own", () => {
    const view = delegateScheduleView(
      row({ nextOverride: override({ amount: 4500 }) }),
      readable,
    )!;

    expect(view.nextOverride).toMatchObject({
      amount: null,
      effectiveAmount: -600.3,
    });
  });

  it("moves nothing on an occurrence an override unsplits", () => {
    const view = delegateScheduleView(
      row({ nextOverride: override({ isSplit: false, amount: 4500 }) }),
      readable,
    )!;

    expect(view.nextOverride).toMatchObject({ amount: 0, effectiveAmount: 0 });
  });

  it("shows a schedule only an override's line pays the account from", () => {
    const view = delegateScheduleView(
      row({
        splits: [{ transferAccountId: "other", amount: -5 }],
        futureOverrides: [
          override({
            isSplit: true,
            splits: [
              { categoryId: null, transferAccountId: SHARED, amount: -7 },
            ],
          }),
        ],
      }),
      readable,
    )!;

    expect(view).toMatchObject({ amount: 0, splits: [] });
    expect(view.futureOverrides[0].effectiveAmount).toBe(-7);
  });
});

describe("delegateOccurrenceAmount", () => {
  const occurrence = (overrides: Record<string, unknown> = {}) => ({
    transferLines: [
      { transferAccountId: SHARED, amount: -600 },
      { transferAccountId: "other", amount: -400 },
    ],
    transferLinesUnknown: false,
    loanAccountId: null,
    ...overrides,
  });

  it("sums the lines paying a readable account", () => {
    expect(delegateOccurrenceAmount(occurrence(), readable)).toBe(-600);
  });

  it("is undefined when none does", () => {
    expect(
      delegateOccurrenceAmount(occurrence({ transferLines: [] }), readable),
    ).toBeUndefined();
  });

  it("is unknown, not the template's figure, for a loan line nobody could price", () => {
    expect(
      delegateOccurrenceAmount(
        occurrence({
          transferLines: [],
          transferLinesUnknown: true,
          loanAccountId: SHARED,
        }),
        readable,
      ),
    ).toBeNull();
  });

  it("sums a readable line beside an unpriced loan the delegate cannot read", () => {
    expect(
      delegateOccurrenceAmount(
        occurrence({
          transferLines: [
            { transferAccountId: "mortgage", amount: -1200 },
            { transferAccountId: SHARED, amount: -200 },
          ],
          transferLinesUnknown: true,
          loanAccountId: "mortgage",
        }),
        readable,
      ),
    ).toBe(-200);
  });

  it("says nothing about an unpriced loan the delegate cannot read", () => {
    expect(
      delegateOccurrenceAmount(
        occurrence({
          transferLines: [],
          transferLinesUnknown: true,
          loanAccountId: "other",
        }),
        readable,
      ),
    ).toBeUndefined();
  });
});

import { plainToInstance } from "class-transformer";
import { validate } from "class-validator";
import { ApplyWhatIfDto, WHAT_IF_MAX_SLOTS } from "./apply-what-if.dto";

const ID = "11111111-2222-4333-8444-555555555555";

const errorsOf = async (body: object): Promise<string[]> => {
  const flatten = (
    errors: Awaited<ReturnType<typeof validate>>,
    path = "",
  ): string[] =>
    errors.flatMap((e) => [
      ...(e.constraints ? [`${path}${e.property}`] : []),
      ...flatten(e.children ?? [], `${path}${e.property}.`),
    ]);
  return flatten(
    await validate(
      plainToInstance(ApplyWhatIfDto, {
        seen: [],
        scheduleChanges: [],
        occurrenceChanges: [],
        newSchedules: [],
        ...body,
      }),
      { whitelist: true, forbidNonWhitelisted: true },
    ),
  );
};

const slots = {
  scheduledTransactionId: ID,
  slots: ["2031-01-05"],
  skip: false,
};
const from = { scheduledTransactionId: ID, from: "2031-01-05", stop: false };
const item = {
  id: ID,
  name: "Roof",
  accountId: ID,
  amount: -5,
  date: "2031-01-05",
  frequency: "ONCE",
};

describe("ApplyWhatIfDto", () => {
  it("accepts an empty plan and one of each change", async () => {
    expect(await errorsOf({})).toEqual([]);
    expect(
      await errorsOf({
        seen: [
          {
            id: ID,
            updatedAt: "2031-01-01T10:00:00.000Z",
            nextDueDate: "2031-01-05",
            overrides: [{ id: ID, updatedAt: "2031-01-01T10:00:00.000Z" }],
          },
        ],
        scheduleChanges: [
          { ...from, amount: null, firstDate: null, frequency: "WEEKLY" },
        ],
        occurrenceChanges: [{ ...slots, amount: -1.5, shiftDays: -3 }],
        newSchedules: [
          {
            ...item,
            transferAccountId: null,
            categoryId: null,
            payments: null,
          },
        ],
      }),
    ).toEqual([]);
  });

  it.each<[string, object, string]>([
    [
      "a day that does not exist",
      { occurrenceChanges: [{ ...slots, slots: ["2031-02-30"] }] },
      "occurrenceChanges.0.slots",
    ],
    [
      "no payment",
      { occurrenceChanges: [{ ...slots, slots: [] }] },
      "occurrenceChanges.0.slots",
    ],
    [
      "too many payments",
      {
        occurrenceChanges: [
          {
            ...slots,
            slots: Array.from(
              { length: WHAT_IF_MAX_SLOTS + 1 },
              () => "2031-01-05",
            ),
          },
        ],
      },
      "occurrenceChanges.0.slots",
    ],
    [
      "a move of more than a year",
      { occurrenceChanges: [{ ...slots, shiftDays: 367 }] },
      "occurrenceChanges.0.shiftDays",
    ],
    [
      "an amount that is not a number",
      { scheduleChanges: [{ ...from, amount: "12" }] },
      "scheduleChanges.0.amount",
    ],
    [
      "the Custom frequency",
      { scheduleChanges: [{ ...from, frequency: "CUSTOM" }] },
      "scheduleChanges.0.frequency",
    ],
    [
      "a made-up item without a name",
      { newSchedules: [{ ...item, name: "" }] },
      "newSchedules.0.name",
    ],
    [
      "a count of no payments",
      { newSchedules: [{ ...item, payments: 0 }] },
      "newSchedules.0.payments",
    ],
    [
      "a field it does not know",
      { newSchedules: [{ ...item, currencyCode: "EUR" }] },
      "newSchedules.0.currencyCode",
    ],
  ])("refuses %s", async (_name, body, path) => {
    expect(await errorsOf(body)).toContain(path);
  });
});

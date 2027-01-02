import { planFingerprint } from "./bank-sync-plan-fingerprint";
import {
  canShowFromStore,
  lacksNewerRow,
  withRowsBeforeDownload,
} from "./bank-sync-stored-review";
import { bankTransaction } from "./bank-sync-testing";
import type { ReviewRow } from "./bank-sync-waiting-rows";
import { explainBankImport } from "./bank-transaction-planner";

const key = (digit: string) => `simplefin:v1:${digit.repeat(64)}`;
const FETCHED = "2026-09-20T08:00:00.000Z";
const WINDOW = { dateFrom: "2026-08-01", dateTo: "2026-09-22" };
const DOWNLOAD = { dateFrom: "2026-09-13", fetchedAt: FETCHED };

const row = (
  digit: string,
  bookingDate: string,
  over: Partial<ReviewRow> = {},
): ReviewRow => ({
  externalKey: key(digit),
  bookingDate,
  since: new Date("2026-09-10T08:00:00.000Z"),
  content: {
    externalKey: key(digit),
    transactionDate: bookingDate,
    amount: -12.5,
    currencyCode: "USD",
    payeeText: "Cafe Example",
    description: "Cafe Example",
    referenceNumber: null,
  },
  ...over,
});

/** The plan of a bank that listed one row of 15 September, by this key. */
const listed = (digit: string, bookingDate = "2026-09-15", amount = "3.00") =>
  explainBankImport(
    [
      bankTransaction({
        externalKey: key(digit),
        entryReference: key(digit),
        bookingDate,
        amount,
        currencyCode: "USD",
      }),
    ],
    {
      accountCurrencyCode: "USD",
      syncFromDate: "2026-01-01",
      today: "2026-09-22",
    },
  );
const keysOf = (explained: ReturnType<typeof listed>) =>
  explained.plan.planned.map((planned) => planned.externalKey);

describe("a review answered by a stored download (issue #3491)", () => {
  it("shows a row from before the download from what was stored about it", () => {
    const shown = withRowsBeforeDownload(
      listed("a"),
      [row("b", "2026-08-10")],
      WINDOW,
      DOWNLOAD,
    );
    expect(keysOf(shown)).toEqual([key("a"), key("b")]);
    expect(shown.entries[1]).toMatchObject({
      outcome: "planned",
      externalKey: key("b"),
      transactionDate: "2026-08-10",
      amount: -12.5,
      currencyCode: "USD",
      payeeText: "Cafe Example",
      direction: "debit",
    });
  });

  it("plans it exactly as the bank's own listing would, so the fingerprint is the same", () => {
    const fromStore = withRowsBeforeDownload(
      listed("a"),
      [row("b", "2026-08-10")],
      WINDOW,
      DOWNLOAD,
    ).plan.planned[1];
    const fromBank = listed("b", "2026-08-10", "12.50").plan.planned[0];
    expect(fromStore.direction).toBe(fromBank.direction);
    expect(planFingerprint([fromStore])).toBe(planFingerprint([fromBank]));
  });

  it("leaves the plan alone when the download holds every row, or the row is outside the dates asked for", () => {
    const plan = listed("a");
    for (const rows of [
      [],
      [row("a", "2026-08-10")],
      [row("b", "2026-07-31")],
      // Past the download's first week: the bank did not list it then.
      [row("b", "2026-09-20")],
      [row("b", "2026-08-10", { content: null })],
    ])
      expect(withRowsBeforeDownload(plan, rows, WINDOW, DOWNLOAD)).toBe(plan);
  });

  it("keeps a row the bank may have moved to before a short download", () => {
    // Stored as 19 September; the bank may date it up to a week earlier now,
    // and the download begins on the 13th.
    const moved = row("b", "2026-09-19");
    expect(
      keysOf(withRowsBeforeDownload(listed("a"), [moved], WINDOW, DOWNLOAD)),
    ).toEqual([key("a"), key("b")]);
    // A download of the whole window would hold it, so the bank dropped it.
    const plan = listed("a");
    const whole = { dateFrom: "2026-09-13", dateTo: "2026-09-22" };
    expect(withRowsBeforeDownload(plan, [moved], whole, DOWNLOAD)).toBe(plan);
  });

  it("can show the rows only when the content of each is stored, in the account's currency", () => {
    const stored = row("a", "2026-08-10");
    expect(canShowFromStore([stored], "usd")).toBe(true);
    expect(canShowFromStore([stored], "EUR")).toBe(false);
    expect(
      canShowFromStore(
        [stored, row("b", "2026-09-15", { content: null })],
        "USD",
      ),
    ).toBe(false);
  });

  it("knows a download that lacks a row held since, and no other missing row", () => {
    const since = new Date("2026-09-21T08:00:00.000Z");
    const lacks = (rows: ReviewRow[]) =>
      lacksNewerRow(listed("a"), rows, WINDOW, DOWNLOAD);
    expect(lacks([row("b", "2026-09-21", { since })])).toBe(true);
    // The bank no longer listed it when the download was made.
    expect(lacks([row("b", "2026-09-15")])).toBe(false);
    // Shown from what was stored about it.
    expect(lacks([row("b", "2026-08-10", { since })])).toBe(false);
    expect(lacks([row("b", "2026-09-19", { since })])).toBe(false);
    expect(lacks([row("a", "2026-09-15", { since })])).toBe(false);
    expect(lacks([row("b", "2026-09-23", { since })])).toBe(false);
  });
});

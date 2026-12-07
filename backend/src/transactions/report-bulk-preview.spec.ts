import { ConflictException } from "@nestjs/common";
import type { EntityManager } from "typeorm";
import {
  readReportBulkPreview,
  reportSelectionChanged,
  updatesParent,
} from "./report-bulk-preview";
import { TransactionStatus } from "./entities/transaction.entity";

// The spec's split fixture: one EUR parent of -3 with a +5 line the income bar
// shows and a -8 line it hides (docs/specs/report-bulk-actions.md).
function row(
  overrides: Partial<Record<string, string | null>> = {},
): Record<string, string | null> {
  return {
    id: "parent",
    account: "Checking",
    date: "2026-11-02",
    payee: "Cafe",
    amount: "-3.00000000",
    currency: "EUR",
    status: "UNRECONCILED",
    splitId: "income-line",
    splitAmount: "5.00000000",
    memo: "receipt",
    label: null,
    kind: null,
    ...overrides,
  };
}

const splitRows = () => [
  row(),
  row({ splitId: "hidden-line", splitAmount: "-8.00000000", memo: "purchase" }),
];

function manager(rows: Record<string, string | null>[]) {
  const query = jest.fn().mockResolvedValue(rows);
  return { m: { query } as unknown as EntityManager, query };
}

describe("report bulk preview", () => {
  describe("updatesParent", () => {
    it("is false for a category-only edit, which changes matching lines alone", () => {
      expect(updatesParent({ mode: "ids", categoryId: "cat" })).toBe(false);
    });

    it.each(["payeeId", "payeeName", "description", "status", "tagIds"])(
      "is true when the edit sets %s, a field of the whole transaction",
      (key) => {
        expect(updatesParent({ mode: "ids", [key]: null })).toBe(true);
      },
    );
  });

  it("refuses a changed selection with the translated conflict", () => {
    expect(reportSelectionChanged()).toBeInstanceOf(ConflictException);
  });

  it("reads nothing for an empty selection", async () => {
    const { m, query } = manager([]);
    const preview = await readReportBulkPreview(m, "user", [], "delete", {
      mode: "ids",
    });
    expect(query).not.toHaveBeenCalled();
    expect(preview).toMatchObject({ count: 0, partial: [] });
  });

  it("counts a parent once and lists its matching and hidden lines", async () => {
    const { m, query } = manager([
      row({ splitId: "first", splitAmount: "2.00000000" }),
      row({ splitId: "second", splitAmount: "3.00000000" }),
      row({ splitId: "hidden", splitAmount: "-8.00000000" }),
    ]);
    const preview = await readReportBulkPreview(
      m,
      "user",
      [
        { transactionId: "parent", splitId: "first" },
        { transactionId: "parent", splitId: "second" },
      ],
      "delete",
      { mode: "filter" },
    );
    expect(query).toHaveBeenCalledWith(expect.any(String), [
      "user",
      ["parent"],
    ]);
    expect(preview.count).toBe(1);
    expect(preview.partial).toEqual([
      expect.objectContaining({
        id: "parent",
        amount: "-3.00000000",
        currency: "EUR",
        lines: [
          expect.objectContaining({ id: "first", matches: true }),
          expect.objectContaining({ id: "second", matches: true }),
          expect.objectContaining({ id: "hidden", matches: false }),
        ],
      }),
    ]);
  });

  it("does not list a parent whose every line is in the report, or one without lines", async () => {
    const { m } = manager([
      row({ id: "whole", splitId: null, splitAmount: null }),
      row({ id: "split", splitId: "a" }),
      row({ id: "split", splitId: "b", splitAmount: "6.00000000" }),
    ]);
    const preview = await readReportBulkPreview(
      m,
      "user",
      [
        { transactionId: "whole", splitId: null },
        { transactionId: "split", splitId: "a" },
        { transactionId: "split", splitId: "b" },
      ],
      "delete",
      { mode: "filter" },
    );
    expect(preview).toMatchObject({ count: 2, partial: [] });
  });

  it("refuses when a selected parent is no longer the caller's", async () => {
    const { m } = manager([row({ id: "kept", splitId: null })]);
    await expect(
      readReportBulkPreview(
        m,
        "user",
        [
          { transactionId: "kept", splitId: null },
          { transactionId: "gone", splitId: null },
        ],
        "delete",
        { mode: "ids" },
      ),
    ).rejects.toBeInstanceOf(ConflictException);
  });

  describe("the digest a confirmation must carry", () => {
    const postings = [{ transactionId: "parent", splitId: "income-line" }];
    async function digest(
      rows = splitRows(),
      action: "delete" | "update" = "delete",
      dto: Record<string, unknown> = { mode: "filter" },
      selected = postings,
    ) {
      return (
        await readReportBulkPreview(
          manager(rows).m,
          "user",
          selected,
          action,
          dto as never,
        )
      ).digest;
    }

    it("is the same for the same rows and request", async () => {
      expect(await digest()).toMatch(/^[a-f0-9]{64}$/);
      expect(await digest()).toBe(await digest());
    });

    it("changes when a hidden line's amount changes after the preview", async () => {
      const stale = splitRows();
      stale[1] = { ...stale[1], splitAmount: "-9.00000000" };
      expect(await digest(stale)).not.toBe(await digest());
    });

    it("changes when the parent's status changes after the preview", async () => {
      const stale = splitRows().map((r) => ({ ...r, status: "CLEARED" }));
      expect(await digest(stale)).not.toBe(await digest());
    });

    it("changes with the requested action and field values", async () => {
      const cleared = { mode: "filter", status: TransactionStatus.CLEARED };
      const voided = { mode: "filter", status: TransactionStatus.VOID };
      expect(await digest(splitRows(), "update", cleared)).not.toBe(
        await digest(),
      );
      expect(await digest(splitRows(), "update", cleared)).not.toBe(
        await digest(splitRows(), "update", voided),
      );
      expect(
        await digest(splitRows(), "update", { ...cleared, categoryId: "cat" }),
      ).not.toBe(await digest(splitRows(), "update", cleared));
    });

    it("ignores fields a delete does not apply", async () => {
      expect(
        await digest(splitRows(), "delete", { mode: "filter", status: "VOID" }),
      ).toBe(await digest());
    });

    it("changes when a different line of the parent is the matching one", async () => {
      expect(
        await digest(splitRows(), "delete", { mode: "filter" }, [
          { transactionId: "parent", splitId: "hidden-line" },
        ]),
      ).not.toBe(await digest());
    });
  });
});

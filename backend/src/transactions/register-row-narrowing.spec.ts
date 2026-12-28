import { SelectQueryBuilder } from "typeorm";
import { attachmentReachableFromTransactionSql } from "../attachments/attachment-parent";
import { primaryAttachmentSql } from "../attachments/primary-attachment.util";
import { TransactionStatus } from "./entities/transaction.entity";
import {
  applyRegisterRowNarrowing,
  RegisterRowNarrowing,
  registerRowNarrows,
} from "./register-row-narrowing";
import { buildTagKeyFilterClause } from "./tag-key-filter.util";

const NONE: RegisterRowNarrowing = {
  statuses: undefined,
  originalCurrencyCodes: undefined,
  hasAttachments: undefined,
  tagKeyFilter: undefined,
};

function recorder() {
  const andWhere = jest.fn();
  const qb = { andWhere } as unknown as SelectQueryBuilder<object>;
  andWhere.mockReturnValue(qb);
  return { qb, andWhere };
}

describe("registerRowNarrows", () => {
  it.each<[Partial<RegisterRowNarrowing> | undefined, boolean]>([
    [undefined, false],
    [{}, false],
    [NONE, false],
    [{ statuses: [], originalCurrencyCodes: [] }, false],
    [{ statuses: [TransactionStatus.CLEARED] }, true],
    [{ originalCurrencyCodes: ["USD"] }, true],
    [{ hasAttachments: true }, true],
    // "Only without attachments" is a filter, not the absence of one.
    [{ hasAttachments: false }, true],
    [{ tagKeyFilter: { key: "country", op: "noValue" } }, true],
  ])("%j narrows: %s", (filters, expected) => {
    expect(registerRowNarrows(filters)).toBe(expected);
  });
});

describe("applyRegisterRowNarrowing", () => {
  it("adds nothing when no filter is set", () => {
    const { qb, andWhere } = recorder();
    applyRegisterRowNarrowing(qb, "t", NONE, "p");
    expect(andWhere).not.toHaveBeenCalled();
  });

  it("ignores empty status and currency lists", () => {
    const { qb, andWhere } = recorder();
    applyRegisterRowNarrowing(
      qb,
      "t",
      { ...NONE, statuses: [], originalCurrencyCodes: [] },
      "p",
    );
    expect(andWhere).not.toHaveBeenCalled();
  });

  it("names every parameter and alias under the caller's prefix", () => {
    const { qb, andWhere } = recorder();
    const tagKeyFilter = {
      key: "country",
      op: "contains" as const,
      value: "can",
    };
    applyRegisterRowNarrowing(
      qb,
      "t",
      {
        statuses: [TransactionStatus.CLEARED],
        originalCurrencyCodes: ["USD"],
        hasAttachments: true,
        tagKeyFilter,
      },
      "bulk",
    );

    const expectedTagKey = buildTagKeyFilterClause(
      "t",
      tagKeyFilter,
      "bulkTkf",
    );
    expect(andWhere).toHaveBeenCalledWith(
      expectedTagKey.clause,
      expectedTagKey.params,
    );
    expect(andWhere).toHaveBeenCalledWith("t.status IN (:...bulkStatuses)", {
      bulkStatuses: [TransactionStatus.CLEARED],
    });
    expect(andWhere).toHaveBeenCalledWith(
      "t.original_currency_code IN (:...bulkCurrencies)",
      { bulkCurrencies: ["USD"] },
    );
    expect(andWhere).toHaveBeenCalledWith(
      "EXISTS (SELECT 1 FROM transaction_attachments bulkTa WHERE " +
        `${attachmentReachableFromTransactionSql("bulkTa", "t.id")} ` +
        `AND ${primaryAttachmentSql("bulkTa")})`,
    );
  });

  it("negates the attachment subquery for hasAttachments false", () => {
    const { qb, andWhere } = recorder();
    applyRegisterRowNarrowing(qb, "t", { ...NONE, hasAttachments: false }, "p");
    expect(andWhere).toHaveBeenCalledWith(
      expect.stringMatching(
        /^NOT EXISTS \(SELECT 1 FROM transaction_attachments pTa /,
      ),
    );
  });
});

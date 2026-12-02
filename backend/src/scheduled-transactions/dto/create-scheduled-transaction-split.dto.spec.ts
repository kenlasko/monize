import "reflect-metadata";
import { plainToInstance } from "class-transformer";
import { validateSync } from "class-validator";
import { BadRequestException, ValidationPipe } from "@nestjs/common";
import { CreateScheduledTransactionSplitDto } from "./create-scheduled-transaction-split.dto";
import { CreateScheduledTransactionOverrideDto } from "./scheduled-transaction-override.dto";
import { PostScheduledTransactionDto } from "./post-scheduled-transaction.dto";

/**
 * A transfer line carries its account and, optionally, a category
 * (INV-CATEGORY-002): both ids are checked, neither skips the other's.
 */
describe("CreateScheduledTransactionSplitDto", () => {
  const UUID_A = "00000000-0000-4000-8000-000000000001";
  const UUID_B = "00000000-0000-4000-8000-000000000002";
  const errorsOf = (plain: Record<string, unknown>) =>
    validateSync(
      plainToInstance(CreateScheduledTransactionSplitDto, {
        amount: -10,
        ...plain,
      }),
    ).map((error) => error.property);

  it("accepts a transfer line with a category, and each line kind alone", () => {
    expect(errorsOf({ transferAccountId: UUID_A, categoryId: UUID_B })).toEqual(
      [],
    );
    expect(errorsOf({ categoryId: UUID_B })).toEqual([]);
    expect(errorsOf({ transferAccountId: UUID_A })).toEqual([]);
    expect(errorsOf({ categoryId: null, transferAccountId: "" })).toEqual([]);
  });

  it("refuses a malformed id on a transfer line that carries both", () => {
    expect(
      errorsOf({ transferAccountId: "not-a-uuid", categoryId: "also-not" }),
    ).toEqual(["categoryId", "transferAccountId"]);
    expect(errorsOf({ transferAccountId: UUID_A, categoryId: "bad" })).toEqual([
      "categoryId",
    ]);
  });

  // The template of a scheduled split's investment line
  // (docs/specs/investment-charges.md 2.4 and 7.4), through the production
  // pipe, which refuses a field a DTO does not declare.
  describe("an investment line's charges and income category", () => {
    const pipe = new ValidationPipe({
      whitelist: true,
      forbidNonWhitelisted: true,
      transform: true,
    });
    const investment = {
      action: "DIVIDEND",
      securityId: UUID_A,
      quantity: 1,
      price: 10,
      charges: [{ kind: "TAX", amount: 1.5, categoryId: UUID_B }],
      incomeCategoryId: UUID_B,
    };
    const line = { splitKind: "investment", amount: 8.5, investment };

    it("is accepted on the schedule's split and validated there", async () => {
      const dto = await pipe.transform(line, {
        type: "body",
        metatype: CreateScheduledTransactionSplitDto,
        data: "",
      });
      expect(dto.investment.charges).toHaveLength(1);
      expect(dto.investment.incomeCategoryId).toBe(UUID_B);
      expect(
        errorsOf({
          investment: { ...investment, charges: [{ kind: "TIP", amount: -1 }] },
        }),
      ).toEqual(["investment"]);
    });

    it("is refused on an occurrence's lines, whose dialogs do not edit them", async () => {
      const {
        charges: _charges,
        incomeCategoryId: _income,
        ...commissionOnly
      } = investment;
      const occurrence = { amount: 8.5, isSplit: true };
      for (const [metatype, body] of [
        [
          CreateScheduledTransactionOverrideDto,
          {
            ...occurrence,
            originalDate: "2026-05-09",
            overrideDate: "2026-05-09",
          },
        ],
        [
          PostScheduledTransactionDto,
          { ...occurrence, expectedOccurrenceDate: "2026-05-09" },
        ],
      ] as const) {
        const metadata = { type: "body" as const, metatype, data: "" };
        await expect(
          pipe.transform(
            { ...body, splits: [{ ...line, investment: commissionOnly }] },
            metadata,
          ),
        ).resolves.toBeDefined();
        await expect(
          pipe.transform({ ...body, splits: [line] }, metadata),
        ).rejects.toBeInstanceOf(BadRequestException);
      }
    });
  });
});

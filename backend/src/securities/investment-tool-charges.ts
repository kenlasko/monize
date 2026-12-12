import { BadRequestException, NotFoundException } from "@nestjs/common";
import { isUUID } from "class-validator";
import { EntityManager, In } from "typeorm";
import { Category } from "../categories/entities/category.entity";
import {
  categoryFits,
  InvestmentCategoryHolder,
} from "../categories/category-fit";
import { resolveCategoryNamePaths } from "../categories/category-name.util";
import { stripHtml } from "../common/sanitization.util";
import { tr } from "../i18n/translate";
import { InvestmentChargeKind } from "./entities/investment-transaction-charge.entity";
import { ChargeLineInput } from "./investment-charges.util";

/** The longest category reference a tool takes: a name, a `Parent: Child` path or an id. */
export const INVESTMENT_TOOL_CATEGORY_MAX_LENGTH = 255;

/**
 * A charge line as the assistant's and the MCP server's
 * `manage_investment_transactions` take it (`docs/specs/investment-charges.md`
 * section 7.4): its category by name, or by the id of one of the caller's own
 * categories.
 */
export interface ToolChargeLineInput {
  kind: InvestmentChargeKind;
  amount: number;
  category?: string | null;
  memo?: string | null;
}

/** What a tool row states about its charges, before its categories resolve. */
export interface ToolInvestmentChargesInput {
  /** Absent: the row's lines are left to the legacy `commission` (spec 7.2). */
  charges?: readonly ToolChargeLineInput[] | null;
  /** A name or an id; `null` clears it; absent leaves it alone. */
  incomeCategory?: string | null;
}

/** The same, with every category an id of the caller's own. */
export interface ResolvedToolInvestmentCharges {
  charges?: ChargeLineInput[];
  incomeCategoryId?: string | null;
}

type CategoryRow = Pick<
  Category,
  "id" | "name" | "parentId" | "categoryType"
> & {
  /** Read for the name resolver's abbreviation tier; absent means none. */
  readonly abbreviation?: string | null;
};

function stated(ref: string | null | undefined): ref is string {
  return typeof ref === "string" && ref.trim() !== "";
}

/**
 * The id a model's category reference stands for, among the caller's own
 * categories only: an id they own, else a name or a `Parent: Child` path,
 * where the type the holder takes chooses between two categories of one name.
 * An unknown or ambiguous reference is refused, never guessed. The type itself
 * is not checked here: the preview and the commit both refuse a category of
 * the wrong type by id (`fitInvestmentCategories`, INV-CHARGE-004), which is
 * the check that holds.
 */
export function resolveToolCategoryRef(
  categories: readonly CategoryRow[],
  ref: string,
  holder: InvestmentCategoryHolder,
): string {
  const reference = ref.trim();
  if (isUUID(reference)) {
    const own = categories.find((category) => category.id === reference);
    if (own) return own.id;
  }
  const [match] = resolveCategoryNamePaths(categories, [reference], {
    prefer: (category) => categoryFits(category, holder),
  });
  if (match?.id) return match.id;
  if (match?.failure === "ambiguous") {
    const list = match.candidates.join(", ");
    throw new BadRequestException(
      tr(
        "errors.securities.toolCategoryAmbiguous",
        `"${reference}" matches several of your categories: ${list}. Use the full name, as "Parent: Child".`,
        { name: reference, list },
      ),
    );
  }
  throw new NotFoundException(
    tr(
      "errors.securities.toolCategoryUnknown",
      `You have no category named "${reference}". Call list_categories for the names.`,
      { name: reference },
    ),
  );
}

/**
 * Resolve the categories a tool row names to ids of the caller's own
 * categories. The categories are read only when the row names one.
 */
export async function resolveToolInvestmentCharges(
  manager: EntityManager,
  userId: string,
  input: ToolInvestmentChargesInput,
): Promise<ResolvedToolInvestmentCharges> {
  const names =
    stated(input.incomeCategory) ||
    (input.charges ?? []).some((line) => stated(line.category));
  const categories: CategoryRow[] = names
    ? await manager.getRepository(Category).find({
        where: { userId },
        select: ["id", "name", "parentId", "categoryType", "abbreviation"],
      })
    : [];

  const resolved: ResolvedToolInvestmentCharges = {};
  if (input.charges !== undefined && input.charges !== null) {
    resolved.charges = input.charges.map((line) => ({
      kind: line.kind,
      amount: line.amount,
      categoryId: stated(line.category)
        ? resolveToolCategoryRef(categories, line.category, "investmentCharge")
        : null,
      // A model's text, stored and shown again: markup stripped as a
      // description's is, on both surfaces (one of which skips the DTO).
      memo: line.memo ? stripHtml(line.memo) || null : null,
    }));
  }
  if (input.incomeCategory !== undefined) {
    resolved.incomeCategoryId = stated(input.incomeCategory)
      ? resolveToolCategoryRef(
          categories,
          input.incomeCategory,
          "investmentIncome",
        )
      : null;
  }
  return resolved;
}

/**
 * A charge line as a confirmation card shows it: the line the commit will
 * leave on the row, with its category's name.
 */
export interface InvestmentChargePreviewLine {
  kind: InvestmentChargeKind;
  amount: number;
  categoryId: string | null;
  categoryName: string | null;
  memo: string | null;
}

/**
 * The lines and the income category a card shows, named: the caller's own
 * categories only, so an id that is not theirs names nothing.
 */
export async function nameInvestmentChargePreview(
  manager: EntityManager,
  userId: string,
  input: {
    lines: readonly {
      kind: InvestmentChargeKind;
      amount: number;
      categoryId: string | null;
      memo: string | null;
    }[];
    incomeCategoryId: string | null;
  },
): Promise<{
  chargeLines: InvestmentChargePreviewLine[];
  incomeCategoryName: string | null;
}> {
  const ids = [
    ...new Set(
      [
        ...input.lines.map((line) => line.categoryId),
        input.incomeCategoryId,
      ].filter((id): id is string => Boolean(id)),
    ),
  ];
  const named =
    ids.length > 0
      ? await manager.getRepository(Category).find({
          where: { userId, id: In(ids) },
          select: ["id", "name"],
        })
      : [];
  const nameOf = (id: string | null): string | null =>
    id ? (named.find((category) => category.id === id)?.name ?? null) : null;
  return {
    chargeLines: input.lines.map((line) => ({
      kind: line.kind,
      amount: Number(line.amount),
      categoryId: line.categoryId,
      categoryName: nameOf(line.categoryId),
      memo: line.memo,
    })),
    incomeCategoryName: nameOf(input.incomeCategoryId),
  };
}

/** What a preview says about its charges, as the two helpers below read it. */
interface ChargePreviewSource {
  chargeLines: InvestmentChargePreviewLine[];
  incomeCategoryName: string | null;
  grossAmount: number | null;
  statedCharges?: ChargeLineInput[];
  statedIncomeCategoryId?: string | null;
}

/** A charge line as a signed descriptor carries it to the commit. */
export interface InvestmentChargeLineWrite {
  kind: InvestmentChargeKind;
  amount: number;
  categoryId: string | null;
  memo: string | null;
}

/**
 * The charge fields a signed descriptor carries from a preview to the commit:
 * the lines and the income category only when the request stated them, so
 * the commit resolves everything else as the preview did.
 */
export function investmentChargeWriteFields(preview: ChargePreviewSource): {
  charges?: InvestmentChargeLineWrite[];
  incomeCategoryId?: string | null;
} {
  return {
    ...(preview.statedCharges !== undefined
      ? {
          charges: preview.statedCharges.map((line) => ({
            kind: line.kind,
            amount: line.amount,
            categoryId: line.categoryId ?? null,
            memo: line.memo ?? null,
          })),
        }
      : {}),
    ...(preview.statedIncomeCategoryId !== undefined
      ? { incomeCategoryId: preview.statedIncomeCategoryId }
      : {}),
  };
}

/** The charge fields a confirmation card shows (display only). */
export function investmentChargePreviewFields(preview: ChargePreviewSource): {
  chargeLines: InvestmentChargePreviewLine[];
  incomeCategoryName: string | null;
  grossAmount: number | null;
} {
  return {
    chargeLines: preview.chargeLines,
    incomeCategoryName: preview.incomeCategoryName,
    grossAmount: preview.grossAmount,
  };
}

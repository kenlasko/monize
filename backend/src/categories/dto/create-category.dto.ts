import {
  ArrayMaxSize,
  IsArray,
  IsString,
  IsOptional,
  IsBoolean,
  IsIn,
  IsNumber,
  IsUUID,
  Max,
  Min,
  MaxLength,
  Matches,
  ValidateIf,
  ValidateNested,
} from "class-validator";
import { Transform, Type } from "class-transformer";
import { ApiProperty, ApiPropertyOptional } from "@nestjs/swagger";
import { CATEGORY_TYPES, CategoryType } from "../category-type.util";
import {
  BUDGET_MARKS,
  BudgetMark,
  TAX_TREATMENTS,
  TaxTreatment,
} from "../category-tax.types";
import {
  MAX_CATEGORY_TAX_LINES,
  MAX_CATEGORY_TAX_LINE_PAYEES,
  MAX_CATEGORY_TAX_LINE_TAGS,
  TAX_LINE_PAYEE_MODES,
  type TaxLinePayeeMode,
} from "../category-tax-line.types";
import {
  SanitizeHtml,
  sanitizeHtmlString,
} from "../../common/decorators/sanitize-html.decorator";

/** An empty string clears a nullable reference, as `null` does. */
const emptyAsNull = ({ value }: { value: unknown }) =>
  value === "" ? null : value;

/**
 * HTML angle brackets stripped and trimmed; nothing left is `null` (no
 * abbreviation). A non-string is left for the validator to refuse.
 */
const abbreviationValue = ({ value }: { value: unknown }) => {
  if (typeof value !== "string") return value;
  const trimmed = sanitizeHtmlString(value).trim();
  return trimmed === "" ? null : trimmed;
};

/** Trimmed, HTML angle brackets stripped; nothing left is `null` (no copy). */
const taxFormCopyValue = abbreviationValue;

/** One tax form line a category is reported on (issue #3016). */
export class CategoryTaxLineDto {
  @ApiProperty({ description: "One of the user's tax forms", format: "uuid" })
  @IsUUID()
  taxFormId: string;

  @ApiPropertyOptional({
    description: "A line of taxFormId; null or empty for the form alone",
    nullable: true,
    format: "uuid",
  })
  @Transform(emptyAsNull)
  @IsOptional()
  @ValidateIf((_o, v) => v !== null && v !== "")
  @IsUUID()
  taxFormLineId?: string | null;

  @ApiPropertyOptional({
    description:
      'Which copy of the form, such as "2"; trimmed, and empty is no copy',
    nullable: true,
    maxLength: 50,
  })
  @Transform(taxFormCopyValue)
  @IsOptional()
  @IsString()
  @MaxLength(50)
  taxFormCopy?: string | null;

  @ApiPropertyOptional({
    description:
      "Tags the line requires (issue #3021): the category counts on this line only for a transaction or split line carrying any of them. Absent or empty counts every row.",
    type: [String],
    format: "uuid",
    maxItems: MAX_CATEGORY_TAX_LINE_TAGS,
  })
  @IsOptional()
  @IsArray()
  @ArrayMaxSize(MAX_CATEGORY_TAX_LINE_TAGS)
  @IsUUID(undefined, { each: true })
  requiredTagIds?: string[];

  @ApiPropertyOptional({
    description:
      "How the category is treated on this line (issue #3047), from the values the category's type takes (see the category's taxTreatment). Absent keeps the stored line's treatment, or starts a new line with the category's own; null reports the line under the category's own treatment",
    enum: TAX_TREATMENTS,
    nullable: true,
  })
  @IsOptional()
  @IsIn(TAX_TREATMENTS)
  taxTreatment?: TaxTreatment | null;

  @ApiPropertyOptional({
    description:
      "The share claimable on this line, above 0 and up to 100 with at most 2 decimals; only with DEDUCTIBLE or CREDIT. Absent keeps the stored line's",
    nullable: true,
    minimum: 0,
    maximum: 100,
  })
  @IsOptional()
  @IsNumber({ maxDecimalPlaces: 2 })
  @Min(0.01)
  @Max(100)
  taxPercentage?: number | null;

  @ApiPropertyOptional({
    description:
      "Which payees the line counts the category for (issue #3044): every payee (`any`), only those in payeeIds (`only`), or every payee but those (`except`; a transaction with no payee is counted). Absent, with payeeIds absent too, keeps what the stored link has; payeeIds without payeeMode is refused; `only` or `except` with no payee is `any`.",
    enum: TAX_LINE_PAYEE_MODES,
  })
  @IsOptional()
  @IsIn(TAX_LINE_PAYEE_MODES)
  payeeMode?: TaxLinePayeeMode;

  @ApiPropertyOptional({
    description: "The payees payeeMode counts or leaves out.",
    type: [String],
    format: "uuid",
    maxItems: MAX_CATEGORY_TAX_LINE_PAYEES,
  })
  @IsOptional()
  @IsArray()
  @ArrayMaxSize(MAX_CATEGORY_TAX_LINE_PAYEES)
  @IsUUID(undefined, { each: true })
  payeeIds?: string[];
}

export class CreateCategoryDto {
  @ApiProperty({ description: "Category name" })
  @IsString()
  @MaxLength(255)
  @SanitizeHtml()
  name: string;

  @ApiPropertyOptional({ description: "Category description" })
  @IsOptional()
  @IsString()
  @MaxLength(255)
  @SanitizeHtml()
  description?: string;

  @ApiPropertyOptional({
    description:
      "Lucide icon name (https://lucide.dev/icons), e.g. shopping-cart",
  })
  @IsOptional()
  @IsString()
  @MaxLength(50)
  @SanitizeHtml()
  icon?: string;

  @ApiPropertyOptional({ description: "Color in hex format (e.g., #FF5733)" })
  @IsOptional()
  @IsString()
  @Matches(/^#[0-9A-Fa-f]{6}$/, {
    message: "Color must be in hex format (e.g., #FF5733)",
  })
  color?: string;

  @ApiPropertyOptional({
    description:
      "The category type. A subcategory has its parent's type, so a request naming another type for one is refused. A Transfer category goes only on a transfer.",
    enum: CATEGORY_TYPES,
    default: "expense",
  })
  @IsOptional()
  @IsIn(CATEGORY_TYPES)
  type?: CategoryType;

  @ApiPropertyOptional({
    description:
      "Automatic amount sign for this category: true/false is an explicit choice, omitted or null inherits from the nearest ancestor that has one (a root with no value behaves as on)",
    nullable: true,
  })
  @IsOptional()
  @IsBoolean()
  autoSign?: boolean | null;

  @ApiPropertyOptional({
    description: "Parent category ID for creating subcategories",
  })
  @IsOptional()
  @IsUUID()
  parentId?: string;

  @ApiPropertyOptional({
    description:
      "The category's own group (one of the user's category groups); null or empty clears it, and the category then takes its nearest ancestor's",
    nullable: true,
  })
  @Transform(emptyAsNull)
  @IsOptional()
  @ValidateIf((_o, v) => v !== null && v !== "")
  @IsUUID()
  categoryGroupId?: string | null;

  @ApiPropertyOptional({
    description:
      "Mark as, for budgeting and trending: NEED, WANT or SAVING on an expense or transfer category, REGULAR_INCOME or IRREGULAR_INCOME on an income one; null takes the nearest ancestor's",
    enum: BUDGET_MARKS,
    nullable: true,
  })
  @IsOptional()
  @IsIn(BUDGET_MARKS)
  budgetMark?: BudgetMark | null;

  @ApiPropertyOptional({
    description:
      "A short code for the category, unique per user ignoring case; trimmed, and empty clears it",
    nullable: true,
    maxLength: 20,
  })
  @Transform(abbreviationValue)
  @IsOptional()
  @IsString()
  @MaxLength(20)
  abbreviation?: string | null;

  @ApiPropertyOptional({
    description:
      "Include on Tax Reports. Unticking keeps every other tax field",
  })
  @IsOptional()
  @IsBoolean()
  taxInclude?: boolean;

  @ApiPropertyOptional({
    description:
      "Tax treatment of a category on no tax form line, and the starting treatment of a line added without its own (each line carries its own, issue #3047): TAXABLE_INCOME, NON_TAXABLE_INCOME or INFORMATIONAL on an income category; DEDUCTIBLE, CREDIT or INFORMATIONAL on an expense or transfer category, and TAX_PAID on an expense one. Ticking taxInclude without one sets TAXABLE_INCOME (income) or DEDUCTIBLE",
    enum: TAX_TREATMENTS,
    nullable: true,
  })
  @IsOptional()
  @IsIn(TAX_TREATMENTS)
  taxTreatment?: TaxTreatment | null;

  @ApiPropertyOptional({
    description:
      "The share claimable, above 0 and up to 100 with at most 2 decimals; only with DEDUCTIBLE or CREDIT (changing the treatment away clears it)",
    nullable: true,
    minimum: 0,
    maximum: 100,
  })
  @IsOptional()
  @IsNumber({ maxDecimalPlaces: 2 })
  @Min(0.01)
  @Max(100)
  taxPercentage?: number | null;

  @ApiPropertyOptional({
    description:
      "The tax form lines the category is reported on, in order; replaces the stored list, and an empty list clears it. Each names one of the user's tax forms, optionally a line of that form, and optionally a copy; one form, line and copy may appear once",
    type: () => [CategoryTaxLineDto],
    maxItems: MAX_CATEGORY_TAX_LINES,
  })
  @IsOptional()
  @IsArray()
  @ArrayMaxSize(MAX_CATEGORY_TAX_LINES)
  @ValidateNested({ each: true })
  @Type(() => CategoryTaxLineDto)
  taxLines?: CategoryTaxLineDto[];
}

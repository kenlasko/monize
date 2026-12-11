import {
  IsString,
  IsOptional,
  IsBoolean,
  IsIn,
  IsUUID,
  MaxLength,
  Matches,
  ValidateIf,
} from "class-validator";
import { Transform } from "class-transformer";
import { ApiProperty, ApiPropertyOptional } from "@nestjs/swagger";
import { CATEGORY_TYPES, CategoryType } from "../category-type.util";
import { BUDGET_MARKS, BudgetMark } from "../category-tax.types";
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
}

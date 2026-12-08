import {
  IsString,
  IsOptional,
  IsNumber,
  IsInt,
  IsEnum,
  MaxLength,
  Min,
  Max,
} from "class-validator";
import { ApiProperty, ApiPropertyOptional } from "@nestjs/swagger";
import { SanitizeHtml } from "../../common/decorators/sanitize-html.decorator";
import { RolloverType } from "../entities/budget-category.entity";

/**
 * The budget's float line: an amount for the spending no other line counts
 * (`docs/specs/budget-float-line.md`). The other line settings (flex group,
 * bucket) are set afterwards through the line's PATCH route.
 */
export class CreateFloatLineDto {
  @ApiProperty({
    description:
      "Float amount per period (or percentage if the budget is income-linked)",
  })
  @IsNumber()
  @Min(0)
  @Max(999999999999)
  amount: number;

  @ApiPropertyOptional({
    description: "Rollover setting (the float carries its signed balance)",
    enum: RolloverType,
    default: RolloverType.NONE,
  })
  @IsOptional()
  @IsEnum(RolloverType)
  rolloverType?: RolloverType;

  @ApiPropertyOptional({
    description: "Maximum positive rollover (null for unlimited)",
  })
  @IsOptional()
  @IsNumber()
  @Min(0)
  @Max(999999999999)
  rolloverCap?: number;

  @ApiPropertyOptional({
    description: "Warning alert threshold percentage",
    default: 80,
  })
  @IsOptional()
  @IsInt()
  @Min(1)
  @Max(100)
  alertWarnPercent?: number;

  @ApiPropertyOptional({
    description: "Critical alert threshold percentage",
    default: 95,
  })
  @IsOptional()
  @IsInt()
  @Min(1)
  @Max(100)
  alertCriticalPercent?: number;

  @ApiPropertyOptional({ description: "Notes about the float" })
  @IsOptional()
  @IsString()
  @MaxLength(2000)
  @SanitizeHtml()
  notes?: string;
}

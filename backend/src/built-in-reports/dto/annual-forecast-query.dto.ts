import { ApiProperty, ApiPropertyOptional } from "@nestjs/swagger";
import { Transform, Type } from "class-transformer";
import {
  IsBoolean,
  IsInt,
  IsOptional,
  IsUUID,
  Max,
  Min,
} from "class-validator";

/** `GET /built-in-reports/annual-forecast` (docs/specs/rolling-annual-forecast.md). */
export class AnnualForecastQueryDto {
  @ApiProperty({ description: "The budget the remaining months are read from" })
  @IsUUID("4")
  budgetId: string;

  @ApiProperty({ description: "Calendar year (1900-2100)", example: 2027 })
  @Type(() => Number)
  @IsInt()
  @Min(1900)
  @Max(2100)
  year: number;

  @ApiPropertyOptional({
    description:
      "Add the year's realized capital gains and losses under the operating " +
      "result. Defaults to false.",
  })
  @IsOptional()
  @Transform(({ value }) =>
    value === "true" ? true : value === "false" || value === "" ? false : value,
  )
  @IsBoolean()
  includeRealizedGains?: boolean;
}

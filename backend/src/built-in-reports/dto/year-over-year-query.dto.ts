import { ApiPropertyOptional } from "@nestjs/swagger";
import { Transform } from "class-transformer";
import {
  IsBoolean,
  IsInt,
  IsOptional,
  IsString,
  Max,
  MaxLength,
  Min,
  ValidateIf,
} from "class-validator";

/**
 * An empty or null year is no year: `?startYear=` reads as absent rather than
 * as the 0 `Number("")` would make it. Anything else is read as a number, so a
 * repeated key (an array) fails `IsInt` instead of slipping through.
 */
function emptyAsAbsent(value: unknown): unknown {
  if (value === "" || value === null || value === undefined) return undefined;
  return Number(value);
}

/** The calendar years a Year Over Year report can cover. */
export const YEAR_OVER_YEAR_MIN_YEAR = 1900;
export const YEAR_OVER_YEAR_MAX_YEAR = 2100;

/**
 * Which years the Year Over Year report compares. `yearsToCompare` counts back
 * from `endYear` (today's year when absent); `startYear` names the first year
 * outright and wins over the count; `allTime` starts at the first year with
 * transactions. A range the report period selector steps back to sends
 * `endYear`.
 */
export class YearOverYearQueryDto {
  @ApiPropertyOptional({
    description:
      "How many years to compare, ending at endYear (1-10, default 2). Parsed leniently: anything unreadable is 2.",
    example: "2",
  })
  @IsOptional()
  // Lenient as the old raw query parameter was: a repeated key reads its
  // first value, and the resolver clamps the number to 1-10. The length cap
  // only bounds the input; "12345" still reads as 10.
  @Transform(({ value }) => (Array.isArray(value) ? value[0] : value))
  @IsString()
  @MaxLength(32)
  yearsToCompare?: string;

  @ApiPropertyOptional({
    description: "The first year compared; wins over yearsToCompare.",
    minimum: YEAR_OVER_YEAR_MIN_YEAR,
    maximum: YEAR_OVER_YEAR_MAX_YEAR,
  })
  @IsOptional()
  @ValidateIf((_o, v) => v !== null && v !== "")
  @Transform(({ value }) => emptyAsAbsent(value))
  @IsInt()
  @Min(YEAR_OVER_YEAR_MIN_YEAR)
  @Max(YEAR_OVER_YEAR_MAX_YEAR)
  startYear?: number;

  @ApiPropertyOptional({
    description: "The last year compared (default: the current year).",
    minimum: YEAR_OVER_YEAR_MIN_YEAR,
    maximum: YEAR_OVER_YEAR_MAX_YEAR,
  })
  @IsOptional()
  @ValidateIf((_o, v) => v !== null && v !== "")
  @Transform(({ value }) => emptyAsAbsent(value))
  @IsInt()
  @Min(YEAR_OVER_YEAR_MIN_YEAR)
  @Max(YEAR_OVER_YEAR_MAX_YEAR)
  endYear?: number;

  @ApiPropertyOptional({
    description:
      "Start at the first year with transactions; wins over startYear and yearsToCompare.",
  })
  @IsOptional()
  @IsBoolean()
  @Transform(({ value }) => value === "true" || value === true)
  allTime?: boolean;
}

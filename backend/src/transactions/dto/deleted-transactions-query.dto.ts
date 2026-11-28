import { ApiPropertyOptional } from "@nestjs/swagger";
import { Transform } from "class-transformer";
import {
  IsBoolean,
  IsOptional,
  IsString,
  IsUUID,
  MaxLength,
} from "class-validator";
import { PaginationQueryDto } from "../../common/dto/pagination-query.dto";
import { IsCalendarDate } from "../../common/validators/is-calendar-date.validator";

/** Longest search string the deleted-transactions list accepts. */
export const DELETED_TRANSACTIONS_SEARCH_MAX = 100;

/** Query of `GET /transactions/deleted`: pagination plus four optional filters. */
export class DeletedTransactionsQueryDto extends PaginationQueryDto {
  @ApiPropertyOptional({ description: "Only transactions of this account" })
  @IsOptional()
  @Transform(({ value }) => (value === "" ? undefined : value))
  @IsUUID()
  accountId?: string;

  @ApiPropertyOptional({
    description: "Deleted on or after this day (YYYY-MM-DD, the user's zone)",
  })
  @IsOptional()
  @Transform(({ value }) => (value === "" ? undefined : value))
  @IsCalendarDate()
  from?: string;

  @ApiPropertyOptional({
    description: "Deleted on or before this day (YYYY-MM-DD, the user's zone)",
  })
  @IsOptional()
  @Transform(({ value }) => (value === "" ? undefined : value))
  @IsCalendarDate()
  to?: string;

  @ApiPropertyOptional({
    description:
      "Also list the rows a later row replaced in the same operation (a split edit); hidden by default",
  })
  @IsOptional()
  @Transform(({ value }) =>
    value === "true" ? true : value === "false" || value === "" ? false : value,
  )
  @IsBoolean()
  includeSuperseded?: boolean;

  @ApiPropertyOptional({
    description:
      "Case-insensitive text found in the payee, the category or the description",
    maxLength: DELETED_TRANSACTIONS_SEARCH_MAX,
  })
  @IsOptional()
  @IsString()
  @MaxLength(DELETED_TRANSACTIONS_SEARCH_MAX)
  search?: string;
}

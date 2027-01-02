import { ApiProperty, ApiPropertyOptional } from "@nestjs/swagger";
import {
  ArrayMaxSize,
  IsArray,
  IsInt,
  IsString,
  IsUUID,
  Max,
  MaxLength,
  Min,
  ValidateIf,
} from "class-validator";
import { IsCalendarDate } from "../../common/validators/is-calendar-date.validator";
import { IsMoneyAmount } from "../../common/validators/is-money-amount.validator";
import { MAX_SYNC_KEYS } from "./sync-bank-sync-account.dto";

/** Wider than any amount the money columns hold. */
const MAX_AMOUNT = 1e16;

/**
 * `POST /bank-sync/accounts/:id/register-entries`. `date` and `amount` are the
 * bank row's: the list is ordered by how close each transaction is to them.
 * Without `search` it holds the days around `date`; with it, every date.
 * `excludeTransactionIds` are the ones already chosen for another row of the
 * review, left out on the server so that no page comes back short.
 */
export class ListRegisterEntriesDto {
  @ApiProperty({ example: "2026-09-10" })
  @IsCalendarDate()
  date: string;

  @ApiProperty({ example: -42.5 })
  @IsMoneyAmount()
  @Min(-MAX_AMOUNT)
  @Max(MAX_AMOUNT)
  amount: number;

  @ApiPropertyOptional({ maxLength: 200 })
  @ValidateIf((_o, value) => value !== undefined)
  @IsString()
  @MaxLength(200)
  search?: string;

  @ApiPropertyOptional({ description: "The `nextOffset` of the page before." })
  @ValidateIf((_o, value) => value !== undefined)
  @IsInt()
  @Min(0)
  @Max(1_000_000)
  offset?: number;

  @ApiPropertyOptional({ type: [String], maxItems: MAX_SYNC_KEYS })
  @ValidateIf((_o, value) => value !== undefined)
  @IsArray()
  @ArrayMaxSize(MAX_SYNC_KEYS)
  @IsUUID(undefined, { each: true })
  excludeTransactionIds?: string[];
}

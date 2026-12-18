import { ApiProperty, ApiPropertyOptional } from "@nestjs/swagger";
import { Transform } from "class-transformer";
import { IsOptional, Max, Min, ValidateIf } from "class-validator";
import { IsCalendarDate } from "../../common/validators/is-calendar-date.validator";
import { IsMoneyAmount } from "../../common/validators/is-money-amount.validator";

/**
 * The largest magnitude a statement balance may have: the bound an account's
 * opening balance and a transaction amount take.
 */
export const STATEMENT_BALANCE_MAX_MAGNITUDE = 999999999999;

/** A blank balance input (`""`) means no balance, never a number. */
export const emptyBalanceAsNull = ({ value }: { value: unknown }) =>
  value === "" ? null : value;

/** `POST /accounts/:accountId/statements`: get-or-create (design D5). */
export class CreateAccountStatementDto {
  @ApiProperty({
    example: "2026-11-30",
    description: "The statement date (YYYY-MM-DD): the last day it covers",
  })
  @IsCalendarDate()
  statementDate: string;

  @ApiPropertyOptional({
    example: -1234.56,
    nullable: true,
    description:
      "The balance the statement printed, signed like the account balance. Written only when given and different from the stored one; omitted or null keeps the stored balance.",
  })
  @Transform(emptyBalanceAsNull)
  @IsOptional()
  @ValidateIf((_o, v) => v !== null && v !== "")
  @IsMoneyAmount()
  @Min(-STATEMENT_BALANCE_MAX_MAGNITUDE)
  @Max(STATEMENT_BALANCE_MAX_MAGNITUDE)
  statementBalance?: number | null;
}

/** `PATCH /account-statements/:id`. */
export class UpdateAccountStatementDto {
  @ApiPropertyOptional({
    example: "2026-11-30",
    description:
      "A new statement date (YYYY-MM-DD); another statement of the account on that date is a 409",
  })
  @IsOptional()
  @IsCalendarDate()
  statementDate?: string;

  @ApiPropertyOptional({
    example: -1234.56,
    nullable: true,
    description:
      "The statement balance; null clears it, omitted leaves it unchanged",
  })
  @Transform(emptyBalanceAsNull)
  @IsOptional()
  @ValidateIf((_o, v) => v !== null && v !== "")
  @IsMoneyAmount()
  @Min(-STATEMENT_BALANCE_MAX_MAGNITUDE)
  @Max(STATEMENT_BALANCE_MAX_MAGNITUDE)
  statementBalance?: number | null;
}

/** One statement as every statements route answers it. */
export class AccountStatementResponseDto {
  @ApiProperty()
  id: string;

  @ApiProperty()
  accountId: string;

  @ApiProperty({ example: "2026-11-30" })
  statementDate: string;

  @ApiProperty({
    example: "2026-10-31",
    nullable: true,
    type: String,
    description:
      "The account's previous statement date (exclusive start of this period); null for the first statement",
  })
  periodStart: string | null;

  @ApiProperty({ example: -1234.56, nullable: true, type: Number })
  statementBalance: number | null;

  @ApiProperty({ example: "USD", description: "The account's currency" })
  currencyCode: string;

  @ApiProperty({
    description: "Visible files on the statement (a scan pair counts once)",
  })
  attachmentCount: number;

  @ApiProperty()
  createdAt: Date;

  @ApiProperty()
  updatedAt: Date;
}

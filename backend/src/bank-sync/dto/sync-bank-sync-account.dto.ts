import { ApiProperty, ApiPropertyOptional } from "@nestjs/swagger";
import { Type } from "class-transformer";
import {
  ArrayMaxSize,
  IsArray,
  IsIn,
  IsISO8601,
  IsOptional,
  IsString,
  IsUUID,
  Matches,
  MaxLength,
  MinLength,
  ValidateIf,
  ValidateNested,
} from "class-validator";
import { IsCalendarDate } from "../../common/validators/is-calendar-date.validator";
import {
  HAND_PICK_ACTIONS,
  type HandPickAction,
} from "../bank-sync-hand-picks";

/** A SHA-256 hex digest: what `planFingerprint` returns. */
export const PLAN_FINGERPRINT_PATTERN = /^[0-9a-f]{64}$/;

/** The most keys one request names: a bank's whole window, with room to spare. */
export const MAX_SYNC_KEYS = 5000;

/** The width of `bank_sync_imported_transactions.external_key`. */
export const MAX_SYNC_KEY_LENGTH = 255;

/** A bank row matched by hand to a transaction (`handPicks`). */
export class HandPickedPairDto {
  @ApiProperty({ description: "The external key of the bank row." })
  @IsString()
  @MinLength(1)
  @MaxLength(MAX_SYNC_KEY_LENGTH)
  key: string;

  @ApiProperty({
    description: "The bank row's date as the preview showed it.",
    example: "2026-09-10",
  })
  @IsCalendarDate()
  bankDate: string;

  @ApiProperty({ type: String, format: "uuid" })
  @IsUUID()
  transactionId: string;

  @ApiProperty({
    description:
      "The version `POST /bank-sync/accounts/:id/register-entries` gave for the transaction.",
    example: "0f".repeat(32),
  })
  @IsString()
  @Matches(PLAN_FINGERPRINT_PATTERN, {
    message: "version must be a lowercase SHA-256 hex digest",
  })
  version: string;

  @ApiProperty({ enum: HAND_PICK_ACTIONS })
  @IsIn(HAND_PICK_ACTIONS)
  action: HandPickAction;
}

/**
 * `POST /bank-sync/accounts/:id/sync`. The body is optional. `planFingerprint`
 * is the one a preview returned: with it the write refuses (409), before it
 * writes anything, when the plan it is about to write is not the one shown
 * (spec section 7a).
 *
 * `importKeys` and `excludeKeys` are the person's selection from the preview
 * (spec section 7b). Either one given means "only these": the keys in
 * `importKeys` are imported, those in `excludeKeys` are added to the exceptions,
 * and the two must not share a key. A key that is not a new row of the plan the
 * write makes is refused (400). With neither, every new row is imported. An
 * explicit `null` is not "absent": it is refused rather than read as "import
 * everything".
 *
 * `mergeKeys`, `keepKeys` and `replaceKeys` decide about possible duplicates
 * (docs/specs/import-duplicate-review.md section 4): each must name a
 * possible duplicate of the plan, and they need `planFingerprint`, which pins
 * the existing transaction each one pairs with. Without a decision a possible
 * duplicate is held back.
 *
 * `handPicks` are pairs the person chose in the register (section 4a of the same
 * document). Each names its transaction and the version shown, which the write
 * checks itself; they need `planFingerprint` too.
 *
 * `downloadedAt` is the preview's `download.fetchedAt`: the confirmation then
 * reads the stored SimpleFIN download the preview showed, and never an older one.
 */
export class SyncBankSyncAccountDto {
  @ApiPropertyOptional({
    description: "The planFingerprint of the preview the user confirmed.",
    example: "0f".repeat(32),
    nullable: true,
  })
  @IsOptional()
  @ValidateIf((_o, value) => value !== null && value !== "")
  @IsString()
  @Matches(PLAN_FINGERPRINT_PATTERN, {
    message: "planFingerprint must be a lowercase SHA-256 hex digest",
  })
  planFingerprint?: string | null;

  @ApiPropertyOptional({
    description:
      "When the data of the confirmed preview was downloaded: its download.fetchedAt. Used only with planFingerprint.",
    example: "2026-12-18T10:00:00.000Z",
    nullable: true,
  })
  @IsOptional()
  @ValidateIf((_o, value) => value !== null && value !== "")
  @IsString()
  @MaxLength(40)
  @IsISO8601({ strict: true, strictSeparator: true })
  downloadedAt?: string | null;

  @ApiPropertyOptional({
    description:
      "The external keys of the new rows to import. With it (or excludeKeys) only these rows are imported.",
    type: [String],
    maxItems: MAX_SYNC_KEYS,
  })
  @ValidateIf((_o, value) => value !== undefined)
  @IsArray()
  @ArrayMaxSize(MAX_SYNC_KEYS)
  @IsString({ each: true })
  @MinLength(1, { each: true })
  @MaxLength(MAX_SYNC_KEY_LENGTH, { each: true })
  importKeys?: string[];

  @ApiPropertyOptional({
    description:
      "The external keys of the new rows to add to the exceptions: no later sync imports them until they are removed from the exceptions.",
    type: [String],
    maxItems: MAX_SYNC_KEYS,
  })
  @ValidateIf((_o, value) => value !== undefined)
  @IsArray()
  @ArrayMaxSize(MAX_SYNC_KEYS)
  @IsString({ each: true })
  @MinLength(1, { each: true })
  @MaxLength(MAX_SYNC_KEY_LENGTH, { each: true })
  excludeKeys?: string[];

  @ApiPropertyOptional({
    description:
      "The keys of possible duplicates to merge into the existing transaction each pairs with.",
    type: [String],
    maxItems: MAX_SYNC_KEYS,
  })
  @ValidateIf((_o, value) => value !== undefined)
  @IsArray()
  @ArrayMaxSize(MAX_SYNC_KEYS)
  @IsString({ each: true })
  @MinLength(1, { each: true })
  @MaxLength(MAX_SYNC_KEY_LENGTH, { each: true })
  mergeKeys?: string[];

  @ApiPropertyOptional({
    description:
      "The keys of possible duplicates to link to the existing transaction each pairs with, leaving it as it is.",
    type: [String],
    maxItems: MAX_SYNC_KEYS,
  })
  @ValidateIf((_o, value) => value !== undefined)
  @IsArray()
  @ArrayMaxSize(MAX_SYNC_KEYS)
  @IsString({ each: true })
  @MinLength(1, { each: true })
  @MaxLength(MAX_SYNC_KEY_LENGTH, { each: true })
  keepKeys?: string[];

  @ApiPropertyOptional({
    description:
      "The keys of possible duplicates to import after deleting the existing transaction each pairs with.",
    type: [String],
    maxItems: MAX_SYNC_KEYS,
  })
  @ValidateIf((_o, value) => value !== undefined)
  @IsArray()
  @ArrayMaxSize(MAX_SYNC_KEYS)
  @IsString({ each: true })
  @MinLength(1, { each: true })
  @MaxLength(MAX_SYNC_KEY_LENGTH, { each: true })
  replaceKeys?: string[];

  @ApiPropertyOptional({
    description:
      "New rows or possible duplicates matched by hand to a transaction of the account.",
    type: [HandPickedPairDto],
    maxItems: MAX_SYNC_KEYS,
  })
  @ValidateIf((_o, value) => value !== undefined)
  @IsArray()
  @ArrayMaxSize(MAX_SYNC_KEYS)
  @ValidateNested({ each: true })
  @Type(() => HandPickedPairDto)
  handPicks?: HandPickedPairDto[];
}

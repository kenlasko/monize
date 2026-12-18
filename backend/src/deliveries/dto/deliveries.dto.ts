import { ApiProperty, ApiPropertyOptional } from "@nestjs/swagger";
import {
  IsIn,
  IsISO8601,
  IsOptional,
  IsString,
  IsUUID,
  MaxLength,
  ValidateIf,
} from "class-validator";

import { IsNoControlCharacters } from "../../email-receipts/mailbox/no-control-characters.validator";
import { DELIVERY_STATUSES, type DeliveryStatus } from "../delivery-status";
import type { DeliveryListState } from "./delivery-response";

/**
 * The request bodies of the deliveries routes (docs/specs/delivery-tracking.md
 * section 8). The global pipe whitelists and forbids unknown fields. A
 * tracking number is normalized by the service (`normalizeTrackingNumber`),
 * which refuses one that is not 8 to 40 letters and digits; `occurredAt` in
 * the future is refused there too, so the message is translated.
 */

/** The `varchar(60)` of `tracking_number`, before normalization drops spaces and hyphens. */
export const TRACKING_NUMBER_MAX_LENGTH = 60;
/** The `varchar(40)` of `carrier`. */
export const CARRIER_MAX_LENGTH = 40;

export const DELIVERY_LIST_STATES: readonly DeliveryListState[] = [
  "active",
  "past",
  "all",
];

/** A nullable optional field with a format: absent, null and blank are no value. */
const hasValue = (_o: unknown, v: unknown): boolean => v !== null && v !== "";

export class ListDeliveriesQueryDto {
  @ApiPropertyOptional({ enum: DELIVERY_LIST_STATES, default: "active" })
  @IsOptional()
  @IsIn(DELIVERY_LIST_STATES)
  state?: DeliveryListState;
}

export class StartTrackingDto {
  @ApiProperty({ format: "uuid" })
  @IsUUID()
  transactionId: string;

  @ApiProperty({ enum: DELIVERY_STATUSES })
  @IsIn(DELIVERY_STATUSES)
  status: DeliveryStatus;

  @ApiPropertyOptional({
    description: "When the status was reached; now when absent",
    example: "2026-12-15T14:30:00Z",
  })
  @IsOptional()
  @ValidateIf(hasValue)
  @IsISO8601({ strict: true })
  occurredAt?: string | null;

  @ApiPropertyOptional({ maxLength: TRACKING_NUMBER_MAX_LENGTH })
  @IsOptional()
  @IsString()
  @MaxLength(TRACKING_NUMBER_MAX_LENGTH)
  trackingNumber?: string | null;

  @ApiPropertyOptional({ maxLength: CARRIER_MAX_LENGTH, example: "UPS" })
  @IsOptional()
  @ValidateIf(hasValue)
  @IsString()
  @MaxLength(CARRIER_MAX_LENGTH)
  @IsNoControlCharacters()
  carrier?: string | null;
}

export class UpdateDeliveryDto {
  @ApiPropertyOptional({
    maxLength: TRACKING_NUMBER_MAX_LENGTH,
    description: "Null or blank clears it",
  })
  @IsOptional()
  @IsString()
  @MaxLength(TRACKING_NUMBER_MAX_LENGTH)
  trackingNumber?: string | null;

  @ApiPropertyOptional({
    maxLength: CARRIER_MAX_LENGTH,
    description: "Null or blank clears it",
  })
  @IsOptional()
  @ValidateIf(hasValue)
  @IsString()
  @MaxLength(CARRIER_MAX_LENGTH)
  @IsNoControlCharacters()
  carrier?: string | null;
}

export class AddDeliveryEventDto {
  @ApiProperty({ enum: DELIVERY_STATUSES })
  @IsIn(DELIVERY_STATUSES)
  status: DeliveryStatus;

  @ApiPropertyOptional({
    description: "When the status was reached; now when absent",
    example: "2026-12-15T14:30:00Z",
  })
  @IsOptional()
  @ValidateIf(hasValue)
  @IsISO8601({ strict: true })
  occurredAt?: string | null;
}

export class LinkDeliveryEventDto {
  @ApiProperty({ format: "uuid" })
  @IsUUID()
  transactionId: string;
}

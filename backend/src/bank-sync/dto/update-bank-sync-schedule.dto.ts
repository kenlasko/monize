import { ApiProperty } from "@nestjs/swagger";
import { Matches } from "class-validator";
import { DAILY_SYNC_TIME_PATTERN } from "../daily-sync-schedule";

export class UpdateBankSyncScheduleDto {
  @ApiProperty({
    description:
      "The time of day the daily sync runs, in the user's own time zone, as 24-hour HH:MM.",
    example: "20:00",
  })
  @Matches(DAILY_SYNC_TIME_PATTERN, {
    message: "time must be in HH:MM format (24-hour)",
  })
  time: string;
}

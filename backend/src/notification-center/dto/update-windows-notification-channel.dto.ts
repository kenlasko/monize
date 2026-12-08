import { ApiProperty } from "@nestjs/swagger";
import { IsBoolean } from "class-validator";

/** The deployment-wide Windows notifications switch. Administrator-only. */
export class UpdateWindowsNotificationChannelDto {
  @ApiProperty()
  @IsBoolean()
  enabled: boolean;
}

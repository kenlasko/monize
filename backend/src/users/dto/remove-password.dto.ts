import { ApiProperty } from "@nestjs/swagger";
import { IsString, MaxLength } from "class-validator";

/** Body for POST /users/remove-password: proof of the password being removed. */
export class RemovePasswordDto {
  @ApiProperty({ description: "Current password" })
  @IsString()
  @MaxLength(128)
  currentPassword: string;
}

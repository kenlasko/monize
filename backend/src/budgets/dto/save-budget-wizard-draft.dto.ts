import { ApiProperty } from "@nestjs/swagger";
import { IsInt, IsUUID, Max, Min } from "class-validator";
import { IsDraftPayload } from "../validators/is-draft-payload.validator";

const MAX_INTEGER = 2147483647;

export class SaveBudgetWizardDraftDto {
  @ApiProperty({
    description:
      "One open wizard. Its later saves may follow one whose answer it never received",
  })
  @IsUUID()
  sessionId: string;

  @ApiProperty({
    description:
      "The newest revision the client knows is stored; 0 for a draft it has not saved yet",
  })
  @IsInt()
  @Min(0)
  @Max(MAX_INTEGER)
  baseRevision: number;

  @ApiProperty({
    description: "This save's own revision, higher than any the client sent",
  })
  @IsInt()
  @Min(1)
  @Max(MAX_INTEGER)
  revision: number;

  @ApiProperty({ description: "Which shape the payload has" })
  @IsInt()
  @Min(1)
  @Max(1000)
  formatVersion: number;

  @ApiProperty({
    description: "The wizard's own state; the server never reads it",
    type: Object,
  })
  @IsDraftPayload()
  payload: Record<string, unknown>;
}

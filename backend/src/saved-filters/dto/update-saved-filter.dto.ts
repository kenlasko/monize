import { OmitType, PartialType } from "@nestjs/swagger";
import { CreateSavedFilterDto } from "./create-saved-filter.dto";

/** A saved filter stays on its page; the service asks for at least one field. */
export class UpdateSavedFilterDto extends PartialType(
  OmitType(CreateSavedFilterDto, ["surface"] as const),
) {}

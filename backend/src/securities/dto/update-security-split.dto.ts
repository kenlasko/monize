import { PartialType } from "@nestjs/swagger";
import { CreateSecuritySplitDto } from "./create-security-split.dto";

/** Every field optional, validated exactly as on create. */
export class UpdateSecuritySplitDto extends PartialType(
  CreateSecuritySplitDto,
) {}

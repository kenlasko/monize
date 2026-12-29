import { PickType } from "@nestjs/swagger";
import { CreateSavedFilterDto } from "./create-saved-filter.dto";

export class SavedFiltersQueryDto extends PickType(CreateSavedFilterDto, [
  "surface",
] as const) {}

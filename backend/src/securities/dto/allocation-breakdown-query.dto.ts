import { ApiProperty } from "@nestjs/swagger";
import { IsIn, IsOptional, IsString, MaxLength } from "class-validator";
import { ALLOCATION_VIEWS, AllocationView } from "../sector-weighting.service";

export class AllocationBreakdownQueryDto {
  @ApiProperty({ enum: ALLOCATION_VIEWS })
  @IsIn(ALLOCATION_VIEWS)
  by: AllocationView;

  @ApiProperty({
    required: false,
    description: "Comma-separated account IDs to filter by",
  })
  @IsOptional()
  @IsString()
  @MaxLength(20000)
  accountIds?: string;
}

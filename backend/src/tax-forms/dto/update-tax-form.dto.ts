import { PartialType } from "@nestjs/swagger";
import { CreateTaxFormDto } from "./create-tax-form.dto";

export class UpdateTaxFormDto extends PartialType(CreateTaxFormDto) {}

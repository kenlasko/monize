import { PartialType } from "@nestjs/swagger";
import { CreateTaxFormLineDto } from "./create-tax-form-line.dto";

export class UpdateTaxFormLineDto extends PartialType(CreateTaxFormLineDto) {}

import { Module } from "@nestjs/common";
import { TypeOrmModule } from "@nestjs/typeorm";
import { TaxForm } from "./entities/tax-form.entity";
import { TaxFormLine } from "./entities/tax-form-line.entity";
import { TaxFormsService } from "./tax-forms.service";
import { TaxFormLinesService } from "./tax-form-lines.service";
import { TaxFormToolPrepService } from "./tax-form-tool-prep.service";
import { CategoryTaxLineToolPrepService } from "./category-tax-line-tool-prep.service";
import { TaxFormsController } from "./tax-forms.controller";
import { TaxFormLinesController } from "./tax-form-lines.controller";

@Module({
  imports: [TypeOrmModule.forFeature([TaxForm, TaxFormLine])],
  // TaxFormToolPrepService and CategoryTaxLineToolPrepService:
  // manage_tax_forms' and manage_category_tax_lines' shared previews
  // (assistant and MCP).
  providers: [
    TaxFormsService,
    TaxFormLinesService,
    TaxFormToolPrepService,
    CategoryTaxLineToolPrepService,
  ],
  controllers: [TaxFormsController, TaxFormLinesController],
  exports: [
    TaxFormsService,
    TaxFormLinesService,
    TaxFormToolPrepService,
    CategoryTaxLineToolPrepService,
  ],
})
export class TaxFormsModule {}

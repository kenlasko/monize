import { Module } from "@nestjs/common";
import { TypeOrmModule } from "@nestjs/typeorm";
import { TaxForm } from "./entities/tax-form.entity";
import { TaxFormLine } from "./entities/tax-form-line.entity";
import { TaxFormsService } from "./tax-forms.service";
import { TaxFormLinesService } from "./tax-form-lines.service";
import { TaxFormsController } from "./tax-forms.controller";
import { TaxFormLinesController } from "./tax-form-lines.controller";

@Module({
  imports: [TypeOrmModule.forFeature([TaxForm, TaxFormLine])],
  providers: [TaxFormsService, TaxFormLinesService],
  controllers: [TaxFormsController, TaxFormLinesController],
  exports: [TaxFormsService, TaxFormLinesService],
})
export class TaxFormsModule {}

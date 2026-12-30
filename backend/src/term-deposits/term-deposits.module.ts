import { Module } from "@nestjs/common";
import { TypeOrmModule } from "@nestjs/typeorm";
import { TermDeposit } from "./entities/term-deposit.entity";
import { TermDepositsService } from "./term-deposits.service";

/** The contract terms of a GIC or term deposit (docs/specs/term-deposits.md). */
@Module({
  imports: [TypeOrmModule.forFeature([TermDeposit])],
  providers: [TermDepositsService],
  exports: [TermDepositsService],
})
export class TermDepositsModule {}

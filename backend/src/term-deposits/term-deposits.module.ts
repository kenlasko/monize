import { Module, forwardRef } from "@nestjs/common";
import { TypeOrmModule } from "@nestjs/typeorm";
import { DelegationModule } from "../delegation/delegation.module";
import { TermDepositRegisterController } from "./term-deposit-register.controller";
import { TermDepositRegisterService } from "./term-deposit-register.service";
import { TermDeposit } from "./entities/term-deposit.entity";
import { TermDepositsService } from "./term-deposits.service";

/** The contract terms of a GIC or term deposit (docs/specs/term-deposits.md). */
@Module({
  imports: [
    TypeOrmModule.forFeature([TermDeposit]),
    forwardRef(() => DelegationModule),
  ],
  controllers: [TermDepositRegisterController],
  providers: [TermDepositsService, TermDepositRegisterService],
  exports: [TermDepositsService],
})
export class TermDepositsModule {}

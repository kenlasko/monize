import { Module } from "@nestjs/common";
import { TypeOrmModule } from "@nestjs/typeorm";
import { SuperannuationFund } from "./entities/superannuation-fund.entity";
import { SuperannuationSettings } from "./entities/superannuation-settings.entity";
import { SuperannuationController } from "./superannuation.controller";
import { SuperannuationService } from "./superannuation.service";

/**
 * Australian superannuation (docs/specs/superannuation.md): which investment
 * accounts are super funds, the owner's caps and role categories, and a
 * year's contribution summary. It reads the ledger and writes only its own
 * two tables, so it has no feature imports and nothing reaches back here.
 */
@Module({
  imports: [
    TypeOrmModule.forFeature([SuperannuationFund, SuperannuationSettings]),
  ],
  providers: [SuperannuationService],
  controllers: [SuperannuationController],
})
export class SuperannuationModule {}

import { Module } from "@nestjs/common";
import { TypeOrmModule } from "@nestjs/typeorm";

import { DeliveriesController } from "./deliveries.controller";
import { DeliveriesService } from "./deliveries.service";
import { DeliveryRematchScheduler } from "./delivery-rematch-scheduler";
import { Delivery } from "./entities/delivery.entity";
import { DeliveryEvent } from "./entities/delivery-event.entity";

/**
 * Delivery tracking (docs/specs/delivery-tracking.md): the deliveries and
 * events beside a transaction, the reads and a person's corrections.
 * `DeliveriesService` is exported for the mailbox poll's delivery pass and
 * `DeliveryRematchScheduler` for the rematch after a transaction write. The
 * module writes no ledger row and no transaction column (INV-DELIVERY-003,
 * `deliveries.guard.spec.ts`) and imports no feature module.
 */
@Module({
  imports: [TypeOrmModule.forFeature([Delivery, DeliveryEvent])],
  providers: [DeliveriesService, DeliveryRematchScheduler],
  controllers: [DeliveriesController],
  exports: [DeliveriesService, DeliveryRematchScheduler],
})
export class DeliveriesModule {}

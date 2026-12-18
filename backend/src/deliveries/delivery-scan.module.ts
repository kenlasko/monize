import { Module } from "@nestjs/common";

import { AiModule } from "../ai/ai.module";
import { DeliveriesModule } from "./deliveries.module";
import { DeliveryScanService } from "./delivery-scan.service";
import { DeliveryStatusAiService } from "./delivery-status-ai.service";

/**
 * The delivery pass the mailbox poll runs (docs/specs/delivery-tracking.md
 * sections 4 and 5), apart from `DeliveriesModule` so that module stays free
 * of feature imports: `TransactionsModule` imports it for the rematch after a
 * write, and `AiModule` reaches `TransactionsModule`, so `AiService` here
 * would close a cycle there. The edges run one way: `EmailReceiptsModule`
 * imports this module, which imports `DeliveriesModule` and `AiModule`;
 * neither reaches back (`module-graph.spec.ts`).
 */
@Module({
  imports: [DeliveriesModule, AiModule],
  providers: [DeliveryScanService, DeliveryStatusAiService],
  exports: [DeliveryScanService],
})
export class DeliveryScanModule {}

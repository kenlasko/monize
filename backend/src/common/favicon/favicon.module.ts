import { Module } from "@nestjs/common";
import { FaviconService } from "./favicon.service";
import { ExternalLookupsModule } from "../../external-lookups/external-lookups.module";

/**
 * Provides the shared favicon fetcher to every module that caches a brand
 * icon (institutions, payees). It holds no repository and no configuration,
 * so importing it costs nothing beyond the provider.
 */
@Module({
  // For ExternalLookupPolicy: no favicon is fetched while lookups are off.
  imports: [ExternalLookupsModule],
  providers: [FaviconService],
  exports: [FaviconService],
})
export class FaviconModule {}

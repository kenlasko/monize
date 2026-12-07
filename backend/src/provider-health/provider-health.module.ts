import { Module } from "@nestjs/common";
import { ExternalLookupsModule } from "../external-lookups/external-lookups.module";
import { ProviderHealthService } from "./provider-health.service";

/**
 * Availability tracking for the outbound market-data providers.
 *
 * Deliberately a leaf: it depends on nothing but `DataSource`, so
 * `SecuritiesModule` can import it for the quote clients with no cycle. The
 * alert cron lives in `NotificationsModule`, which owns every email in this
 * codebase; it reads `provider_health` directly and needs only the plain
 * `providerLabel` helper, so it imports nothing from this module.
 *
 * The breaker's gate is where the internet lookup opt-in
 * (`ExternalLookupPolicy`) is enforced: every value provider already asks
 * `assertAvailable` first.
 */
@Module({
  imports: [ExternalLookupsModule],
  providers: [ProviderHealthService],
  // Re-exported so a module holding a value provider reaches the policy too.
  exports: [ProviderHealthService, ExternalLookupsModule],
})
export class ProviderHealthModule {}

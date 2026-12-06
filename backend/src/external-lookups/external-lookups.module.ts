import { Module } from "@nestjs/common";
import { ExternalLookupPolicy } from "./external-lookup-policy";

/**
 * The internet lookup opt-in (`user_preferences.allow_external_lookups`).
 *
 * A leaf that depends on nothing but `DataSource`, so the breaker
 * (`ProviderHealthModule`), the favicon fetcher and the securities clients can
 * all import it without a cycle. One instance per process: its opt-in set is
 * the one every gate reads.
 */
@Module({
  providers: [ExternalLookupPolicy],
  exports: [ExternalLookupPolicy],
})
export class ExternalLookupsModule {}

import { ConfigService } from "@nestjs/config";

/** Longest provider name shown on the SSO button; longer values are cut. */
export const OIDC_PROVIDER_NAME_MAX = 40;

/**
 * OIDC_PROVIDER_NAME names the identity provider on the SSO buttons ("Sign in
 * with Pocket-ID"). Standard OIDC discovery publishes no product name, so it
 * is configured rather than detected. Unset or blank returns null and the
 * buttons keep the generic "SSO" wording. Whitespace runs collapse to one
 * space and the name is cut to OIDC_PROVIDER_NAME_MAX characters.
 */
export function oidcProviderName(config: ConfigService): string | null {
  const raw = config.get<string>("OIDC_PROVIDER_NAME") ?? "";
  const name = Array.from(raw.replace(/\s+/g, " ").trim())
    .slice(0, OIDC_PROVIDER_NAME_MAX)
    .join("")
    .trim();
  return name || null;
}

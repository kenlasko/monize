import { ConfigService } from "@nestjs/config";
import { OIDC_PROVIDER_NAME_MAX, oidcProviderName } from "./oidc-provider-name";

const config = (value: string | undefined) =>
  ({
    get: (key: string) => (key === "OIDC_PROVIDER_NAME" ? value : undefined),
  }) as unknown as ConfigService;

describe("oidcProviderName", () => {
  it("returns null when unset or blank", () => {
    expect(oidcProviderName(config(undefined))).toBeNull();
    expect(oidcProviderName(config(""))).toBeNull();
    expect(oidcProviderName(config("   \t "))).toBeNull();
  });

  it("returns the trimmed name", () => {
    expect(oidcProviderName(config("  Pocket-ID "))).toBe("Pocket-ID");
  });

  it("collapses whitespace runs to one space", () => {
    expect(oidcProviderName(config("Microsoft \n  Entra"))).toBe(
      "Microsoft Entra",
    );
  });

  it("cuts long names without splitting a character", () => {
    const long = "😀".repeat(OIDC_PROVIDER_NAME_MAX + 5);
    const name = oidcProviderName(config(long))!;
    expect(Array.from(name)).toHaveLength(OIDC_PROVIDER_NAME_MAX);
    expect(name).toBe("😀".repeat(OIDC_PROVIDER_NAME_MAX));
  });
});

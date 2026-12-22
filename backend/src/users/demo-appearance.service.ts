import { Injectable } from "@nestjs/common";
import { ConfigService } from "@nestjs/config";
import { plainToInstance } from "class-transformer";
import { validateSync } from "class-validator";
import type { Response } from "express";

import { DemoModeService } from "../common/demo-mode.service";
import { UserPreference } from "./entities/user-preference.entity";
import { UpdatePreferencesDto } from "./dto/update-preferences.dto";

/**
 * The preferences a demo visitor keeps in their own browser. Every visitor
 * signs in to the same account, so one of these stored on its row would
 * restyle or translate the app for everybody else.
 */
export const DEMO_BROWSER_PREFERENCES = [
  "theme",
  "colorTheme",
  "uiStyle",
  "language",
] as const;

type DemoBrowserPreference = (typeof DEMO_BROWSER_PREFERENCES)[number];
type DemoAppearance = Partial<Record<DemoBrowserPreference, string>>;

const COOKIE_MAX_AGE_MS = 365 * 24 * 60 * 60 * 1000;

/**
 * One cookie per preference, so two changes saved at once each write their own
 * and neither can put back the other's previous value.
 */
export function demoAppearanceCookieName(key: DemoBrowserPreference): string {
  return `demo_pref_${key}`;
}

/** The request minus the preferences that stay in the visitor's browser. */
export function withoutDemoAppearance(
  dto: UpdatePreferencesDto,
): UpdatePreferencesDto {
  const kept = { ...dto };
  for (const key of DEMO_BROWSER_PREFERENCES) delete kept[key];
  return kept;
}

/**
 * The values a request's cookies hold. A cookie is client input and outlives a
 * release, so each is held to the rule the DTO puts on the same field, and one
 * that fails it (a palette since removed) is ignored.
 */
function readAppearance(
  cookies: Record<string, unknown> | undefined,
): DemoAppearance {
  const appearance: DemoAppearance = {};
  for (const key of DEMO_BROWSER_PREFERENCES) {
    const value = cookies?.[demoAppearanceCookieName(key)];
    if (typeof value !== "string") continue;
    const candidate = plainToInstance(UpdatePreferencesDto, { [key]: value });
    if (validateSync(candidate).length === 0) appearance[key] = value;
  }
  return appearance;
}

/**
 * Per-browser appearance on a demo deployment: `remember` writes a visitor's
 * choice to their cookies, `apply` lays those cookies over the shared account's
 * preferences. Both do nothing outside demo mode.
 */
@Injectable()
export class DemoAppearanceService {
  private readonly useSecureCookies: boolean;

  constructor(
    private readonly demoModeService: DemoModeService,
    configService: ConfigService,
  ) {
    const disableHttpsHeaders =
      configService
        .get<string>("DISABLE_HTTPS_HEADERS", "false")
        .toLowerCase() === "true";
    this.useSecureCookies =
      configService.get<string>("NODE_ENV") === "production" &&
      !disableHttpsHeaders;
  }

  /** The preferences as this browser should read them. */
  apply(
    preferences: UserPreference,
    cookies: Record<string, unknown> | undefined,
  ): UserPreference {
    if (!this.demoModeService.isDemo) return preferences;
    // Still a `UserPreference`, so the serializer honours its excluded columns.
    return Object.assign(
      new UserPreference(),
      preferences,
      readAppearance(cookies),
    );
  }

  /**
   * Store the appearance fields of `dto` in the browser. Returns the cookies as
   * they now stand, for `apply` to answer the same request with.
   */
  remember(
    dto: UpdatePreferencesDto,
    cookies: Record<string, unknown> | undefined,
    res: Response,
  ): Record<string, unknown> {
    const current: Record<string, unknown> = { ...cookies };
    if (!this.demoModeService.isDemo) return current;
    for (const key of DEMO_BROWSER_PREFERENCES) {
      const value = dto[key];
      if (typeof value !== "string") continue;
      const name = demoAppearanceCookieName(key);
      res.cookie(name, value, {
        httpOnly: true,
        secure: this.useSecureCookies,
        sameSite: "lax",
        maxAge: COOKIE_MAX_AGE_MS,
        path: "/",
      });
      current[name] = value;
    }
    return current;
  }
}

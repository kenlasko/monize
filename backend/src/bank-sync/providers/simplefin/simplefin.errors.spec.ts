import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import type { I18nService } from "nestjs-i18n";
import { requestContextStorage } from "../../../common/request-context";
import { withTranslationLocale } from "../../../i18n/translate";
import { MAX_BANK_SYNC_PROVIDER_MESSAGE_LENGTH } from "../bank-sync-provider.errors";
import {
  simplefinBudgetRefusal,
  simplefinRequestFailure,
  simplefinRetryTime,
} from "./simplefin.errors";
import { SimplefinTransportError } from "./simplefin.transport";

const keep = (value: string | null) => value;

const LOCALES_DIR = join(__dirname, "../../../i18n/locales");
/** Every locale whose catalogue words the SimpleFIN failures. */
const LOCALES = readdirSync(LOCALES_DIR).filter(
  (lang) =>
    (
      JSON.parse(
        readFileSync(join(LOCALES_DIR, lang, "errors.json"), "utf8"),
      ) as { bankSync?: Record<string, string> }
    ).bankSync?.simplefinNextRequestAt !== undefined,
);
/** Translates from the shipped catalogues, as nestjs-i18n does. */
const catalogue = {
  translate: (
    key: string,
    options: { lang: string; args?: Record<string, unknown> },
  ) => {
    const [file, ...path] = key.split(".");
    let value: unknown = JSON.parse(
      readFileSync(join(LOCALES_DIR, options.lang, `${file}.json`), "utf8"),
    );
    for (const part of path)
      value = (value as Record<string, unknown> | undefined)?.[part];
    return typeof value === "string"
      ? value.replace(/\{\{\s*(\w+)\s*\}\}/g, (_, name: string) =>
          String(options.args?.[name] ?? ""),
        )
      : key;
  },
} as unknown as I18nService;
const RETRY_AT = "2026-12-18T23:59:00.000Z";

describe("SimpleFIN failure wording", () => {
  it("states the next request in the request's own time zone", () => {
    const text = requestContextStorage.run(
      { timezone: "America/Toronto" },
      () => simplefinRetryTime("2026-12-18T16:30:00.000Z"),
    );
    expect(text).toContain("11:30");
    expect(text).not.toContain("UTC");
  });

  it("names UTC when no request time zone is known, and keeps ISO for a zone Intl refuses", () => {
    expect(simplefinRetryTime("2026-12-18T16:30:00.000Z")).toMatch(/4:30.*UTC/);
    expect(
      requestContextStorage.run({ timezone: "Not/AZone" }, () =>
        simplefinRetryTime("2026-12-18T16:30:00.000Z"),
      ),
    ).toBe("2026-12-18T16:30:00.000Z");
  });

  it("falls back to the oldest reservation's expiry, and says nothing of a time it does not know", () => {
    expect(
      simplefinBudgetRefusal(
        { allowed: false, remaining: 0, nextEligibleAt: null },
        1,
      ),
    ).toMatchObject({ retryAt: null, kind: "rate_limited" });
    expect(
      simplefinBudgetRefusal(
        { allowed: false, remaining: 0, nextEligibleAt: null },
        1,
      ).message,
    ).not.toContain("next request");
    expect(
      simplefinBudgetRefusal(
        {
          allowed: false,
          remaining: 0,
          nextEligibleAt: "2026-12-18T16:30:00.000Z",
        },
        1,
      ).retryAt,
    ).toBe("2026-12-18T16:30:00.000Z");
  });

  it("bounds a long quote from SimpleFIN", () => {
    const error = simplefinRequestFailure(
      new SimplefinTransportError("http", 500, {
        detail: "x".repeat(300),
        retryAt: null,
      }),
      keep,
    );
    expect(error.message).toContain(`"${"x".repeat(159)}…"`);
    expect(error.shownToUser).toBe(true);
  });

  it.each([
    [401, "bad_request", /cannot be read/],
    [402, "bad_request", /subscription/],
    [404, "invalid_response", /complete account data/],
    [503, "unavailable", /complete account data/],
  ])(
    "keeps HTTP %i's own advice beside SimpleFIN's words",
    (status, kind, advice) => {
      const error = simplefinRequestFailure(
        new SimplefinTransportError("http", status, {
          detail: "Said this.",
          retryAt: null,
        }),
        keep,
      );
      expect(error).toMatchObject({ kind, status, shownToUser: true });
      expect(error.message).toMatch(advice);
      expect(error.message).toContain('SimpleFIN said: "Said this."');
    },
  );

  it.each(LOCALES)(
    "keeps the next request time of a budget refusal whole in %s",
    (lang) => {
      withTranslationLocale(catalogue, lang, () => {
        const { message } = simplefinBudgetRefusal(
          {
            allowed: false,
            remaining: 23,
            nextEligibleAt: null,
            availableAt: RETRY_AT,
          },
          24,
        );
        expect(message.length).toBeLessThanOrEqual(
          MAX_BANK_SYNC_PROVIDER_MESSAGE_LENGTH,
        );
        expect(message).toContain(
          catalogue.translate("errors.bankSync.simplefinNextRequestAt", {
            lang,
            args: { time: simplefinRetryTime(RETRY_AT) },
          }) as string,
        );
      });
    },
  );

  it.each(LOCALES)(
    "keeps the next request time of SimpleFIN's 429 whole beside a long quote in %s",
    (lang) => {
      withTranslationLocale(catalogue, lang, () => {
        const { message } = simplefinRequestFailure(
          new SimplefinTransportError("http", 429, {
            detail: "y".repeat(300),
            retryAt: RETRY_AT,
          }),
          keep,
        );
        expect(message.length).toBeLessThanOrEqual(
          MAX_BANK_SYNC_PROVIDER_MESSAGE_LENGTH,
        );
        expect(message).toContain(
          catalogue.translate("errors.bankSync.simplefinNextRequestAt", {
            lang,
            args: { time: simplefinRetryTime(RETRY_AT) },
          }) as string,
        );
        // The quote is shortened to the room left, never cut mid-sentence.
        expect(message).toMatch(/y…/);
      });
    },
  );

  it("keeps the explanation of the daily limit when it fits", () => {
    expect(
      simplefinBudgetRefusal(
        {
          allowed: false,
          remaining: 0,
          nextEligibleAt: null,
          availableAt: RETRY_AT,
        },
        1,
      ).message,
    ).toContain("SimpleFIN disables access for apps that ask more often.");
  });

  it("leaves the quote out when too little room is left for it", () => {
    const wordy = {
      translate: (key: string, options: { lang: string }) =>
        key === "errors.bankSync.simplefinThrottled"
          ? "v".repeat(265)
          : catalogue.translate(key, options),
    } as unknown as I18nService;
    const { message } = withTranslationLocale(wordy, "en", () =>
      simplefinRequestFailure(
        new SimplefinTransportError("http", 429, {
          detail: "w".repeat(300),
          retryAt: null,
        }),
        keep,
      ),
    );
    expect(message).toBe("v".repeat(265));
  });

  it("ends a shortened quote inside the carried length", () => {
    const error = simplefinRequestFailure(
      new SimplefinTransportError("http", 500, {
        detail: "z".repeat(300),
        retryAt: null,
      }),
      keep,
    );
    expect(error.message.length).toBeLessThanOrEqual(
      MAX_BANK_SYNC_PROVIDER_MESSAGE_LENGTH,
    );
    expect(error.message).toMatch(/z…"$/);
  });

  it("treats a transport failure as unavailable", () => {
    expect(
      simplefinRequestFailure(new SimplefinTransportError("transport"), keep),
    ).toMatchObject({ kind: "unavailable", status: null, shownToUser: false });
    expect(simplefinRequestFailure(new Error("boom"), keep)).toMatchObject({
      kind: "unavailable",
    });
  });
});

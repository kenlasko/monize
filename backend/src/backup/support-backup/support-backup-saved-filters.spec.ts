import { deepRemapIds } from "../backup-id-remap.util";
import { applyJsonbHandler } from "./support-backup-jsonb";
import {
  scrubSavedFilterIds,
  scrubWidgetFilterIds,
} from "./support-backup-saved-filters";

const PAYEE = "11111111-1111-4111-8111-111111111111";
const ACCOUNT = "22222222-2222-4222-8222-222222222222";
const GONE = "33333333-3333-4333-8333-333333333333";

describe("savedFilterParams", () => {
  const handle = (value: unknown) =>
    applyJsonbHandler("savedFilterParams", value, 2);

  it("keeps ids and structure and drops what the person typed", () => {
    expect(
      handle({
        payeeIds: `${PAYEE},${GONE}`,
        accountIds: [ACCOUNT],
        timePeriod: "last_month",
        statuses: "CLEARED",
        search: "divorce lawyer",
        tagKey: "trip",
        tagKeyValue: "Paris",
        amountFrom: "1234.56",
        originalCurrencyCodes: "XMINE",
        somethingNew: "unreviewed",
      }),
    ).toEqual({
      payeeIds: [PAYEE, GONE],
      accountIds: [ACCOUNT],
      timePeriod: "last_month",
      statuses: "CLEARED",
    });
  });

  it("keeps the fixed words of the other pages", () => {
    const filters = { type: "bills", action: "SELL", needsChargeReview: "yes" };
    expect(handle({ ...filters, search: "rent" })).toEqual(filters);
  });

  it("answers an empty set of parameters, never null: the column is NOT NULL", () => {
    expect(handle({ search: "x" })).toEqual({});
    expect(handle("not an object")).toEqual({});
  });
});

describe("scrubSavedFilterIds", () => {
  const row = (filters: unknown) => ({ id: "f", surface: "bills", filters });

  it("keeps only the ids the file holds, and the category stand-ins", () => {
    const tables = {
      payees: [{ id: PAYEE }],
      accounts: [{ id: ACCOUNT }],
      saved_filters: [
        row({
          payeeIds: `${PAYEE},${GONE}`,
          accountIds: [ACCOUNT, GONE],
          categoryIds: ["uncategorized", GONE],
          tagId: GONE,
          accountId: ACCOUNT.toUpperCase(),
          timePeriod: "ALL",
        }),
        row(null),
      ],
    };
    expect(scrubSavedFilterIds(tables).saved_filters).toEqual([
      row({
        payeeIds: [PAYEE],
        accountIds: [ACCOUNT],
        categoryIds: ["uncategorized"],
        tagId: [],
        accountId: ACCOUNT,
        timePeriod: "ALL",
      }),
      row(null),
    ]);
  });

  it("leaves no id the remap would pass over, however it was spelled", () => {
    const spelled = "ABCDEF01-2345-4678-9ABC-DEF012345678";
    const known = spelled.toLowerCase();
    const bare = known.replace(/-/g, "");
    const scrubbed = scrubSavedFilterIds({
      payees: [{ id: known }],
      saved_filters: [
        row({ payeeIds: [spelled, bare, `{${known}}`] }),
        row({ payeeIds: `${spelled},${bare}` }),
        row({ payeeId: spelled }),
      ],
    });
    const written = JSON.stringify(
      deepRemapIds(scrubbed.saved_filters, new Map([[known, PAYEE]])),
    );
    expect(written).toContain(PAYEE);
    expect(written.toLowerCase().replace(/-/g, "")).not.toContain(bare);
  });

  it("leaves a file without saved filters as it is", () => {
    const tables = { payees: [{ id: PAYEE }] };
    expect(scrubSavedFilterIds(tables)).toBe(tables);
  });
});

describe("scrubWidgetFilterIds", () => {
  const FILTER = "11111111-2222-4333-8444-555555555555";
  const INSTITUTION = "22222222-3333-4444-8555-666666666666";
  const prefs = (dashboard_widget_config: unknown) => ({
    user_id: "u",
    dashboard_widget_config,
  });
  const scrubbed = (config: unknown) =>
    scrubWidgetFilterIds({
      saved_filters: [{ id: FILTER }],
      institutions: [{ id: INSTITUTION }],
      user_preferences: [prefs(config)],
    }).user_preferences[0].dashboard_widget_config;

  it("keeps the filter and the institutions that are in the file", () => {
    const config = {
      "cash-flow-sankey": {
        range: "1m",
        accountIds: [ACCOUNT],
        accountFilterId: FILTER,
        accountInstitutionIds: [INSTITUTION],
      },
    };
    expect(scrubbed(config)).toEqual(config);
  });

  it("drops the id of a deleted filter and of a deleted institution", () => {
    expect(
      scrubbed({
        a: { range: "1m", accountFilterId: GONE },
        "dashboard-hero": {
          portfolioAccountIds: [ACCOUNT],
          accountInstitutionIds: [GONE, INSTITUTION],
        },
        b: { accountInstitutionIds: GONE },
        c: null,
      }),
    ).toEqual({
      a: { range: "1m" },
      "dashboard-hero": {
        portfolioAccountIds: [ACCOUNT],
        accountInstitutionIds: [INSTITUTION],
      },
      b: {},
      c: null,
    });
  });

  it("leaves a file without widget settings as it is", () => {
    const tables = { payees: [{ id: PAYEE }] };
    expect(scrubWidgetFilterIds(tables)).toBe(tables);
    expect(scrubbed(null)).toBeNull();
  });
});

import { readFileSync } from "fs";
import { join } from "path";
import {
  MONEY_NO_GROUP_IDS,
  isMoneyNoGroup,
  moneyCategoryGroup,
  moneyCategoryGroupName,
  moneyCategoryGroupNameKey,
  moneyCategoryGroups,
} from "./money-category-groups";

const EN_CATEGORIES = JSON.parse(
  readFileSync(
    join(__dirname, "../../../i18n/locales/en/categories.json"),
    "utf8",
  ),
) as { moneyGroups: Record<string, string> };

describe("Money category groups", () => {
  it("names the groups measured against real categories", () => {
    // Healthcare, Automobile, Wages & Salary and Bonus in money2008.mny and
    // Ken's file (plan section 10.1).
    expect(moneyCategoryGroup(0)?.name).toBe("Medical/Dental Expenses");
    expect(moneyCategoryGroup(26)?.name).toBe("Automobile Expenses");
    expect(moneyCategoryGroup(32768)?.name).toBe("Salary Income");
    expect(moneyCategoryGroup(32781)?.name).toBe("Periodic Income");
  });

  it("skips one obres.dll record between 32770 and 32772", () => {
    expect(moneyCategoryGroup(32770)?.name).toBe("Short-Term Cap Gains");
    // The assumption of plan section 13 Q6.
    expect(moneyCategoryGroup(32771)?.name).toBe("Long-Term Cap Gains");
    expect(moneyCategoryGroup(32772)?.name).toBe("State/Local Tax Refund");
    expect(moneyCategoryGroup(32782)?.name).toBe("Tax-Exempt Income");
    expect(moneyCategoryGroup(32783)).toBeUndefined();
  });

  it("has no group at the unused expense ids", () => {
    for (const id of [5, 16, 23, 38]) {
      expect(moneyCategoryGroup(id)).toBeUndefined();
    }
    expect(moneyCategoryGroups()).toHaveLength(35 + 15);
  });

  it("carries Money's default Mark as", () => {
    expect(moneyCategoryGroup(0)?.defaultMark).toBe(0);
    expect(moneyCategoryGroup(30)?.defaultMark).toBe(1);
    expect(moneyCategoryGroup(32768)?.defaultMark).toBe(2);
    expect(moneyCategoryGroup(32769)?.defaultMark).toBe(3);
  });

  it("reads -1 and -2 as no group, and nothing else", () => {
    expect(MONEY_NO_GROUP_IDS).toEqual([-1, -2]);
    expect(isMoneyNoGroup(-2)).toBe(true);
    expect(isMoneyNoGroup(0)).toBe(false);
    expect(moneyCategoryGroupName(-1)).toBeNull();
  });

  it("keeps the English catalogue in step with the table", () => {
    const fromTable = Object.fromEntries(
      moneyCategoryGroups().map((group) => [
        moneyCategoryGroupNameKey(group.id).replace(
          "categories.moneyGroups.",
          "",
        ),
        group.name,
      ]),
    );
    expect(EN_CATEGORIES.moneyGroups).toEqual(fromTable);
  });

  it("names a group in the importing user's language", () => {
    const translate = jest.fn((key: string, fallback: string) =>
      key === "categories.moneyGroups.g26" ? "Fahrzeugkosten" : fallback,
    );

    expect(moneyCategoryGroupName(26, translate)).toBe("Fahrzeugkosten");
    expect(translate).toHaveBeenCalledWith(
      "categories.moneyGroups.g26",
      "Automobile Expenses",
    );
    expect(moneyCategoryGroupName(0)).toBe("Medical/Dental Expenses");
  });
});

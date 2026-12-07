import { internetAccessEnabledSql } from "./internet-access.sql";

describe("internetAccessEnabledSql", () => {
  it("asks for the user's master internet switch to be on", () => {
    const sql = internetAccessEnabledSql("c.user_id");
    expect(sql).toContain("FROM user_preferences internet_pref");
    expect(sql).toContain("internet_pref.user_id = c.user_id");
    expect(sql).toContain("internet_pref.internet_access_enabled = true");
  });

  it("takes a column reference only, never arbitrary text", () => {
    expect(() => internetAccessEnabledSql("u.id; DROP TABLE users")).toThrow();
    expect(() => internetAccessEnabledSql("$1")).toThrow();
  });
});

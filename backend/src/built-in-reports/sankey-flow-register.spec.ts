import { INFLOW_ID, type SankeyFlowClass } from "./cash-flow-sankey-assembly";
import {
  SANKEY_FLOW_NODE_PATTERN,
  sankeyFlowPostingSql,
} from "./sankey-flow-register";

/**
 * Which rows the predicate admits is proved on PostgreSQL
 * (`test/integration/cash-flow-sankey-register.integration.spec.ts`); this
 * spec holds what a wrong binding or a missing exclusion would break.
 */
describe("the register's Sankey transfer predicate", () => {
  const ACCOUNT = "11111111-2222-4333-8444-555555555555";
  const SCOPE = ["66666666-7777-4888-8999-aaaaaaaaaaaa"];
  const build = (node: string, prefix = "reg") =>
    sankeyFlowPostingSql(
      "transaction",
      "splits",
      "user-1",
      { node, scopeAccountIds: SCOPE },
      prefix,
    );

  it("names every class both ways, and an account", () => {
    for (const flowClass of Object.keys(INFLOW_ID) as SankeyFlowClass[]) {
      expect(`class:${flowClass}`).toMatch(SANKEY_FLOW_NODE_PATTERN);
      expect(INFLOW_ID[flowClass]).toMatch(SANKEY_FLOW_NODE_PATTERN);
    }
    expect(`account:${ACCOUNT}`).toMatch(SANKEY_FLOW_NODE_PATTERN);
    expect("account:unlinked").toMatch(SANKEY_FLOW_NODE_PATTERN);
    for (const other of [
      "hub",
      "expense:unlinked",
      "class:savings ",
      `account:${ACCOUNT},x`,
      "xclass:savings",
    ]) {
      expect(other).not.toMatch(SANKEY_FLOW_NODE_PATTERN);
    }
  });

  it.each([
    ["class:savings", "< 0", { regFlowClass: "savings" }],
    ["class:debt", "< 0", { regFlowClass: "debt" }],
    ["inflow:borrowed", "> 0", { regFlowClass: "debt" }],
    [`account:${ACCOUNT}`, "< 0", { regFlowAccount: ACCOUNT }],
    ["account:unlinked", "< 0", {}],
  ])("reads %s as amounts %s", (node, direction, params) => {
    const { sql, params: bound } = build(node);
    expect(sql).toContain(`"transaction".amount ${direction}`);
    expect(sql).toContain(`"splits".amount ${direction}`);
    expect(bound).toEqual({
      regFlowOwner: "user-1",
      regFlowScope: SCOPE,
      ...params,
    });
  });

  it("binds exactly the parameters it names, under its own prefix", () => {
    for (const node of [
      "class:savings",
      `account:${ACCOUNT}`,
      "account:unlinked",
    ]) {
      const { sql, params } = build(node, "bf");
      const named = new Set(
        [...sql.matchAll(/:(\w+)/g)].map((match) => match[1]),
      );
      expect([...named].sort()).toEqual(Object.keys(params).sort());
      expect([...named].every((name) => name.startsWith("bf"))).toBe(true);
    }
  });

  it("leaves out VOID rows and investment legs, as every report branch does", () => {
    const { sql } = build("class:savings");
    expect(sql).toContain(`"transaction".status != 'VOID'`);
    expect(sql).toContain('it.transaction_id = "transaction".id');
    expect(sql).toContain('its.transaction_split_id = "splits".id');
  });
});

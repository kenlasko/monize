import { Logger } from "@nestjs/common";
import type { EntityManager } from "typeorm";
import { demoRules } from "./demo-seed-data/rules";
import { demoTags } from "./demo-seed-data/tags";
import type { DemoTransaction } from "./demo-seed-data/transactions";
import { demoRuleRefs, seedDemoTransactionRules } from "./demo-seed-rules";
import { MissingDemoReference } from "./demo-seed-data/rules";

/** Every name a rule can ask for resolves to `<kind>-<name>`. */
const resolving = <T extends string>(kind: string): Map<string, string> =>
  new Proxy(new Map<string, string>(), {
    get(target, prop) {
      if (prop === "get") return (name: T) => `${kind}-${name}`;
      return Reflect.get(target, prop) as unknown;
    },
  });

const netflix = (date: string): DemoTransaction => ({
  accountKey: "visa",
  date,
  payeeName: "Netflix",
  categoryPath: "Entertainment > Streaming Services",
  amount: -16.49,
  description: "Netflix subscription",
  status: "CLEARED",
});

describe("seedDemoTransactionRules", () => {
  const logger = { warn: jest.fn() } as unknown as Logger;
  let query: jest.Mock;
  let manager: EntityManager;

  beforeEach(() => {
    let n = 0;
    query = jest.fn((sql: string) =>
      Promise.resolve(
        sql.includes("RETURNING id") ? [{ id: `rule-${n++}` }] : [],
      ),
    );
    manager = { query } as unknown as EntityManager;
    (logger.warn as jest.Mock).mockClear();
  });

  const maps = () => ({
    accountMap: resolving("account"),
    categoryMap: resolving("category"),
    payeeMap: resolving("payee"),
    tagMap: new Map(demoTags.map((t) => [t.name, `tag-${t.name}`])),
  });

  it("writes every rule and one trace row per tag change, at noon on the row's date", async () => {
    const result = await seedDemoTransactionRules(
      manager,
      "user-1",
      new Date(2026, 11, 8, 12),
      maps(),
      [{ id: "tx-1", tx: netflix("2026-11-18") }],
      logger,
    );
    expect(result).toEqual({ rules: demoRules.length, applications: 1 });
    const trace = query.mock.calls.filter(([sql]) =>
      String(sql).includes("INSERT INTO transaction_rule_applications"),
    );
    expect(trace).toHaveLength(1);
    const [, params] = trace[0] as [string, unknown[]];
    expect(params.slice(0, 3)).toEqual(["user-1", "rule-0", "tx-1"]);
    expect(params[4]).toBe("2026-11-18T12:00:00.000Z");
  });

  it("never dates an application after now", async () => {
    await seedDemoTransactionRules(
      manager,
      "user-1",
      new Date(),
      maps(),
      [{ id: "tx-1", tx: netflix("2999-01-01") }],
      logger,
    );
    const [, params] = query.mock.calls.find(([sql]) =>
      String(sql).includes("INSERT INTO transaction_rule_applications"),
    ) as [string, unknown[]];
    expect(new Date(params[4] as string).getTime()).toBeLessThanOrEqual(
      Date.now(),
    );
  });

  it("skips a rule naming something the seed did not write, and keeps the rest", async () => {
    const m = maps();
    m.tagMap.delete("Subscription");
    const result = await seedDemoTransactionRules(
      manager,
      "user-1",
      new Date(2026, 11, 8, 12),
      m,
      [{ id: "tx-1", tx: netflix("2026-11-18") }],
      logger,
    );
    expect(result).toEqual({ rules: demoRules.length - 1, applications: 0 });
    expect(logger.warn).toHaveBeenCalledWith(
      expect.stringContaining('tag "Subscription"'),
    );
    const positions = query.mock.calls
      .filter(([sql]) => String(sql).includes("INSERT INTO transaction_rules"))
      .map(([, p]) => (p as unknown[])[3]);
    expect(positions).toEqual(demoRules.slice(1).map((_, i) => i));
  });

  it("rethrows anything other than a missing reference", async () => {
    const broken = new Map<string, string>();
    jest.spyOn(broken, "get").mockImplementation(() => {
      throw new Error("boom");
    });
    await expect(
      seedDemoTransactionRules(
        manager,
        "user-1",
        new Date(),
        { ...maps(), payeeMap: broken },
        [],
        logger,
      ),
    ).rejects.toThrow("boom");
    expect(logger.warn).not.toHaveBeenCalled();
  });
});

describe("demoRuleRefs", () => {
  it("throws MissingDemoReference naming what is missing", () => {
    const refs = demoRuleRefs({
      accountMap: new Map(),
      categoryMap: new Map(),
      payeeMap: new Map([["Netflix", "p-1"]]),
      tagMap: new Map(),
    });
    expect(refs.payee("Netflix")).toBe("p-1");
    expect(() => refs.account("vacation")).toThrow(MissingDemoReference);
    expect(() => refs.category("Travel")).toThrow('category "Travel"');
  });
});

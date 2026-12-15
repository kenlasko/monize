import { BadRequestException, ConflictException } from "@nestjs/common";
import { FindOperator } from "typeorm";
import {
  CreateRetirementPlanDto,
  UpdateRetirementPlanDto,
} from "./dto/retirement-plan.dto";
import {
  createPlanHarness,
  FakeTable,
  ids,
  kind,
  PlanHarness,
  seedRrspPlan,
  USER,
} from "./retirement-plans.service.harness";

jest.mock("../common/db/scoped-db", () =>
  jest.requireActual("../test-helpers/scoped-db-testing").scopedDbMockModule(),
);

/**
 * The review findings on PR #3050's plan writes: a null list, the locks on
 * what a kind names, an unchanged accounts list, and the name a kept row
 * passes through on a swap.
 */
describe("RetirementPlansService: PATCH semantics and locks", () => {
  let h: PlanHarness;

  beforeEach(() => {
    h = createPlanHarness();
  });

  const patch = (planId: string, dto: UpdateRetirementPlanDto) =>
    h.service.update(USER, planId, dto);

  describe("a null field from a caller past the DTO", () => {
    it("is read as not sent, writing nothing, rather than a TypeError", async () => {
      const { planId } = seedRrspPlan(h);
      const before = h.tables.plans.rows.map((row) => ({ ...row }));

      const view = await patch(planId, {
        name: null,
        currencyCode: null,
        deadlineMonth: null,
        accounts: null,
        limits: null,
        kinds: null,
      } as unknown as UpdateRetirementPlanDto);

      expect(view.name).toBe("Ken's RRSP");
      expect(view.limits).toHaveLength(1);
      expect(view.kinds).toHaveLength(1);
      expect(view.accounts).toHaveLength(2);
      expect(h.writes).toEqual([]);
      expect(h.tables.plans.rows).toEqual(before);
    });
  });

  describe("the rows a write names are read FOR KEY SHARE", () => {
    const lockedCall = (table: FakeTable) =>
      table.find.mock.calls.findIndex(
        ([options]) =>
          (options as { lock?: { mode: string } } | undefined)?.lock?.mode ===
          "for_key_share",
      );
    const order = (table: FakeTable) =>
      table.find.mock.invocationCallOrder[lockedCall(table)];

    const create = () =>
      h.service.create(USER, {
        name: "Ken's RRSP",
        currencyCode: "CAD",
        accounts: [{ accountId: ids.brokerage, validFrom: "2020-01-01" }],
        kinds: [
          kind({
            payeeId: ids.employer,
            taxTreatment: "DEDUCTIBLE",
            taxFormId: ids.t1,
            taxFormLineId: ids.line20800,
          }),
        ],
      } as CreateRetirementPlanDto);

    it("locks each category, payee, form and line in ascending id order, so a concurrent delete waits rather than failing the insert's foreign key", async () => {
      await create();
      for (const table of [
        h.tables.categories,
        h.tables.payees,
        h.tables.forms,
        h.tables.lines,
      ]) {
        expect(lockedCall(table)).toBeGreaterThanOrEqual(0);
        expect(table.find.mock.calls[lockedCall(table)][0]).toMatchObject({
          order: { id: "ASC" },
          lock: { mode: "for_key_share" },
        });
      }
    });

    it("locks the named account and its pair partner in one ascending pass", async () => {
      await create();
      const [options] = h.tables.ledgerAccounts.find.mock.calls[
        lockedCall(h.tables.ledgerAccounts)
      ] as [{ where: { id: FindOperator<string[]> }; order: unknown }];
      expect(options.order).toEqual({ id: "ASC" });
      expect(
        [...(options.where.id.value as unknown as string[])].sort(),
      ).toEqual([ids.brokerage, ids.cash].sort());
    });

    it("takes them in one order: accounts, categories, payees, forms, lines", async () => {
      await create();
      const sequence = [
        order(h.tables.ledgerAccounts),
        order(h.tables.categories),
        order(h.tables.payees),
        order(h.tables.forms),
        order(h.tables.lines),
      ];
      expect(sequence.every((n) => typeof n === "number")).toBe(true);
      expect(sequence).toEqual([...sequence].sort((a, b) => a - b));
    });
  });

  describe("the plan's currency row", () => {
    const lockOf = (call: unknown[]) =>
      (call[0] as { lock?: { mode: string } }).lock?.mode;
    const currencyLocks = () =>
      h.tables.currencies.findOne.mock.calls.map(lockOf);

    it("is read FOR KEY SHARE by a create, before the accounts, so a currency delete waits rather than failing the insert's foreign key", async () => {
      await h.service.create(USER, {
        name: "Ken's RRSP",
        currencyCode: "CAD",
        accounts: [{ accountId: ids.brokerage, validFrom: "2020-01-01" }],
      } as CreateRetirementPlanDto);
      expect(currencyLocks()).toEqual(["for_key_share"]);
      expect(
        h.tables.currencies.findOne.mock.invocationCallOrder[0],
      ).toBeLessThan(h.tables.ledgerAccounts.find.mock.invocationCallOrder[0]);
    });

    it("is read FOR KEY SHARE by a PATCH that changes the currency, and not read when it is resent", async () => {
      const { planId } = seedRrspPlan(h);
      await patch(planId, { currencyCode: "CAD" });
      expect(currencyLocks()).toEqual([]);
      await patch(planId, { currencyCode: "BTC" });
      expect(currencyLocks()).toEqual(["for_key_share"]);
    });

    it("is read FOR KEY SHARE by PUT years, which the decimal-places gate scans for figures", async () => {
      const { planId } = seedRrspPlan(h);
      await h.service.putYear(USER, planId, 2026, {
        deadline: null,
        limits: [],
      });
      expect(currencyLocks()).toEqual(["for_key_share"]);
    });
  });

  describe("an accounts list equal to the stored rows", () => {
    const both = [
      { accountId: ids.cash, validFrom: "2020-01-01", validTo: null },
      { accountId: ids.brokerage, validFrom: "2020-01-01", validTo: null },
    ];

    it("as GET returned it, both halves of the pair, is neither re-resolved nor written", async () => {
      const { planId } = seedRrspPlan(h);
      await patch(planId, { accounts: [...both].reverse() });
      expect(h.writes).toEqual([]);
      expect(h.tables.ledgerAccounts.find).not.toHaveBeenCalled();
    });

    it("naming one half of the pair, as the create did, writes nothing", async () => {
      const { planId } = seedRrspPlan(h);
      await patch(planId, {
        accounts: [{ accountId: ids.cash, validFrom: "2020-01-01" }],
      });
      expect(h.writes).toEqual([]);
    });

    describe("once the stored account has been paired with one another plan holds", () => {
      const partner = "a0000000-0000-4000-8000-000000000004";

      const setUp = async () => {
        // A plan of the chequing account alone, stored while it had no pair.
        const solo = await h.service.create(USER, {
          name: "Solo",
          currencyCode: "CAD",
          accounts: [{ accountId: ids.chequing, validFrom: "2020-01-01" }],
        } as CreateRetirementPlanDto);
        // Then the account became the cash half of a pair whose brokerage
        // half another plan holds over the same dates.
        h.tables.ledgerAccounts.seed({
          id: partner,
          userId: USER,
          name: "Solo - Brokerage",
          accountSubType: "INVESTMENT_BROKERAGE",
          linkedAccountId: ids.chequing,
        });
        Object.assign(
          h.tables.ledgerAccounts.rows.find((r) => r.id === ids.chequing)!,
          { accountSubType: "INVESTMENT_CASH", linkedAccountId: partner },
        );
        // Stored as rows: a create naming the partner would expand to the
        // chequing account and be refused against Solo.
        const otherId = "b0000000-0000-4000-8000-000000000002";
        h.tables.plans.seed({
          ...h.tables.plans.rows.find((r) => r.id === solo.id),
          id: otherId,
          name: "Other",
        });
        h.tables.accounts.seed({
          id: "b3000000-0000-4000-8000-000000000009",
          userId: USER,
          planId: otherId,
          accountId: partner,
          validFrom: "2020-01-01",
          validTo: null,
        });
        h.writes.length = 0;
        return solo.id;
      };

      it("resent unchanged, is not refused for the partner's overlap and writes nothing", async () => {
        const soloId = await setUp();
        const view = await patch(soloId, {
          accounts: [
            { accountId: ids.chequing, validFrom: "2020-01-01", validTo: null },
          ],
        });
        expect(view.accounts.map((a) => a.accountId)).toEqual([ids.chequing]);
        expect(h.writes).toEqual([]);
      });

      it("changed, is expanded to the partner and refused for the overlap (RA-2)", async () => {
        const soloId = await setUp();
        await expect(
          patch(soloId, {
            accounts: [{ accountId: ids.chequing, validFrom: "2019-01-01" }],
          }),
        ).rejects.toBeInstanceOf(ConflictException);
        expect(h.writes).toEqual([]);
      });
    });
  });

  describe("a kind whose category was deleted (Not tracked, spec 6.4)", () => {
    const second = "b2000000-0000-4000-8000-000000000002";

    // The category delete cleared the stored kind's category; a second kind
    // still matches on the payee.
    const setUp = () => {
      const { planId, kindId } = seedRrspPlan(h);
      Object.assign(h.tables.kinds.rows[0], { categoryId: null });
      h.tables.kinds.seed({
        ...h.tables.kinds.rows[0],
        id: second,
        name: "Employer",
        position: 1,
        payeeId: ids.employer,
      });
      return { planId, kindId };
    };

    it("is accepted when a form resends it unchanged beside a rename of another kind", async () => {
      const { planId, kindId } = setUp();

      const view = await patch(planId, {
        kinds: [
          kind({ id: kindId, categoryId: null }),
          kind({
            id: second,
            name: "Employer match",
            categoryId: null,
            payeeId: ids.employer,
          }),
        ],
      });

      expect(view.kinds.map((k) => [k.id, k.name, k.categoryId])).toEqual([
        [kindId, "Personal", null],
        [second, "Employer match", null],
      ]);
    });

    it("still refuses a new kind with nothing to match on", async () => {
      const { planId, kindId } = setUp();
      await expect(
        patch(planId, {
          kinds: [
            kind({ id: kindId, categoryId: null }),
            kind({ name: "Empty", categoryId: null }),
          ],
        }),
      ).rejects.toBeInstanceOf(BadRequestException);
      expect(h.writes).toEqual([]);
    });

    it("still refuses a kept kind whose matchers change to none", async () => {
      const { planId } = setUp();
      await expect(
        patch(planId, {
          kinds: [kind({ id: second, name: "Employer", categoryId: null })],
        }),
      ).rejects.toBeInstanceOf(BadRequestException);
      expect(h.writes).toEqual([]);
    });
  });

  describe("a swap of two kept names", () => {
    it("survives a kind already named with another kind's id", async () => {
      const { planId, limitId, kindId } = seedRrspPlan(h);
      const second = "b2000000-0000-4000-8000-000000000002";
      // A UUID is text a person can type: the second kind is named with the
      // first kind's id, which the first passed through on a rename.
      h.tables.kinds.seed({
        ...h.tables.kinds.rows[0],
        id: second,
        name: kindId,
        position: 1,
      });

      const view = await patch(planId, {
        kinds: [
          kind({ id: kindId, name: kindId }),
          kind({ id: second, name: "Personal" }),
        ],
      });

      expect(view.kinds.map((k) => [k.id, k.name, k.limitId])).toEqual([
        [kindId, kindId, limitId],
        [second, "Personal", limitId],
      ]);
    });

    it("survives the same for two limits", async () => {
      const { planId, limitId } = seedRrspPlan(h);
      const second = "b1000000-0000-4000-8000-000000000002";
      h.tables.limits.seed({
        id: second,
        userId: USER,
        planId,
        name: limitId,
        position: 1,
        roomMode: "TOTAL",
      });

      const view = await patch(planId, {
        limits: [
          { id: limitId, name: limitId, roomMode: "TOTAL" },
          { id: second, name: "Contribution limit", roomMode: "TOTAL" },
        ],
      });

      expect(view.limits.map((l) => [l.id, l.name])).toEqual([
        [limitId, limitId],
        [second, "Contribution limit"],
      ]);
    });
  });
});

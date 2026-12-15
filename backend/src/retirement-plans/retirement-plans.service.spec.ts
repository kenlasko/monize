import {
  BadRequestException,
  ConflictException,
  NotFoundException,
} from "@nestjs/common";
import {
  CreateRetirementPlanDto,
  UpdateRetirementPlanDto,
} from "./dto/retirement-plan.dto";
import {
  createPlanHarness,
  ids,
  kind,
  OTHER_USER,
  PlanHarness,
  seedRrspPlan,
  USER,
} from "./retirement-plans.service.harness";

jest.mock("../common/db/scoped-db", () =>
  jest.requireActual("../test-helpers/scoped-db-testing").scopedDbMockModule(),
);

const plan = (
  over: Partial<CreateRetirementPlanDto> = {},
): CreateRetirementPlanDto => ({
  name: "Ken's RRSP",
  holderName: "Ken",
  currencyCode: "CAD",
  deadlineMonth: 3,
  deadlineDay: 1,
  deadlineYearOffset: 1,
  accounts: [{ accountId: ids.cash, validFrom: "2020-01-01" }],
  kinds: [kind()],
  ...over,
});

describe("RetirementPlansService: plan writes", () => {
  let h: PlanHarness;

  beforeEach(() => {
    h = createPlanHarness();
  });

  /** The refusal, and the proof that nothing was written before it. */
  const refuses = async (
    write: Promise<unknown>,
    type: new (...args: never[]) => Error,
    message?: RegExp,
  ) => {
    const error = await write.then(
      () => null,
      (e: unknown) => e,
    );
    expect(error).toBeInstanceOf(type);
    if (message) expect((error as Error).message).toMatch(message);
    expect(h.writes).toEqual([]);
    expect(
      h.queries.filter((sql) => /^\s*(INSERT|UPDATE|DELETE)/i.test(sql)),
    ).toEqual([]);
  };

  describe("create", () => {
    it("takes the owner's retirement-plan lock before any read or write", async () => {
      await h.service.create(USER, plan());
      expect(h.queries[0]).toBe(
        "SELECT pg_advisory_xact_lock($1::int, hashtext($2))",
      );
      expect(h.lockedFirst()).toBe(true);
    });

    it("stores both halves of the pair when only the cash half is named, with its dates", async () => {
      const view = await h.service.create(USER, plan());
      expect(
        view.accounts.map((a) => [a.accountId, a.validFrom, a.validTo]),
      ).toEqual([
        [ids.cash, "2020-01-01", null],
        [ids.brokerage, "2020-01-01", null],
      ]);
    });

    it("stores the pair once when the request names both halves with the same dates", async () => {
      const view = await h.service.create(
        USER,
        plan({
          accounts: [
            { accountId: ids.brokerage, validFrom: "2020-01-01" },
            { accountId: ids.cash, validFrom: "2020-01-01" },
          ],
        }),
      );
      expect(view.accounts).toHaveLength(2);
    });

    it('creates one limit, "Contribution limit", when the request names none, and links the kind to it', async () => {
      const view = await h.service.create(USER, plan());
      expect(view.limits).toEqual([
        expect.objectContaining({
          name: "Contribution limit",
          roomMode: "TOTAL",
          position: 0,
        }),
      ]);
      expect(view.kinds[0]).toMatchObject({
        name: "Personal",
        limitId: view.limits[0].id,
        categoryId: ids.rrspCategory,
        taxTreatment: null,
      });
    });

    it("links each kind to the limit its index names, in request order", async () => {
      const view = await h.service.create(
        USER,
        plan({
          limits: [
            { name: "Concessional", roomMode: "TOTAL" },
            { name: "Non-concessional", roomMode: "CUMULATIVE" },
          ],
          kinds: [
            kind({ name: "Employer", limitIndex: 0 }),
            kind({ name: "Personal", limitIndex: 1 }),
            kind({ name: "Fees", limitIndex: null }),
          ],
        }),
      );
      const [concessional, nonConcessional] = view.limits;
      expect(view.kinds.map((k) => [k.name, k.limitId, k.position])).toEqual([
        ["Employer", concessional.id, 0],
        ["Personal", nonConcessional.id, 1],
        ["Fees", null, 2],
      ]);
    });

    it("stores a kind's tax line with its treatment", async () => {
      const view = await h.service.create(
        USER,
        plan({
          kinds: [
            kind({
              taxTreatment: "DEDUCTIBLE",
              taxFormId: ids.t1,
              taxFormLineId: ids.line20800,
              taxFormCopy: "1",
            }),
          ],
        }),
      );
      expect(view.kinds[0]).toMatchObject({
        taxTreatment: "DEDUCTIBLE",
        taxFormId: ids.t1,
        taxFormLineId: ids.line20800,
        taxFormCopy: "1",
      });
    });

    it("refuses a plan name the owner already uses (409)", async () => {
      seedRrspPlan(h);
      await refuses(h.service.create(USER, plan()), ConflictException);
    });

    it("refuses an unknown currency (404)", async () => {
      await refuses(
        h.service.create(USER, plan({ currencyCode: "XYZ" })),
        NotFoundException,
      );
    });

    it("refuses another user's account as not found", async () => {
      await refuses(
        h.service.create(
          USER,
          plan({ accounts: [{ accountId: ids.otherUsersAccount }] }),
        ),
        NotFoundException,
        new RegExp(ids.otherUsersAccount),
      );
    });

    it("refuses another user's category, payee, form and line as not found", async () => {
      for (const bad of [
        { categoryId: ids.otherUsersCategory },
        { payeeId: ids.otherUsersPayee },
        {
          taxTreatment: "DEDUCTIBLE",
          taxFormId: "f0000000-0000-4000-8000-000000000099",
        },
        {
          taxTreatment: "DEDUCTIBLE",
          taxFormId: ids.t1,
          taxFormLineId: ids.otherUsersLine,
        },
      ]) {
        await refuses(
          h.service.create(USER, plan({ kinds: [kind(bad)] })),
          NotFoundException,
        );
      }
    });

    it("refuses a line that is not of the kind's form", async () => {
      await refuses(
        h.service.create(
          USER,
          plan({
            kinds: [
              kind({
                taxTreatment: "DEDUCTIBLE",
                taxFormId: ids.t1,
                taxFormLineId: ids.scheduleLine,
              }),
            ],
          }),
        ),
        BadRequestException,
        /does not belong/,
      );
    });

    it("refuses a form, line or copy without a treatment", async () => {
      for (const bad of [
        { taxFormId: ids.t1 },
        { taxFormCopy: "2" },
        { taxFormId: ids.t1, taxFormLineId: ids.line20800 },
      ]) {
        await refuses(
          h.service.create(USER, plan({ kinds: [kind(bad)] })),
          BadRequestException,
          /no tax treatment/,
        );
      }
    });

    it("refuses a line without its form", async () => {
      await refuses(
        h.service.create(
          USER,
          plan({
            kinds: [
              kind({ taxTreatment: "CREDIT", taxFormLineId: ids.line20800 }),
            ],
          }),
        ),
        BadRequestException,
        /no tax form/,
      );
    });

    it("refuses a kind with nothing to match on", async () => {
      await refuses(
        h.service.create(
          USER,
          plan({ kinds: [kind({ categoryId: null, payeeId: null })] }),
        ),
        BadRequestException,
        /needs a category, a payee or transfers in/,
      );
    });

    it("accepts a kind that matches on transfers in alone, or on a payee alone", async () => {
      const view = await h.service.create(
        USER,
        plan({
          kinds: [
            kind({
              name: "Any transfer",
              categoryId: null,
              matchTransfersIn: true,
            }),
            kind({ name: "Employer", categoryId: null, payeeId: ids.employer }),
          ],
        }),
      );
      expect(view.kinds).toHaveLength(2);
    });

    it("refuses a limitIndex past the request's limits", async () => {
      await refuses(
        h.service.create(USER, plan({ kinds: [kind({ limitIndex: 1 })] })),
        BadRequestException,
        /names limit 1, but the plan has 1 limits/,
      );
    });

    it("refuses a kind with no limitIndex (a caller past the DTO), writing nothing", async () => {
      const { limitIndex: _omitted, ...noIndex } = kind();
      await refuses(
        h.service.create(USER, plan({ kinds: [noIndex as never] })),
        BadRequestException,
        /names limit undefined, but the plan has 1 limits/,
      );
    });

    it("refuses a limit or kind id on a new plan: it can be no row of this plan", async () => {
      await refuses(
        h.service.create(
          USER,
          plan({
            limits: [
              {
                id: "b1000000-0000-4000-8000-000000000001",
                name: "Contribution limit",
                roomMode: "TOTAL",
              },
            ],
          }),
        ),
        NotFoundException,
      );
      await refuses(
        h.service.create(
          USER,
          plan({
            kinds: [kind({ id: "b2000000-0000-4000-8000-000000000001" })],
          }),
        ),
        NotFoundException,
      );
    });

    it("refuses two limits or two kinds of one name with a 409, not the unique index's 500", async () => {
      await refuses(
        h.service.create(
          USER,
          plan({
            limits: [
              { name: "Room", roomMode: "TOTAL" },
              { name: "Room", roomMode: "CUMULATIVE" },
            ],
          }),
        ),
        ConflictException,
        /two limits named "Room"/,
      );
      await refuses(
        h.service.create(USER, plan({ kinds: [kind(), kind()] })),
        ConflictException,
        /two contribution kinds named "Personal"/,
      );
    });

    it("refuses an account range that ends before it starts", async () => {
      await refuses(
        h.service.create(
          USER,
          plan({
            accounts: [
              {
                accountId: ids.chequing,
                validFrom: "2024-01-01",
                validTo: "2023-12-31",
              },
            ],
          }),
        ),
        BadRequestException,
      );
    });

    it("refuses one account twice over overlapping dates in the request, a pair half included", async () => {
      await refuses(
        h.service.create(
          USER,
          plan({
            accounts: [
              { accountId: ids.cash, validFrom: "2020-01-01" },
              { accountId: ids.brokerage, validFrom: "2023-01-01" },
            ],
          }),
        ),
        ConflictException,
        /listed twice over overlapping dates/,
      );
    });

    it("accepts one account over two ranges that do not share a day", async () => {
      const view = await h.service.create(
        USER,
        plan({
          accounts: [
            {
              accountId: ids.chequing,
              validFrom: "2020-01-01",
              validTo: "2020-12-31",
            },
            { accountId: ids.chequing, validFrom: "2021-01-01" },
          ],
        }),
      );
      expect(view.accounts).toHaveLength(2);
    });

    it("refuses an account already in another plan over overlapping dates, naming it through the other pair half", async () => {
      seedRrspPlan(h);
      await refuses(
        h.service.create(
          USER,
          plan({
            name: "Spousal RRSP",
            accounts: [{ accountId: ids.brokerage, validFrom: "2025-06-01" }],
          }),
        ),
        ConflictException,
        /"RRSP - Brokerage" is already in the plan "Ken's RRSP"/,
      );
    });

    it("accepts the account in another plan once the stored range has ended", async () => {
      const { planId } = seedRrspPlan(h);
      for (const row of h.tables.accounts.rows) {
        if (row.planId === planId) row.validTo = "2024-12-31";
      }
      const view = await h.service.create(
        USER,
        plan({
          name: "Spousal RRSP",
          accounts: [{ accountId: ids.cash, validFrom: "2025-01-01" }],
        }),
      );
      expect(view.accounts).toHaveLength(2);
    });
  });

  describe("update", () => {
    const patch = (planId: string, dto: UpdateRetirementPlanDto) =>
      h.service.update(USER, planId, dto);

    it("refuses another user's plan, or none, as not found", async () => {
      const { planId } = seedRrspPlan(h);
      await refuses(
        h.service.update(OTHER_USER, planId, { name: "Mine" }),
        NotFoundException,
      );
      await refuses(
        patch("b0000000-0000-4000-8000-000000000099", { name: "x" }),
        NotFoundException,
      );
    });

    it("locks the plan row FOR UPDATE after the owner lock", async () => {
      const { planId } = seedRrspPlan(h);
      await patch(planId, { holderName: "Alex" });
      expect(h.lockedFirst()).toBe(true);
      expect(h.tables.plans.findOne.mock.calls[0][0]).toMatchObject({
        where: { id: planId, userId: USER },
        lock: { mode: "pessimistic_write" },
      });
    });

    it("updates a limit and a kind in place, keeping their ids, and leaves the accounts as stored", async () => {
      const { planId, limitId, kindId } = seedRrspPlan(h);
      const view = await patch(planId, {
        limits: [{ id: limitId, name: "Deduction limit", roomMode: "TOTAL" }],
        kinds: [kind({ id: kindId, name: "Mine" })],
      });
      expect(view.limits.map((l) => [l.id, l.name])).toEqual([
        [limitId, "Deduction limit"],
      ]);
      expect(view.kinds.map((k) => [k.id, k.name, k.limitId])).toEqual([
        [kindId, "Mine", limitId],
      ]);
      expect(view.accounts).toHaveLength(2);
      expect(h.writes).not.toContain("delete planAccount");
    });

    it("keeps a limit's yearly figures when the plan is edited", async () => {
      const { planId, limitId } = seedRrspPlan(h);
      h.tables.limitYears.seed({
        id: "b4000000-0000-4000-8000-000000000001",
        userId: USER,
        limitId,
        taxYear: 2025,
        amount: 32490,
      });
      const view = await patch(planId, {
        limits: [
          { id: limitId, name: "Contribution limit", roomMode: "TOTAL" },
          { name: "Second", roomMode: "CUMULATIVE" },
        ],
      });
      expect(view.limits[0].years).toEqual([{ taxYear: 2025, amount: 32490 }]);
      expect(view.limits[1].name).toBe("Second");
    });

    it("deletes a stored limit or kind the request leaves out, and inserts one sent without an id", async () => {
      const { planId, kindId } = seedRrspPlan(h);
      const view = await patch(planId, {
        limits: [{ name: "New limit", roomMode: "TOTAL" }],
        kinds: [kind({ name: "Replacement" })],
      });
      expect(view.limits.map((l) => l.name)).toEqual(["New limit"]);
      expect(view.kinds.map((k) => k.name)).toEqual(["Replacement"]);
      expect(view.kinds[0].id).not.toBe(kindId);
      expect(view.kinds[0].limitId).toBe(view.limits[0].id);
    });

    it("lets two kept limits swap names", async () => {
      const { planId, limitId } = seedRrspPlan(h);
      const second = "b1000000-0000-4000-8000-000000000002";
      h.tables.limits.seed({
        id: second,
        userId: USER,
        planId,
        name: "Second",
        position: 1,
        roomMode: "TOTAL",
      });
      const view = await patch(planId, {
        limits: [
          { id: limitId, name: "Second", roomMode: "TOTAL" },
          { id: second, name: "Contribution limit", roomMode: "TOTAL" },
        ],
      });
      expect(view.limits.map((l) => [l.id, l.name])).toEqual([
        [limitId, "Second"],
        [second, "Contribution limit"],
      ]);
    });

    it("reads limitIndex against the stored limits in position order when only kinds are sent", async () => {
      const { planId } = seedRrspPlan(h);
      const second = "b1000000-0000-4000-8000-000000000002";
      h.tables.limits.seed({
        id: second,
        userId: USER,
        planId,
        name: "Second",
        position: 1,
        roomMode: "TOTAL",
      });
      const view = await patch(planId, {
        kinds: [kind({ name: "Uses second", limitIndex: 1 })],
      });
      expect(view.kinds[0].limitId).toBe(second);
    });

    it("refuses a limitIndex past the stored limits when only kinds are sent", async () => {
      const { planId } = seedRrspPlan(h);
      await refuses(
        patch(planId, { kinds: [kind({ limitIndex: 1 })] }),
        BadRequestException,
      );
    });

    it("refuses a limit or kind id that is not this plan's", async () => {
      const { planId } = seedRrspPlan(h);
      await refuses(
        patch(planId, {
          limits: [
            {
              id: "b1000000-0000-4000-8000-000000000099",
              name: "x",
              roomMode: "TOTAL",
            },
          ],
        }),
        NotFoundException,
        /not a limit of this plan/,
      );
      await refuses(
        patch(planId, {
          kinds: [kind({ id: "b2000000-0000-4000-8000-000000000099" })],
        }),
        NotFoundException,
        /not a contribution kind of this plan/,
      );
    });

    it("refuses one limit id sent twice", async () => {
      const { planId, limitId } = seedRrspPlan(h);
      await refuses(
        patch(planId, {
          limits: [
            { id: limitId, name: "a", roomMode: "TOTAL" },
            { id: limitId, name: "b", roomMode: "TOTAL" },
          ],
        }),
        BadRequestException,
        /listed twice/,
      );
    });

    it("refuses an empty limit list", async () => {
      const { planId } = seedRrspPlan(h);
      await refuses(patch(planId, { limits: [] }), BadRequestException);
    });

    it("refuses another plan's name, and accepts the plan's own", async () => {
      const { planId } = seedRrspPlan(h);
      await h.service.create(
        USER,
        plan({ name: "TFSA", accounts: [], kinds: [] }),
      );
      h.writes.length = 0;
      await refuses(patch(planId, { name: "TFSA" }), ConflictException);
      await expect(patch(planId, { name: "Ken's RRSP" })).resolves.toBeTruthy();
    });

    describe("a currency change", () => {
      const figure = (limitId: string) =>
        h.tables.limitYears.seed({
          id: "b4000000-0000-4000-8000-000000000001",
          userId: USER,
          limitId,
          taxYear: 2025,
          amount: 32490,
        });

      it("is refused (409) while a limit stores a figure, writing nothing", async () => {
        const { planId, limitId } = seedRrspPlan(h);
        figure(limitId);
        await refuses(
          patch(planId, { currencyCode: "BTC", name: "Renamed" }),
          ConflictException,
          /currency of a retirement plan cannot change/,
        );
        expect(h.tables.plans.rows[0].currencyCode).toBe("CAD");
      });

      it("is allowed while no limit stores a figure", async () => {
        const { planId } = seedRrspPlan(h);
        const view = await patch(planId, { currencyCode: "BTC" });
        expect(view.currencyCode).toBe("BTC");
      });

      it("is allowed when the same request replaces the only figured limit", async () => {
        const { planId, limitId } = seedRrspPlan(h);
        figure(limitId);
        const view = await patch(planId, {
          currencyCode: "BTC",
          limits: [{ name: "New limit", roomMode: "TOTAL" }],
          kinds: [kind({ name: "Replacement" })],
        });
        expect(view.currencyCode).toBe("BTC");
        expect(view.limits.map((l) => l.name)).toEqual(["New limit"]);
      });

      it("is still refused when the request keeps the figured limit", async () => {
        const { planId, limitId } = seedRrspPlan(h);
        figure(limitId);
        await refuses(
          patch(planId, {
            currencyCode: "BTC",
            limits: [{ id: limitId, name: "Kept", roomMode: "TOTAL" }],
          }),
          ConflictException,
          /currency of a retirement plan cannot change/,
        );
      });

      it("is not a change when the same currency is sent with figures stored", async () => {
        const { planId, limitId } = seedRrspPlan(h);
        figure(limitId);
        const view = await patch(planId, { currencyCode: "CAD" });
        expect(view.currencyCode).toBe("CAD");
      });
    });

    it("replaces the accounts, checking overlap only against other plans", async () => {
      const { planId } = seedRrspPlan(h);
      const view = await patch(planId, {
        accounts: [{ accountId: ids.cash, validFrom: "2019-01-01" }],
      });
      expect(view.accounts.map((a) => [a.accountId, a.validFrom])).toEqual([
        [ids.cash, "2019-01-01"],
        [ids.brokerage, "2019-01-01"],
      ]);
    });

    it("refuses accounts that overlap another plan's on PATCH too", async () => {
      seedRrspPlan(h);
      const tfsa = await h.service.create(
        USER,
        plan({ name: "TFSA", accounts: [], kinds: [] }),
      );
      h.writes.length = 0;
      await refuses(
        patch(tfsa.id, { accounts: [{ accountId: ids.brokerage }] }),
        ConflictException,
      );
    });

    it("refuses new default deadline fields that break a stored year's order (RA-3)", async () => {
      const { planId } = seedRrspPlan(h);
      // 2025 stores 2026-03-02 (1 March was a Sunday). With offset 0 the
      // default of 2026 becomes 2026-03-01, before 2025's own deadline.
      h.tables.years.seed({
        id: "b5000000-0000-4000-8000-000000000001",
        userId: USER,
        planId,
        taxYear: 2025,
        deadline: "2026-03-02",
      });
      await refuses(
        patch(planId, { deadlineYearOffset: 0 }),
        ConflictException,
        /The deadline of 2025 \(2026-03-02\) must be before the deadline of 2026 \(2026-03-01\)/,
      );
    });

    it("accepts new default deadline fields the stored years still fit", async () => {
      const { planId } = seedRrspPlan(h);
      h.tables.years.seed({
        id: "b5000000-0000-4000-8000-000000000001",
        userId: USER,
        planId,
        taxYear: 2025,
        deadline: "2026-03-02",
      });
      const view = await patch(planId, { deadlineMonth: 4 });
      expect(view.deadlineMonth).toBe(4);
    });
  });

  describe("remove", () => {
    it("deletes the owner's plan after locking it", async () => {
      const { planId } = seedRrspPlan(h);
      await h.service.remove(USER, planId);
      expect(h.lockedFirst()).toBe(true);
      expect(h.tables.plans.rows).toEqual([]);
    });

    it("refuses another user's plan as not found, deleting nothing", async () => {
      const { planId } = seedRrspPlan(h);
      await refuses(h.service.remove(OTHER_USER, planId), NotFoundException);
      expect(h.tables.plans.rows).toHaveLength(1);
    });
  });
});

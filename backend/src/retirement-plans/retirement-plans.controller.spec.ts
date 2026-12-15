import { ParseIntPipe } from "@nestjs/common";
import {
  GUARDS_METADATA,
  HTTP_CODE_METADATA,
  PATH_METADATA,
  ROUTE_ARGS_METADATA,
} from "@nestjs/common/constants";
import { Test, TestingModule } from "@nestjs/testing";
import { plainToInstance } from "class-transformer";
import { validateSync } from "class-validator";
import {
  CreateRetirementPlanDto,
  UpdateRetirementPlanDto,
} from "./dto/retirement-plan.dto";
import { ParseLowercaseUUIDPipe } from "../common/pipes/parse-lowercase-uuid.pipe";
import { RetirementPlanSummaryQueryDto } from "./dto/retirement-plan-summary-query.dto";
import { PutRetirementPlanYearDto } from "./dto/retirement-plan-year.dto";
import { RetirementPlansController } from "./retirement-plans.controller";
import { RetirementPlansService } from "./retirement-plans.service";

const USER = "11111111-1111-4111-8111-111111111111";
const PLAN = "22222222-2222-4222-8222-222222222222";
const ACCOUNT = "33333333-3333-4333-8333-333333333333";
const CATEGORY = "44444444-4444-4444-8444-444444444444";
const LIMIT = "55555555-5555-4555-8555-555555555555";

const errorsOf = <T extends object>(
  cls: new () => T,
  body: Record<string, unknown>,
) =>
  validateSync(plainToInstance(cls, body), {
    whitelist: true,
    forbidNonWhitelisted: true,
  });

const validPlan = (over: Record<string, unknown> = {}) => ({
  name: "Ken's RRSP",
  currencyCode: "CAD",
  deadlineMonth: 3,
  deadlineDay: 1,
  deadlineYearOffset: 1,
  accounts: [{ accountId: ACCOUNT, validFrom: "2020-01-01", validTo: null }],
  kinds: [
    {
      name: "Personal",
      limitIndex: 0,
      categoryId: CATEGORY,
      matchTransfersIn: false,
    },
  ],
  ...over,
});

describe("RetirementPlansController", () => {
  let controller: RetirementPlansController;
  let service: Record<string, jest.Mock>;
  const req = { user: { id: USER } };

  beforeEach(async () => {
    service = {
      findAll: jest.fn().mockResolvedValue([]),
      create: jest.fn().mockResolvedValue({ id: PLAN }),
      update: jest.fn().mockResolvedValue({ id: PLAN }),
      remove: jest.fn().mockResolvedValue(undefined),
      putYear: jest.fn().mockResolvedValue({ id: PLAN }),
      getSummaries: jest.fn().mockResolvedValue([]),
      getYears: jest.fn().mockResolvedValue([]),
    };
    const module: TestingModule = await Test.createTestingModule({
      controllers: [RetirementPlansController],
      providers: [{ provide: RetirementPlansService, useValue: service }],
    }).compile();
    controller = module.get(RetirementPlansController);
  });

  it("takes the user id from the JWT on every route, never from the request", async () => {
    const create = plainToInstance(CreateRetirementPlanDto, validPlan());
    const update: UpdateRetirementPlanDto = { holderName: "Alex" };
    const year: PutRetirementPlanYearDto = {
      deadline: "2026-03-02",
      limits: [{ limitId: LIMIT, amount: 32490 }],
    };
    await controller.findAll(req);
    await controller.create(req, create);
    await controller.update(req, PLAN, update);
    await controller.remove(req, PLAN);
    await controller.putYear(req, PLAN, 2025, year);

    expect(service.findAll).toHaveBeenCalledWith(USER);
    expect(service.create).toHaveBeenCalledWith(USER, create);
    expect(service.update).toHaveBeenCalledWith(USER, PLAN, update);
    expect(service.remove).toHaveBeenCalledWith(USER, PLAN);
    expect(service.putYear).toHaveBeenCalledWith(USER, PLAN, 2025, year);
  });

  it("deletes with 204, is guarded by the JWT and mounted at /retirement-plans", () => {
    expect(
      Reflect.getMetadata(
        HTTP_CODE_METADATA,
        RetirementPlansController.prototype.remove,
      ),
    ).toBe(204);
    expect(
      Reflect.getMetadata(GUARDS_METADATA, RetirementPlansController),
    ).toHaveLength(1);
    expect(Reflect.getMetadata(PATH_METADATA, RetirementPlansController)).toBe(
      "retirement-plans",
    );
  });

  // The lowercase pipe: an uppercase :id is the same plan, since the service
  // compares it with the lowercase ids it reads back.
  it("parses :id as a UUID in lower case and :taxYear as an integer", () => {
    const pipesOf = (method: keyof RetirementPlansController) =>
      Object.values(
        Reflect.getMetadata(
          ROUTE_ARGS_METADATA,
          RetirementPlansController,
          method,
        ) as Record<string, { data?: string; pipes: unknown[] }>,
      )
        .filter((arg) => arg.data)
        .map((arg) => [arg.data, arg.pipes]);
    for (const method of ["update", "remove"] as const) {
      expect(pipesOf(method)).toEqual([["id", [ParseLowercaseUUIDPipe]]]);
    }
    expect(pipesOf("putYear")).toEqual(
      expect.arrayContaining([
        ["id", [ParseLowercaseUUIDPipe]],
        ["taxYear", [ParseIntPipe]],
      ]),
    );
  });

  describe("plan DTO", () => {
    it("accepts a full plan, and a PATCH of any subset", () => {
      expect(errorsOf(CreateRetirementPlanDto, validPlan())).toEqual([]);
      expect(errorsOf(UpdateRetirementPlanDto, {})).toEqual([]);
      expect(errorsOf(UpdateRetirementPlanDto, { holderName: null })).toEqual(
        [],
      );
    });

    it("refuses a userId, an unknown field, or a missing name or currency", () => {
      for (const body of [
        validPlan({ userId: USER }),
        validPlan({ extra: true }),
        validPlan({ name: "" }),
        validPlan({ name: "   " }),
        validPlan({ currencyCode: "cad" }),
        { ...validPlan(), currencyCode: undefined },
      ]) {
        expect(errorsOf(CreateRetirementPlanDto, body).length).toBeGreaterThan(
          0,
        );
      }
    });

    it("bounds the deadline fields", () => {
      for (const over of [
        { deadlineMonth: 0 },
        { deadlineMonth: 13 },
        { deadlineDay: 32 },
        { deadlineYearOffset: 2 },
        { deadlineDay: 1.5 },
      ]) {
        expect(
          errorsOf(CreateRetirementPlanDto, validPlan(over)).length,
        ).toBeGreaterThan(0);
      }
    });

    it("bounds every list and refuses an empty limit list", () => {
      const many = (n: number, make: (i: number) => unknown) =>
        Array.from({ length: n }, (_, i) => make(i));
      for (const over of [
        { accounts: many(51, () => ({ accountId: ACCOUNT })) },
        {
          limits: many(11, (i) => ({ name: `L${i}`, roomMode: "TOTAL" })),
        },
        {
          kinds: many(31, (i) => ({
            name: `K${i}`,
            limitIndex: null,
            matchTransfersIn: true,
          })),
        },
        { limits: [] },
      ]) {
        expect(
          errorsOf(CreateRetirementPlanDto, validPlan(over)).length,
        ).toBeGreaterThan(0);
      }
    });

    it("holds account dates to real YYYY-MM-DD dates, and reads a blank as open", () => {
      for (const validFrom of ["2026-02-30", "2026-1-01", "yesterday"]) {
        expect(
          errorsOf(
            CreateRetirementPlanDto,
            validPlan({ accounts: [{ accountId: ACCOUNT, validFrom }] }),
          ).length,
        ).toBeGreaterThan(0);
      }
      const dto = plainToInstance(
        CreateRetirementPlanDto,
        validPlan({ accounts: [{ accountId: ACCOUNT, validTo: "" }] }),
      );
      expect(dto.accounts?.[0].validTo).toBeNull();
    });

    it("requires a kind's limitIndex, null or a whole index, and its matchTransfersIn", () => {
      const kindErrors = (kind: Record<string, unknown>) =>
        errorsOf(CreateRetirementPlanDto, validPlan({ kinds: [kind] })).length;
      const base = {
        name: "Personal",
        categoryId: CATEGORY,
        matchTransfersIn: false,
      };
      expect(kindErrors({ ...base, limitIndex: null })).toBe(0);
      expect(kindErrors({ ...base, limitIndex: 0 })).toBe(0);
      expect(kindErrors(base)).toBeGreaterThan(0);
      expect(kindErrors({ ...base, limitIndex: -1 })).toBeGreaterThan(0);
      expect(kindErrors({ ...base, limitIndex: 0.5 })).toBeGreaterThan(0);
      expect(
        kindErrors({ name: "x", limitIndex: null, categoryId: CATEGORY }),
      ).toBeGreaterThan(0);
      expect(
        kindErrors({ ...base, limitIndex: 0, taxTreatment: "EXEMPT" }),
      ).toBeGreaterThan(0);
      expect(
        kindErrors({ ...base, limitIndex: 0, taxFormCopy: "x".repeat(51) }),
      ).toBeGreaterThan(0);
    });

    it("reads a blank copy, category or treatment as none", () => {
      const dto = plainToInstance(
        CreateRetirementPlanDto,
        validPlan({
          kinds: [
            {
              name: "Any",
              limitIndex: null,
              categoryId: "",
              taxTreatment: "",
              taxFormCopy: "  ",
              matchTransfersIn: true,
            },
          ],
        }),
      );
      expect(validateSync(dto)).toEqual([]);
      expect(dto.kinds?.[0]).toMatchObject({
        categoryId: null,
        taxTreatment: null,
        taxFormCopy: null,
      });
    });
  });

  describe("year DTO", () => {
    it("accepts a number, a numeric string, null or a blank as the figure", () => {
      for (const [amount, expected] of [
        [32490, 32490],
        ["32490.50", 32490.5],
        [null, null],
        ["", null],
      ] as const) {
        const dto = plainToInstance(PutRetirementPlanYearDto, {
          deadline: null,
          limits: [{ limitId: LIMIT, amount }],
        });
        expect(validateSync(dto)).toEqual([]);
        expect(dto.limits[0].amount).toBe(expected);
      }
    });

    it("accepts a body with no deadline, which leaves the stored one alone", () => {
      const dto = plainToInstance(PutRetirementPlanYearDto, { limits: [] });
      expect(validateSync(dto)).toEqual([]);
      expect(dto.deadline).toBeUndefined();
    });

    it("refuses a negative, non-numeric or too-precise figure, and a bad deadline", () => {
      for (const body of [
        { deadline: null, limits: [{ limitId: LIMIT, amount: -1 }] },
        { deadline: null, limits: [{ limitId: LIMIT, amount: "abc" }] },
        { deadline: null, limits: [{ limitId: LIMIT, amount: " " }] },
        { deadline: null, limits: [{ limitId: LIMIT, amount: 1e-9 }] },
        { deadline: null, limits: [{ limitId: LIMIT, amount: 1e13 }] },
        { deadline: null, limits: [{ limitId: "nope", amount: 1 }] },
        { deadline: "2026-02-30", limits: [] },
        { deadline: null },
      ]) {
        expect(errorsOf(PutRetirementPlanYearDto, body).length).toBeGreaterThan(
          0,
        );
      }
    });
  });

  describe("GET /years", () => {
    it("takes the user id from the JWT", async () => {
      await controller.getYears(req);

      expect(service.getYears).toHaveBeenCalledWith(USER);
      expect(
        Reflect.getMetadata(
          PATH_METADATA,
          RetirementPlansController.prototype.getYears,
        ),
      ).toBe("years");
    });
  });

  describe("GET /summary", () => {
    it("takes the user id from the JWT and the year from the query", async () => {
      await controller.getSummaries(req, { taxYear: 2026 });
      await controller.getSummaries(req, {});

      expect(service.getSummaries).toHaveBeenNthCalledWith(1, USER, 2026);
      expect(service.getSummaries).toHaveBeenNthCalledWith(2, USER, undefined);
    });

    it("is declared before every :id route so it is not read as an id", () => {
      const proto = RetirementPlansController.prototype;
      const names = Object.getOwnPropertyNames(proto).filter(
        (n) => n !== "constructor",
      );
      const idRoutes = names.filter((n) =>
        String(Reflect.getMetadata(PATH_METADATA, proto[n])).includes(":id"),
      );
      expect(Reflect.getMetadata(PATH_METADATA, proto.getSummaries)).toBe(
        "summary",
      );
      for (const n of idRoutes) {
        expect(names.indexOf("getSummaries")).toBeLessThan(names.indexOf(n));
      }
    });

    const query = (value: Record<string, unknown>) =>
      errorsOf(RetirementPlanSummaryQueryDto, value);

    it("accepts an absent, empty or whole-number taxYear from 1900 to 2100", () => {
      for (const taxYear of [undefined, "", "1900", "2026", "2100"]) {
        expect(query(taxYear === undefined ? {} : { taxYear })).toEqual([]);
      }
    });

    it("rejects a repeated key, a fraction, text and an out-of-range year", () => {
      for (const taxYear of [
        ["2025", "2026"],
        "2026.5",
        "abc",
        "2e3",
        "0x7EA",
        " 2026 ",
        "1899",
        "2101",
      ]) {
        expect(query({ taxYear })).not.toEqual([]);
      }
    });

    it("rejects an unknown query key", () => {
      expect(query({ year: "2026" })).not.toEqual([]);
    });
  });
});

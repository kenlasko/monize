import { INestApplication } from "@nestjs/common";
import { AuthGuard } from "@nestjs/passport";
import { Test } from "@nestjs/testing";
import request from "supertest";
import { createGlobalValidationPipe } from "../common/pipes/global-validation.pipe";
import { CrossOwnerAccessService } from "../delegation/cross-owner-access.service";
import { DelegationService } from "../delegation/delegation.service";
import { DelegateTransferMaskInterceptor } from "../delegation/interceptors/delegate-transfer-mask.interceptor";
import { JointAccountsService } from "../delegation/joint-accounts.service";
import { JointRegisterService } from "./joint-register.service";
import type { RegisterTotalsFilters } from "./register-row-narrowing";
import { TransactionBulkCreateService } from "./transaction-bulk-create.service";
import { TransactionConversionService } from "./transaction-conversion.service";
import { TransactionsController } from "./transactions.controller";
import { TransactionsService } from "./transactions.service";

const USER = "11111111-1111-4111-8111-111111111111";

/**
 * The register's filters over HTTP, through the global `ValidationPipe` and
 * each parameter's own pipe, which calling a handler directly skips: the list,
 * its export and the totals drawn beside it read one query string alike.
 */
describe("the register's filters over HTTP", () => {
  let app: INestApplication;
  const service: Pick<
    jest.Mocked<TransactionsService>,
    | "findAll"
    | "findRegisterExportRows"
    | "getSummary"
    | "getGroupedTotals"
    | "getTagKeyBreakdown"
    | "getMonthlyTotals"
  > = {
    findAll: jest.fn(),
    findRegisterExportRows: jest.fn(),
    getSummary: jest.fn(),
    getGroupedTotals: jest.fn(),
    getTagKeyBreakdown: jest.fn(),
    getMonthlyTotals: jest.fn(),
  };

  beforeAll(async () => {
    const moduleRef = await Test.createTestingModule({
      controllers: [TransactionsController],
      providers: [
        DelegateTransferMaskInterceptor,
        { provide: TransactionsService, useValue: service },
        { provide: DelegationService, useValue: {} },
        {
          provide: JointAccountsService,
          useValue: { jointAccountIdSetFor: async () => new Set<string>() },
        },
        {
          provide: CrossOwnerAccessService,
          useValue: { readableAccountIdSetFor: async () => new Set<string>() },
        },
        { provide: JointRegisterService, useValue: {} },
        { provide: TransactionBulkCreateService, useValue: {} },
        { provide: TransactionConversionService, useValue: {} },
      ],
    })
      .overrideGuard(AuthGuard("jwt"))
      .useValue({ canActivate: () => true })
      .compile();
    app = moduleRef.createNestApplication();
    app.use(
      (req: { user?: { id: string } }, _res: unknown, next: () => void) => {
        req.user = { id: USER };
        next();
      },
    );
    app.useGlobalPipes(createGlobalValidationPipe());
    await app.init();
  });

  afterAll(async () => {
    await app.close();
  });

  beforeEach(() => {
    for (const method of Object.values(service)) method.mockReset();
    service.findAll.mockResolvedValue({ data: [] } as never);
    service.findRegisterExportRows.mockResolvedValue([]);
    service.getSummary.mockResolvedValue({} as never);
    service.getGroupedTotals.mockResolvedValue([]);
    service.getTagKeyBreakdown.mockResolvedValue([]);
    service.getMonthlyTotals.mockResolvedValue([]);
  });

  /** The trailing options object the service was last called with. */
  const lastArg = (method: {
    mock: { lastCall?: readonly unknown[] };
  }): unknown => {
    const args = method.mock.lastCall ?? [];
    return args[args.length - 1];
  };

  /** What each totals route handed its service, named as the options are. */
  const TOTALS: ReadonlyArray<
    readonly [
      path: string,
      query: Record<string, string>,
      sent: () => RegisterTotalsFilters,
    ]
  > = [
    ["summary", {}, () => lastArg(service.getSummary) as never],
    ["monthly-totals", {}, () => lastArg(service.getMonthlyTotals) as never],
    [
      "grouped-totals",
      { groupBy: "category" },
      () => service.getGroupedTotals.mock.lastCall?.[1] as never,
    ],
    [
      "tag-key-breakdown",
      { key: "country" },
      () => service.getTagKeyBreakdown.mock.lastCall?.[2] as never,
    ],
  ];

  /** The list and its export, which take the same filters. */
  const REGISTER: ReadonlyArray<
    readonly [path: string, query: Record<string, string>, sent: () => unknown]
  > = [
    ["", {}, () => lastArg(service.findAll)],
    ["export", {}, () => service.findRegisterExportRows.mock.lastCall?.[1]],
  ];

  const get = (path: string, query: Record<string, string | string[]>) =>
    request(app.getHttpServer()).get(`/transactions/${path}`).query(query);

  describe.each([...REGISTER, ...TOTALS])(
    "amountDirection on /transactions/%s",
    (path, base, sent) => {
      it.each(["any", "in", "out"])("passes %s on", async (direction) => {
        await get(path, { ...base, amountDirection: direction }).expect(200);
        expect(sent()).toMatchObject({ amountDirection: direction });
      });

      it("passes none on when it is left out, so the bounds stay signed", async () => {
        await get(path, { ...base, amountFrom: "-30" }).expect(200);
        expect(sent()).toMatchObject({ amountDirection: undefined });
      });

      it.each([
        ["an unknown word", "both"],
        ["an empty value", ""],
        ["a repeated key", ["in", "out"]],
      ])("refuses %s with a 400", async (_label, amountDirection) => {
        const res = await get(path, { ...base, amountDirection }).expect(400);
        expect(res.body.message).toBe(
          'The value of "amountDirection" must be one of: any, in, out',
        );
        for (const method of Object.values(service)) {
          expect(method).not.toHaveBeenCalled();
        }
      });
    },
  );

  describe.each(TOTALS)(
    "the register's row filters on /transactions/%s",
    (path, base, sent) => {
      it("reads them with the register's own parsers", async () => {
        const query = {
          ...base,
          statuses: "cleared, RECONCILED",
          originalCurrencyCodes: "usd,EUR",
          hasAttachments: "true",
          tagKey: " trip ",
          tagKeyOp: "contains",
          tagKeyValue: " rome ",
        };
        await get(path, query).expect(200);
        await get("export", query).expect(200);

        const expected = {
          statuses: ["CLEARED", "RECONCILED"],
          originalCurrencyCodes: ["USD", "EUR"],
          hasAttachments: true,
          tagKeyFilter: { key: "trip", op: "contains", value: "rome" },
        };
        expect(sent()).toMatchObject(expected);
        expect(service.findRegisterExportRows.mock.lastCall?.[1]).toMatchObject(
          expected,
        );
      });

      it.each([
        ["true", true],
        ["false", false],
        [undefined, undefined],
      ])("reads hasAttachments=%s as %s", async (value, expected) => {
        await get(
          path,
          value === undefined
            ? { ...base }
            : { ...base, hasAttachments: value },
        ).expect(200);
        expect(sent().hasAttachments).toBe(expected);
      });

      it("sets none of them when none is sent", async () => {
        await get(path, { ...base }).expect(200);
        const filters = sent();
        expect(filters.statuses).toBeUndefined();
        expect(filters.originalCurrencyCodes).toBeUndefined();
        expect(filters.hasAttachments).toBeUndefined();
        expect(filters.tagKeyFilter).toBeUndefined();
      });

      it.each([
        ["a status it does not know", { statuses: "SETTLED" }],
        ["a currency that is no code", { originalCurrencyCodes: "EURO" }],
        ["a hasAttachments that is no boolean", { hasAttachments: "maybe" }],
        [
          "a tag-key condition it does not know",
          { tagKey: "trip", tagKeyOp: "startsWith" },
        ],
      ])("refuses %s", async (_label, query) => {
        await get(path, { ...base, ...query }).expect(400);
        for (const method of Object.values(service)) {
          expect(method).not.toHaveBeenCalled();
        }
      });
    },
  );

  describe("the tag-key breakdown's own key", () => {
    const sent = () => service.getTagKeyBreakdown.mock.lastCall?.[2];

    it("is the key a condition narrows on when no tagKey is sent", async () => {
      await get("tag-key-breakdown", {
        key: "country",
        tagKeyOp: "contains",
        tagKeyValue: "can",
      }).expect(200);
      expect(sent()?.tagKeyFilter).toEqual({
        key: "country",
        op: "contains",
        value: "can",
      });
    });

    it("gives way to the key the register filters on", async () => {
      await get("tag-key-breakdown", {
        key: "country",
        tagKey: "trip",
        tagKeyOp: "hasValue",
      }).expect(200);
      expect(service.getTagKeyBreakdown.mock.lastCall?.[1]).toBe("country");
      expect(sent()?.tagKeyFilter).toMatchObject({ key: "trip" });
    });
  });
});

import { of, lastValueFrom } from "rxjs";
import { DelegateScheduledTransferMaskInterceptor } from "./delegate-scheduled-transfer-mask.interceptor";

describe("DelegateScheduledTransferMaskInterceptor", () => {
  let interceptor: DelegateScheduledTransferMaskInterceptor;
  let delegationService: Record<string, jest.Mock>;

  const ctxFor = (user: unknown) =>
    ({
      getType: () => "http",
      switchToHttp: () => ({ getRequest: () => ({ user }) }),
    }) as never;
  const handlerOf = (body: unknown) => ({ handle: () => of(body) }) as never;

  beforeEach(() => {
    delegationService = { readableAccountIds: jest.fn() };
    interceptor = new DelegateScheduledTransferMaskInterceptor(
      delegationService as never,
    );
  });

  it("passes through for a non-http context", async () => {
    const out = await lastValueFrom(
      interceptor.intercept({ getType: () => "ws" } as never, handlerOf("x")),
    );
    expect(out).toBe("x");
  });

  it("passes through for a non-delegate request", async () => {
    const body = [{ id: "s1", isTransfer: true }];
    const out = await lastValueFrom(
      interceptor.intercept(ctxFor({ isActing: false }), handlerOf(body)),
    );
    expect(out).toBe(body);
    expect(delegationService.readableAccountIds).not.toHaveBeenCalled();
  });

  it("masks a scheduled transfer counterpart the delegate cannot READ", async () => {
    delegationService.readableAccountIds.mockResolvedValue(["a1"]);
    const body = {
      data: [
        {
          id: "s1",
          isTransfer: true,
          transferAccountId: "a2",
          transferAccount: { id: "a2", name: "Savings" },
          transferAccountName: "Savings",
          splits: [
            {
              isTransfer: true,
              transferAccountId: "a3",
              transferAccount: { id: "a3", name: "Brokerage" },
            },
          ],
        },
      ],
    };
    await lastValueFrom(
      interceptor.intercept(
        ctxFor({ isActing: true, delegationId: "g1" }),
        handlerOf(body),
      ),
    );
    expect(body.data[0].transferAccount).toEqual({
      id: "a2",
      name: "Hidden account",
    });
    expect(body.data[0].transferAccountName).toBe("Hidden account");
    expect(body.data[0].splits[0].transferAccount).toEqual({
      id: "a3",
      name: "Hidden account",
    });
  });

  it("drops what a hidden account is stated to receive, on an override's lines too", async () => {
    delegationService.readableAccountIds.mockResolvedValue(["a1", "a4"]);
    const figure = {
      transferTargetAmount: 28.75,
      transferTargetFromCurrency: "CAD",
      transferTargetToCurrency: "USD",
    };
    const body = {
      id: "s1",
      accountId: "a1",
      nextOverride: {
        id: "o1",
        splits: [{ transferAccountId: "a3", amount: -40, ...figure }],
      },
      overrides: [
        {
          id: "o2",
          splits: [
            { transferAccountId: "a3", amount: -40, ...figure },
            // A counterpart the delegate can read keeps its figure.
            { transferAccountId: "a4", amount: -40, ...figure },
          ],
        },
      ],
    };
    await lastValueFrom(
      interceptor.intercept(
        ctxFor({ isActing: true, delegationId: "g1" }),
        handlerOf(body),
      ),
    );
    expect(body.nextOverride.splits[0]).toEqual({
      transferAccountId: "a3",
      amount: -40,
    });
    expect(body.overrides[0].splits).toEqual([
      { transferAccountId: "a3", amount: -40 },
      { transferAccountId: "a4", amount: -40, ...figure },
    ]);
  });

  it("leaves a readable counterpart untouched", async () => {
    delegationService.readableAccountIds.mockResolvedValue(["a1", "a2"]);
    const body = [
      {
        id: "s1",
        isTransfer: true,
        transferAccountId: "a2",
        transferAccount: { id: "a2", name: "Savings" },
      },
    ];
    await lastValueFrom(
      interceptor.intercept(
        ctxFor({ isActing: true, delegationId: "g1" }),
        handlerOf(body),
      ),
    );
    expect(body[0].transferAccount).toEqual({ id: "a2", name: "Savings" });
  });

  it("masks the source side when the delegate only holds the recipient", async () => {
    delegationService.readableAccountIds.mockResolvedValue(["a2"]);
    const body = [
      {
        id: "s1",
        isTransfer: true,
        accountId: "a1",
        account: { id: "a1", name: "Chequing" },
        accountName: "Chequing",
        transferAccountId: "a2",
        transferAccount: { id: "a2", name: "Savings" },
      },
    ];
    await lastValueFrom(
      interceptor.intercept(
        ctxFor({ isActing: true, delegationId: "g1" }),
        handlerOf(body),
      ),
    );
    expect(body[0].account).toEqual({ id: "a1", name: "Hidden account" });
    expect(body[0].accountName).toBe("Hidden account");
    // The recipient side is readable, so it stays intact.
    expect(body[0].transferAccount).toEqual({ id: "a2", name: "Savings" });
  });

  it("masks a single (non-array) scheduled object", async () => {
    delegationService.readableAccountIds.mockResolvedValue([]);
    const body = {
      id: "s1",
      isTransfer: true,
      transferAccountId: "a2",
      transferAccount: { id: "a2", name: "Savings" },
    };
    await lastValueFrom(
      interceptor.intercept(
        ctxFor({ isActing: true, delegationId: "g1" }),
        handlerOf(body),
      ),
    );
    expect(body.transferAccount).toEqual({
      id: "a2",
      name: "Hidden account",
    });
  });
});

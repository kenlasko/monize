import { requestContextStorage } from "../common/request-context";
import {
  missingLinkedHalves,
  openableByReader,
  resolveInvestmentScopeAccountIds,
} from "./investment-scope.util";

/**
 * INV-DELEGATION-002: a linked half joins a scope only when the reader may
 * open it. The surfaces that widen through here are held end to end by
 * test/integration/delegate-linked-half.integration.spec.ts.
 */
describe("investment scope and the reader's accounts", () => {
  const OWNER = "11111111-1111-4111-8111-111111111111";
  const DELEGATE = "22222222-2222-4222-8222-222222222222";

  const asOwner = <T>(fn: () => T): T =>
    requestContextStorage.run({ userId: OWNER, realUserId: OWNER }, fn);
  const asDelegate = <T>(readableAccountIds: string[], fn: () => T): T =>
    requestContextStorage.run(
      { userId: OWNER, realUserId: DELEGATE, readableAccountIds },
      fn,
    );

  const brokerage = { id: "brokerage", linkedAccountId: "cash" };
  const cash = { id: "cash", linkedAccountId: "brokerage" };

  describe("openableByReader", () => {
    it("leaves an owner's ids, and those of a read with no context, alone", () => {
      expect(asOwner(() => openableByReader(["a", "b"]))).toEqual(["a", "b"]);
      expect(openableByReader(["a", "b"])).toEqual(["a", "b"]);
    });

    it("keeps only the accounts a delegate may read, and none without a grant", () => {
      expect(asDelegate(["b"], () => openableByReader(["a", "b"]))).toEqual([
        "b",
      ]);
      expect(asDelegate([], () => openableByReader(["a", "b"]))).toEqual([]);
    });
  });

  describe("missingLinkedHalves", () => {
    it("names the half an owner's request left out", () => {
      expect(asOwner(() => missingLinkedHalves([brokerage]))).toEqual(["cash"]);
      expect(asOwner(() => missingLinkedHalves([cash]))).toEqual(["brokerage"]);
    });

    it("names nothing when both halves are there, or there is no pair", () => {
      expect(asOwner(() => missingLinkedHalves([brokerage, cash]))).toEqual([]);
      expect(
        asOwner(() =>
          missingLinkedHalves([{ id: "a", linkedAccountId: null }]),
        ),
      ).toEqual([]);
    });

    it("names the other half for a delegate only when they may read it", () => {
      expect(
        asDelegate(["brokerage"], () => missingLinkedHalves([brokerage])),
      ).toEqual([]);
      expect(
        asDelegate(["brokerage", "cash"], () =>
          missingLinkedHalves([brokerage]),
        ),
      ).toEqual(["cash"]);
    });
  });

  describe("resolveInvestmentScopeAccountIds", () => {
    // What the statement answers for either half: the whole pair.
    const query = jest.fn(async () => [{ id: "brokerage" }, { id: "cash" }]);

    it("answers the pair for an owner", async () => {
      await expect(
        asOwner(() =>
          resolveInvestmentScopeAccountIds(query, OWNER, ["brokerage"]),
        ),
      ).resolves.toEqual(["brokerage", "cash"]);
    });

    it.each(["brokerage", "cash"])(
      "answers %s alone for a delegate granted only that half",
      async (half) => {
        await expect(
          asDelegate([half], () =>
            resolveInvestmentScopeAccountIds(query, OWNER, [half]),
          ),
        ).resolves.toEqual([half]);
      },
    );
  });
});

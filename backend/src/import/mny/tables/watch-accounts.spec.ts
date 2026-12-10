import { mnyAccount, mnyTransaction } from "../__fixtures__/mny-row-builders";
import { MNY_ACCOUNT_TYPE } from "../model/mny-model";
import { MnyLot } from "../model/mny-rows";
import { fakeMnyDatabase } from "../__fixtures__/fake-mny-database";
import { readMnyTables } from "./read-mny-tables";
import { recogniseUnflaggedWatchAccounts } from "./watch-accounts";

const lot = (account: number): MnyLot => ({
  handle: 1,
  account,
  security: 1,
  quantity: 1,
  buyTransaction: 1,
  sellTransaction: null,
  boughtOn: null,
  soldOn: null,
});

describe("recogniseUnflaggedWatchAccounts", () => {
  // German Money 2000 (issue #2975): `Anlagefavoriten`, an investment account
  // with no companion and nothing in it, and fWatch false on every row.
  const favourites = mnyAccount({
    handle: 1,
    type: MNY_ACCOUNT_TYPE.INVESTMENT,
    name: "Anlagefavoriten",
  });
  const chequing = mnyAccount({ handle: 2, name: "Test Girokonto" });
  const watchOf = (accounts: ReturnType<typeof mnyAccount>[]) =>
    accounts.map((account) => [account.handle, account.watch]);

  it("flags an empty companion-less investment account when the file flags none", () => {
    expect(
      watchOf(
        recogniseUnflaggedWatchAccounts(
          [favourites, chequing],
          [mnyTransaction({ handle: 1, account: 2 })],
          [],
        ),
      ),
    ).toEqual([
      [1, true],
      [2, false],
    ]);
  });

  it("trusts the file when it flags a watch account itself", () => {
    const flagged = mnyAccount({ handle: 3, watch: true });

    expect(
      watchOf(recogniseUnflaggedWatchAccounts([favourites, flagged], [], [])),
    ).toEqual([
      [1, false],
      [3, true],
    ]);
  });

  describe("leaves it alone when", () => {
    const isWatch = (
      accounts: ReturnType<typeof mnyAccount>[],
      transactions: ReturnType<typeof mnyTransaction>[] = [],
      lots: MnyLot[] = [],
    ) => recogniseUnflaggedWatchAccounts(accounts, transactions, lots)[0].watch;

    it("it has a cash companion", () => {
      expect(isWatch([{ ...favourites, relatedAccount: 9 }])).toBe(false);
    });

    it("another account names it as its companion", () => {
      expect(
        isWatch([favourites, mnyAccount({ handle: 9, relatedAccount: 1 })]),
      ).toBe(false);
    });

    it("it has an opening balance", () => {
      expect(isWatch([{ ...favourites, openingBalance: 100 }])).toBe(false);
    });

    it("a transaction sits in it", () => {
      expect(isWatch([favourites], [mnyTransaction({ account: 1 })])).toBe(
        false,
      );
    });

    it("a lot sits in it", () => {
      expect(isWatch([favourites], [], [lot(1)])).toBe(false);
    });

    it("it is not an investment account", () => {
      expect(isWatch([{ ...favourites, type: 0 }])).toBe(false);
    });
  });
});

describe("readMnyTables", () => {
  it("reads Money 2000's unflagged watch account as a watch account", () => {
    const { reference } = readMnyTables(
      fakeMnyDatabase({
        ACCT: {
          columns: ["hacct", "at", "szFull", "fWatch", "amtOpen"],
          rows: [
            {
              hacct: 1,
              at: 5,
              szFull: "Anlagefavoriten",
              fWatch: false,
              amtOpen: "0",
            },
            {
              hacct: 2,
              at: 0,
              szFull: "Test Girokonto",
              fWatch: false,
              amtOpen: "10000",
            },
          ],
        },
      }),
    );

    expect(
      reference.accounts.map((account) => [account.name, account.watch]),
    ).toEqual([
      ["Anlagefavoriten", true],
      ["Test Girokonto", false],
    ]);
  });
});

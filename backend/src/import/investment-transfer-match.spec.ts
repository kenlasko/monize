import {
  filePairsOf,
  indexInvestmentTransfers,
  InvestmentTransferIndex,
  ownSideOf,
  planTransfer,
  RecordedLeg,
} from "./investment-transfer-match";

/** Matching a cash transfer's two sides across currencies (issue #3302). */
describe("investment transfer matching", () => {
  const accountMap = new Map<string, string | null>([
    ["CAD acct", "cad"],
    ["USD acct", "usd"],
    ["Unmapped", null],
  ]);
  const xout = (amount: number, over: object = {}) => ({
    action: "XOut",
    date: "2024-02-12",
    amount,
    isTransfer: true,
    transferAccount: "USD acct",
    ...over,
  });
  const xin = (amount: number, over: object = {}) => ({
    ...xout(amount),
    action: "XIn",
    transferAccount: "CAD acct",
    ...over,
  });
  const indexOf = (out: object[], incoming: object[]) =>
    indexInvestmentTransfers(
      [
        { cashAccountId: "cad", rows: out },
        { cashAccountId: "usd", rows: incoming },
      ],
      accountMap,
    );

  const estimate = (
    id: string,
    amount: number,
    otherAmount: number | null = null,
  ): RecordedLeg => ({
    id,
    amount,
    otherAmount,
    provisional: true,
    otherProvisional: false,
    isVoid: false,
  });
  const stated = (
    id: string,
    amount: number,
    otherAmount: number | null = null,
  ): RecordedLeg => ({
    ...estimate(id, amount, otherAmount),
    provisional: false,
  });

  /** The plan of every row of one side, in short form. */
  const plansFor = async (
    index: InvestmentTransferIndex,
    rows: object[],
    otherAccountId: string,
    legs: RecordedLeg[] = [],
    rate: number | null = 0.75,
  ): Promise<string[]> => {
    const plans: string[] = [];
    for (const row of rows) {
      const transfer = index.byRow.get(row);
      if (!transfer) throw new Error("row not indexed");
      const pairs = await filePairsOf(
        index,
        transfer,
        otherAccountId,
        async () => rate,
      );
      const plan = planTransfer(
        transfer,
        ownSideOf(index, transfer, otherAccountId),
        pairs,
        legs,
      );
      plans.push(
        plan.kind === "confirm"
          ? `confirm ${plan.leg.id}`
          : plan.kind === "pair"
            ? `pair ${plan.partner.amount}`
            : plan.kind,
      );
    }
    return plans;
  };

  describe("indexInvestmentTransfers", () => {
    it("signs each amount as its own account holds it", () => {
      const rows = [
        xout(100),
        { ...xout(100), action: "WithdrwX" },
        { ...xout(-100), action: "Cash" },
        { ...xout(-100), action: "XIn" },
      ];
      const index = indexOf(rows, []);
      expect(rows.map((row) => index.byRow.get(row)?.amount)).toEqual([
        -100, -100, -100, -100,
      ]);
      expect(index.groups.size).toBe(1);
    });

    it("pairs a negative XOut, money arriving, with the XOut that sends it", async () => {
      const paid = xout(100);
      const received = { ...xin(-135), action: "XOut" };
      const index = indexOf([paid], [received]);
      expect(index.byRow.get(received)?.amount).toBe(135);
      expect(await plansFor(index, [paid], "usd")).toEqual(["pair 135"]);
      expect(await plansFor(index, [received], "cad")).toEqual(["pair -100"]);
    });

    it.each([
      ["a zero amount", xout(0)],
      ["no transfer account", xout(100, { isTransfer: false })],
      ["an unmapped account", xout(100, { transferAccount: "Unmapped" })],
      ["an unknown account", xout(100, { transferAccount: "Nowhere" })],
      ["its own account", xout(100, { transferAccount: "CAD acct" })],
      ["a trade", xout(100, { action: "BuyX" })],
    ])("leaves out a row with %s", (_label, row) => {
      expect(indexOf([row], []).byRow.size).toBe(0);
    });

    it("finds the account whatever the case of its name", () => {
      const row = xout(100, { transferAccount: "usd ACCT" });
      expect(indexOf([row], []).byRow.has(row)).toBe(true);
    });
  });

  describe("the file states both sides", () => {
    it("pairs a unique transfer without asking for a rate", async () => {
      const out = xout(100);
      const incoming = xin(73);
      const index = indexOf([out], [incoming]);
      const rateOf = jest.fn();
      const transfer = index.byRow.get(out)!;
      const pairs = await filePairsOf(index, transfer, "usd", rateOf);
      expect(rateOf).not.toHaveBeenCalled();
      expect(pairs.partnerOf.get(transfer)?.row).toBe(incoming);
      expect(await plansFor(index, [out], "usd")).toEqual(["pair 73"]);
    });

    it("pairs different amounts only where the rate leaves one choice", async () => {
      const out = [xout(100), xout(200)];
      const incoming = [xin(146), xin(73)];
      const index = indexOf(out, incoming);
      expect(await plansFor(index, out, "usd")).toEqual([
        "pair 73",
        "pair 146",
      ]);
      expect(await plansFor(index, incoming, "cad")).toEqual([
        "pair -200",
        "pair -100",
      ]);
    });

    it("pairs a live row with the live row of the other side", async () => {
      const out = [xout(100)];
      const incoming = [xin(73, { void: true }), xin(73)];
      const index = indexOf(out, incoming);
      const pairs = await filePairsOf(
        index,
        index.byRow.get(out[0])!,
        "usd",
        async () => null,
      );
      expect(pairs.partnerOf.get(index.byRow.get(out[0])!)?.row).toBe(
        incoming[1],
      );
    });

    it.each([
      ["two equal payments received differently", [100, 100], [73, 74], 2],
      ["different payments received equally", [100, 102], [73, 73], 2],
      ["one more equal payment than receipts", [100, 100, 100], [73, 74], 2],
      ["fewer equal payments than receipts", [100, 100], [73, 74, 74.5], 0],
      ["two amounts on each side", [100, 102], [73, 74], 0],
    ])(
      "pairs only what every pairing writes alike: %s",
      async (_label, paid, received, paired) => {
        const out = paid.map((amount) => xout(amount));
        const index = indexOf(
          out,
          received.map((amount) => xin(amount)),
        );
        const { partnerOf } = await filePairsOf(
          index,
          index.byRow.get(out[0])!,
          "usd",
          async () => 0.75,
        );
        expect(partnerOf.size).toBe(paired * 2);
        expect(new Set(partnerOf.values()).size).toBe(paired * 2);
      },
    );

    it("does not take another row's recorded transfer when equal rows have different partners", async () => {
      // Only the second payment was written: the first is still to be.
      const out = [xout(100), xout(100)];
      const index = indexOf(out, [xin(73), xin(74)]);
      expect(
        await plansFor(index, out, "usd", [stated("second", -100, 74)]),
      ).toEqual(["pair 73", "recorded"]);
    });

    it("asks for the rate once for the whole group", async () => {
      const out = [xout(100), xout(200)];
      const index = indexOf(out, [xin(73), xin(146)]);
      const rateOf = jest.fn().mockResolvedValue(0.75);
      for (const row of out) {
        await filePairsOf(index, index.byRow.get(row)!, "usd", rateOf);
      }
      expect(rateOf).toHaveBeenCalledTimes(1);
    });

    it.each([
      ["more than one amount fits", [100, 102], [73, 74], 0.75],
      ["there is no rate", [100, 200], [73, 146], null],
      ["nothing left fits", [100, 200], [73, 120], 0.75],
    ])(
      "pairs no row that is in doubt because %s",
      async (_label, paid, received, rate) => {
        const out = paid.map((amount) => xout(amount));
        const index = indexOf(
          out,
          received.map((amount) => xin(amount)),
        );
        const pairs = await filePairsOf(
          index,
          index.byRow.get(out[1])!,
          "usd",
          async () => rate,
        );
        expect(pairs.contested).toBe(true);
        expect(pairs.partnerOf.has(index.byRow.get(out[1])!)).toBe(false);
      },
    );

    it("does not take a different date, or money going the other way, for the other side", async () => {
      const out = xout(100);
      const index = indexOf([out], [xin(73, { date: "2024-02-13" }), xin(-73)]);
      expect(await plansFor(index, [out], "usd")).toEqual(["estimate"]);
    });

    it("leaves the surplus of identical rows without a partner", async () => {
      const out = [xout(100), xout(100)];
      const index = indexOf(out, [xin(73)]);
      expect(await plansFor(index, out, "usd")).toEqual([
        "pair 73",
        "estimate",
      ]);
    });

    it("confirms the estimate linked to the partner's exact amount, not a nearer one", async () => {
      const incoming = [xin(73)];
      const index = indexOf([xout(100)], incoming);
      expect(
        await plansFor(index, incoming, "cad", [
          estimate("near", 73.1, -97),
          estimate("partner", 75, -100),
        ]),
      ).toEqual(["confirm partner"]);
    });

    it("refuses a row whose transfer is recorded at another stated amount", async () => {
      const incoming = [xin(73)];
      const index = indexOf([xout(100)], incoming);
      expect(
        await plansFor(index, incoming, "cad", [stated("typed", 75, -100)]),
      ).toEqual(["unmatched"]);
    });
  });

  describe("the ledger holds the other side", () => {
    const alone = (rows: object[]) => indexOf([], rows);

    it("confirms a lone estimate however far the rate was off", async () => {
      const row = xin(40);
      expect(
        await plansFor(alone([row]), [row], "cad", [estimate("a", 75)]),
      ).toEqual(["confirm a"]);
    });

    it("does not count an estimate as the recorded row, even an equal one", async () => {
      const row = xin(75);
      expect(
        await plansFor(alone([row]), [row], "cad", [estimate("a", 75)]),
      ).toEqual(["confirm a"]);
    });

    it("gives identical rows one recorded leg each, then estimates, then none", async () => {
      const rows = [xin(73), xin(73), xin(73)];
      expect(
        await plansFor(alone(rows), rows, "cad", [
          stated("a", 73),
          estimate("b", 75),
        ]),
      ).toEqual(["recorded", "confirm b", "estimate"]);
    });

    it("matches live rows and legs before void ones, whatever their order", async () => {
      const rows = [xin(73, { void: true }), xin(73)];
      expect(
        await plansFor(alone(rows), rows, "cad", [estimate("a", 75)]),
      ).toEqual(["estimate", "confirm a"]);
      expect(
        await plansFor(alone(rows), rows, "cad", [
          { ...estimate("voided", 75), isVoid: true },
          estimate("live", 75),
        ]),
      ).toEqual(["confirm voided", "confirm live"]);
    });

    it("takes a void row's own leg for the void row, and a voided transfer for a live row", async () => {
      const voided = { ...stated("voided", 73), isVoid: true };
      const rows = [xin(73, { void: true }), xin(73)];
      expect(
        await plansFor(alone(rows), rows, "cad", [voided, estimate("a", 75)]),
      ).toEqual(["recorded", "confirm a"]);
      const live = xin(73);
      expect(await plansFor(alone([live]), [live], "cad", [voided])).toEqual([
        "recorded",
      ]);
    });

    it("answers for the whole side, so a later row that fits keeps its estimate", async () => {
      const rows = [xin(500), xin(73)];
      expect(
        await plansFor(alone(rows), rows, "cad", [estimate("a", 75)]),
      ).toEqual(["estimate", "confirm a"]);
    });

    it("refuses a row that fits none of the estimates still open", async () => {
      const row = xin(120);
      expect(
        await plansFor(alone([row]), [row], "cad", [
          estimate("a", 75),
          estimate("b", 150),
        ]),
      ).toEqual(["unmatched"]);
    });

    it("refuses a row that fits several", async () => {
      const row = xin(73);
      expect(
        await plansFor(alone([row]), [row], "cad", [
          estimate("a", 75),
          estimate("b", 76.5),
        ]),
      ).toEqual(["unmatched"]);
    });

    it.each([
      ["is near a confirmed amount no row states", 73, false, "unmatched"],
      ["is far from it", 60, false, "estimate"],
      ["is near one this account's own file stated", 73, true, "estimate"],
    ])(
      "answers for a row that %s",
      async (_label, amount, otherProvisional, plan) => {
        const row = xin(amount);
        expect(
          await plansFor(alone([row]), [row], "cad", [
            { ...stated("confirmed", 75), otherProvisional },
          ]),
        ).toEqual([plan]);
      },
    );

    it("does not refuse a row for a confirmed amount another row states", async () => {
      const rows = [xin(75), xin(73)];
      expect(
        await plansFor(alone(rows), rows, "cad", [stated("a", 75)]),
      ).toEqual(["recorded", "estimate"]);
    });

    it("takes an estimate of exactly the row's amount before a merely close one", async () => {
      const rows = [xin(76.5), xin(75)];
      expect(
        await plansFor(alone(rows), rows, "cad", [
          estimate("a", 75),
          estimate("b", 76.5),
        ]),
      ).toEqual(["confirm b", "confirm a"]);
    });

    /** Every order of `items`. */
    const ordersOf = <T>(items: readonly T[]): T[][] =>
      items.length < 2
        ? [[...items]]
        : items.flatMap((item, i) =>
            ordersOf([...items.slice(0, i), ...items.slice(i + 1)]).map(
              (rest) => [item, ...rest],
            ),
          );

    it.each([
      ["equal estimates", [73, 74], [75, 75], [73, 74]],
      [
        "another transfer beside them",
        [73, 74, 146],
        [75, 75, 150],
        [73, 74, 146],
      ],
      ["a surplus estimate", [73, 74], [75, 75, 75], [73, 74]],
      ["too few estimates", [73, 74, 74.5], [75, 75], []],
      ["one group in doubt", [73, 74, 146], [75, 76.5, 150], [146]],
    ])(
      "confirms the same rows in whatever order they are written: %s",
      async (_label, amounts, estimated, expected) => {
        for (const order of ordersOf(amounts)) {
          const rows = order.map((amount) => xin(amount));
          let legs = estimated.map((amount, i) => estimate(`e${i}`, amount));
          const done: number[] = [];
          for (const row of rows) {
            const [plan] = await plansFor(alone(rows), [row], "cad", legs);
            if (!plan.startsWith("confirm ")) continue;
            const id = plan.slice("confirm ".length);
            legs = legs.map((leg) =>
              leg.id === id ? stated(id, row.amount) : leg,
            );
            done.push(row.amount);
          }
          expect(done.sort((a, b) => a - b)).toEqual(expected);
        }
      },
    );

    it("gives the same answer once the rows before it are written", async () => {
      // 73 was confirmed first; 120 must not then take the last estimate for
      // being the only one left.
      const rows = [xin(73), xin(120)];
      expect(
        await plansFor(alone(rows), rows, "cad", [
          stated("a", 73),
          estimate("b", 150),
        ]),
      ).toEqual(["recorded", "unmatched"]);
    });

    it.each([
      [82.5, "confirm a"],
      [82.6, "unmatched"],
      [68.2, "confirm a"],
      [68.1, "unmatched"],
    ])("fits %d to an estimate of 75 within a tenth", async (amount, plan) => {
      const row = xin(amount);
      expect(
        await plansFor(alone([row]), [row], "cad", [
          estimate("a", 75),
          estimate("far", 1000),
        ]),
      ).toEqual([plan]);
    });

    it("keeps an account listed in two blocks from importing its rows twice", async () => {
      const row = xin(73);
      const repeat = xin(73);
      const index = indexInvestmentTransfers(
        [
          { cashAccountId: "usd", rows: [row] },
          { cashAccountId: "usd", rows: [repeat] },
        ],
        accountMap,
      );
      expect(await plansFor(index, [repeat], "cad", [stated("a", 73)])).toEqual(
        ["recorded"],
      );
    });
  });
});

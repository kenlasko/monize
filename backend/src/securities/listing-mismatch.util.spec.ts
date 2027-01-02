import { DatedClose, isAnotherListing } from "./listing-mismatch.util";

const closes = (...rows: [string, number][]): DatedClose[] =>
  rows.map(([date, close]) => ({ date, close }));

describe("isAnotherListing", () => {
  const file = closes(
    ["2026-09-30", 5.94],
    ["2026-10-30", 5.99],
    ["2026-11-30", 6],
    ["2026-12-31", 6.01],
  );

  it("recognizes another company under the same symbol", () => {
    expect(
      isAnotherListing(
        file,
        closes(
          ["2026-09-30", 30],
          ["2026-10-30", 41],
          ["2026-11-30", 58.1],
          ["2026-12-31", 54.56],
        ),
      ),
    ).toBe(true);
  });

  it("recognizes one whose price is far below the file's", () => {
    expect(
      isAnotherListing(
        file,
        closes(
          ["2026-09-30", 0.5],
          ["2026-10-30", 0.7],
          ["2026-11-30", 0.6],
          ["2026-12-31", 0.9],
        ),
      ),
    ).toBe(true);
  });

  it("accepts the same instrument", () => {
    expect(isAnotherListing(file, file)).toBe(false);
  });

  it("accepts a split after the file's last price, one constant factor", () => {
    const split = file.map(({ date, close }) => ({ date, close: close / 4 }));

    expect(isAnotherListing(file, split)).toBe(false);
  });

  it("accepts a split inside the file's prices, which the newest agree with", () => {
    const beforeSplit = closes(
      ["2026-09-30", 24],
      ["2026-10-30", 24],
      ["2026-11-30", 6],
      ["2026-12-31", 6.01],
    );

    expect(isAnotherListing(beforeSplit, file)).toBe(false);
  });

  it("does not decide on fewer than three shared days", () => {
    expect(
      isAnotherListing(file, closes(["2026-11-30", 58.1], ["2026-12-31", 40])),
    ).toBe(false);
  });

  it("compares a weekend price with the last bar before it, not an old one", () => {
    const saturdays = closes(
      ["2026-10-31", 6],
      ["2026-11-28", 6],
      ["2026-12-26", 6],
    );

    expect(
      isAnotherListing(
        saturdays,
        closes(["2026-10-30", 30], ["2026-11-27", 45], ["2026-12-25", 60]),
      ),
    ).toBe(true);
    expect(
      isAnotherListing(
        saturdays,
        closes(["2026-10-01", 30], ["2026-11-01", 45], ["2026-12-01", 60]),
      ),
    ).toBe(false);
  });

  it("ignores prices that are not positive", () => {
    expect(
      isAnotherListing(
        closes(["2026-10-30", 0], ["2026-11-30", 6], ["2026-12-31", 6]),
        closes(["2026-10-30", 30], ["2026-11-30", 45], ["2026-12-31", 60]),
      ),
    ).toBe(false);
  });

  it("accepts two splits (one inside the file's prices and one after)", () => {
    // 7:1 split in June 2014 + 4:1 split in 2020 -> ratios 1/28 then 1/4.
    const unadjusted = closes(
      ["2014-03-31", 560],
      ["2014-04-30", 588],
      ["2014-05-30", 616],
      ["2014-07-31", 96],
      ["2014-08-29", 100],
      ["2014-09-30", 104],
    );
    const adjusted = closes(
      ["2014-03-31", 20],
      ["2014-04-30", 21],
      ["2014-05-30", 22],
      ["2014-07-31", 24],
      ["2014-08-29", 25],
      ["2014-09-30", 26],
    );

    expect(isAnotherListing(unadjusted, adjusted)).toBe(false);
  });

  it("tolerates a single noisy file price after a split", () => {
    const noisy = closes(
      ["2026-08-31", 100],
      ["2026-09-30", 100],
      ["2026-10-30", 112],
      ["2026-11-30", 100],
      ["2026-12-31", 100],
    );
    const split = closes(
      ["2026-08-31", 25],
      ["2026-09-30", 25],
      ["2026-10-30", 25],
      ["2026-11-30", 25],
      ["2026-12-31", 25],
    );

    expect(isAnotherListing(noisy, split)).toBe(false);
  });

  it("samples across months so daily prices still catch a wrong listing", () => {
    // 20 daily prices in Dec (nearly flat ratio ~9.1) + earlier months (ratios 7, 11).
    const dailyFile: DatedClose[] = [
      { date: "2026-09-30", close: 6 },
      { date: "2026-10-30", close: 6 },
      { date: "2026-11-30", close: 6 },
      ...Array.from({ length: 15 }, (_, i) => ({
        date: `2026-12-${String(i + 1).padStart(2, "0")}`,
        close: 6,
      })),
    ];
    const dailyBars: DatedClose[] = [
      { date: "2026-09-30", close: 42 },
      { date: "2026-10-30", close: 66 },
      { date: "2026-11-30", close: 54 },
      ...Array.from({ length: 15 }, (_, i) => ({
        date: `2026-12-${String(i + 1).padStart(2, "0")}`,
        close: 54.5,
      })),
    ];

    expect(isAnotherListing(dailyFile, dailyBars)).toBe(true);
  });
});

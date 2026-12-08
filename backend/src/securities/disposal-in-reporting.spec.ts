import { ReplayedDisposal, disposalInReporting } from "./disposal-in-reporting";

const disposal = (over: Partial<ReplayedDisposal> = {}): ReplayedDisposal => ({
  basisRelieved: 50,
  proceeds: 100,
  settledProceeds: 100,
  gap: null,
  realizedGain: 50,
  ...over,
});

describe("disposalInReporting (INV-REPORT-005)", () => {
  it("sends the proceeds, the basis and the gain unrounded", () => {
    // Rounded first, 100.00005 and 50.00001 read 100.0001 and 50.0000, a gain
    // of 50.0001; the page sums the exact 50.00004 and reads the sum once.
    const figures = disposalInReporting(
      disposal(),
      disposal({ proceeds: 100.00005, basisRelieved: 50.00001 }),
    );
    expect(figures).toEqual({
      proceeds: 100.00005,
      costBasis: 50.00001,
      realizedGain: 50.00004,
    });
  });

  it("leaves two sales' gains to add to their exact sum", () => {
    // Two gains of 1.00249 add to 2.00498, which reads 2.00; their four-place
    // readings (1.0025 each) add to 2.005, which read 2.01.
    const sale = disposalInReporting(
      disposal(),
      disposal({ proceeds: 2.00249, basisRelieved: 1 }),
    );
    expect(sale.realizedGain).toBe(1.00249);
  });

  it("keeps the proceeds and withholds the gain when the basis is unknown", () => {
    const figures = disposalInReporting(
      disposal({ gap: "unpriced_acquisition", realizedGain: null }),
      disposal({ proceeds: 100.00005 }),
    );
    expect(figures).toEqual({
      proceeds: 100.00005,
      costBasis: null,
      realizedGain: null,
    });
  });

  it("withholds every figure when the reporting replay has no rate", () => {
    expect(disposalInReporting(disposal(), undefined)).toEqual({
      proceeds: null,
      costBasis: null,
      realizedGain: null,
    });
  });
});

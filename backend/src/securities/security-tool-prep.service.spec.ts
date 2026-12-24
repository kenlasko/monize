import { BadRequestException } from "@nestjs/common";
import { SecurityToolPrepService } from "./security-tool-prep.service";

describe("SecurityToolPrepService", () => {
  let prep: SecurityToolPrepService;
  let securities: Record<string, jest.Mock>;
  const USER = "u1";

  const createPreview = {
    symbol: "AAPL",
    name: "Apple Inc.",
    securityType: "STOCK",
    exchange: "NASDAQ",
    currencyCode: "USD",
    isFavourite: false,
    quoteProvider: "yahoo" as const,
    msnInstrumentId: null,
  };

  beforeEach(() => {
    securities = {
      previewCreateSecurity: jest.fn(),
      previewUpdateSecurity: jest.fn(),
      previewDeleteSecurity: jest.fn(),
    };
    prep = new SecurityToolPrepService(securities as any);
  });

  it("prepares create rows, skipping lookup failures by index", async () => {
    securities.previewCreateSecurity
      .mockResolvedValueOnce(createPreview)
      .mockRejectedValueOnce(
        new BadRequestException('No security matches "X"'),
      );

    const result = await prep.prepareCreateSecurities(USER, [
      { query: "AAPL" },
      { query: "X" },
    ]);

    expect(result.okPreviews).toHaveLength(1);
    expect(result.okRows[0]).toMatchObject({
      symbol: "AAPL",
      name: "Apple Inc.",
    });
    expect(result.okIndex).toEqual([0]);
    expect(result.skipped).toEqual([
      { index: 1, reason: 'No security matches "X"' },
    ]);
    expect(result.previewRows[1]).toMatchObject({
      status: "error",
      symbol: "X",
    });
  });

  it("carries the lookup's ISIN into a create row, and names none without one", () => {
    expect(
      SecurityToolPrepService.createToBatchRow({
        ...createPreview,
        isin: "US0378331005",
      }).isin,
    ).toBe("US0378331005");
    expect(
      SecurityToolPrepService.createToBatchRow(createPreview),
    ).not.toHaveProperty("isin");
  });

  it("prepares update rows mapped to batch descriptors", async () => {
    securities.previewUpdateSecurity.mockResolvedValue({
      securityId: "sec-1",
      symbol: "AAPL",
      name: "Apple Inc.",
      securityType: "ETF",
      exchange: "NYSE",
      currencyCode: "USD",
      isFavourite: true,
    });

    const result = await prep.prepareUpdateSecurities(USER, [
      { query: "AAPL", isFavourite: true },
    ]);

    expect(result.okRows).toEqual([
      {
        securityId: "sec-1",
        securityType: "ETF",
        exchange: "NYSE",
        currencyCode: "USD",
        isFavourite: true,
      },
    ]);
    // An edit that does not name the active state never carries one.
    expect(result.okRows[0]).not.toHaveProperty("isActive");
    expect(result.previewRows[0]).not.toHaveProperty("isActive");
    expect(result.previewRows[0]).toMatchObject({
      status: "ok",
      symbol: "AAPL",
    });
  });

  it("carries a (de)activation into the batch row and the card row", async () => {
    securities.previewUpdateSecurity.mockResolvedValue({
      securityId: "sec-1",
      symbol: "OLD",
      name: "Old Fund",
      securityType: "MUTUAL_FUND",
      exchange: null,
      currencyCode: "CAD",
      isFavourite: false,
      isActive: false,
      countryWeightings: null,
      assetWeightings: null,
    });

    const result = await prep.prepareUpdateSecurities(USER, [
      { query: "OLD", isActive: false },
    ]);

    expect(securities.previewUpdateSecurity).toHaveBeenCalledWith(
      USER,
      expect.objectContaining({ query: "OLD", isActive: false }),
    );
    expect(result.okRows[0].isActive).toBe(false);
    expect(result.previewRows[0]).toMatchObject({
      status: "ok",
      symbol: "OLD",
      isActive: false,
    });
  });

  it("converts country weighting percentages to decimals before previewing", async () => {
    securities.previewUpdateSecurity.mockResolvedValue({
      securityId: "sec-1",
      symbol: "XEQT",
      name: "iShares Core Equity ETF",
      securityType: "ETF",
      exchange: "TSX",
      currencyCode: "CAD",
      isFavourite: false,
      countryWeightings: [
        { name: "United States", weight: 0.6 },
        { name: "Canada", weight: 0.25 },
      ],
    });

    const result = await prep.prepareUpdateSecurities(USER, [
      {
        query: "XEQT",
        countryWeightings: [
          { name: "United States", weight: 60 },
          { name: "Canada", weight: 25 },
        ],
      },
    ]);

    // Percentages are divided by 100 before reaching the service.
    expect(securities.previewUpdateSecurity).toHaveBeenCalledWith(USER, {
      query: "XEQT",
      securityType: undefined,
      exchange: undefined,
      currencyCode: undefined,
      isFavourite: undefined,
      countryWeightings: [
        { name: "United States", weight: 0.6 },
        { name: "Canada", weight: 0.25 },
      ],
    });
    // The resolved (decimal) weights flow into the batch row.
    expect(result.okRows[0].countryWeightings).toEqual([
      { name: "United States", weight: 0.6 },
      { name: "Canada", weight: 0.25 },
    ]);
  });

  it("converts asset weighting percentages to decimals before previewing", async () => {
    securities.previewUpdateSecurity.mockResolvedValue({
      securityId: "sec-1",
      symbol: "VBAL",
      name: "Vanguard Balanced ETF",
      securityType: "ETF",
      exchange: "TSX",
      currencyCode: "CAD",
      isFavourite: false,
      countryWeightings: null,
      assetWeightings: [
        { name: "Equity", weight: 0.6 },
        { name: "Fixed Income", weight: 0.4 },
      ],
    });

    const result = await prep.prepareUpdateSecurities(USER, [
      {
        query: "VBAL",
        assetWeightings: [
          { name: "Equity", weight: 60 },
          { name: "Fixed Income", weight: 40 },
        ],
      },
    ]);

    expect(securities.previewUpdateSecurity).toHaveBeenCalledWith(
      USER,
      expect.objectContaining({
        query: "VBAL",
        assetWeightings: [
          { name: "Equity", weight: 0.6 },
          { name: "Fixed Income", weight: 0.4 },
        ],
      }),
    );
    // The resolved (decimal) weights flow into the batch row.
    expect(result.okRows[0].assetWeightings).toEqual([
      { name: "Equity", weight: 0.6 },
      { name: "Fixed Income", weight: 0.4 },
    ]);
  });

  it("leaves both allocations untouched when the row supplies neither", async () => {
    securities.previewUpdateSecurity.mockResolvedValue({
      securityId: "sec-1",
      symbol: "AAPL",
      name: "Apple Inc.",
      securityType: "STOCK",
      exchange: "NASDAQ",
      currencyCode: "USD",
      isFavourite: true,
      countryWeightings: null,
      assetWeightings: null,
    });

    await prep.prepareUpdateSecurities(USER, [
      { query: "AAPL", isFavourite: true },
    ]);

    expect(securities.previewUpdateSecurity).toHaveBeenCalledWith(
      USER,
      expect.objectContaining({
        countryWeightings: undefined,
        assetWeightings: undefined,
      }),
    );
  });

  it("prepares delete rows to id-only descriptors", async () => {
    securities.previewDeleteSecurity.mockResolvedValue({
      securityId: "sec-1",
      symbol: "AAPL",
      name: "Apple Inc.",
    });

    const result = await prep.prepareDeleteSecurities(USER, [
      { query: "AAPL" },
    ]);

    expect(result.okRows).toEqual([{ securityId: "sec-1" }]);
    expect(result.previewRows[0]).toMatchObject({
      status: "ok",
      symbol: "AAPL",
      securityName: "Apple Inc.",
    });
  });

  it("flags update rows that fail to resolve", async () => {
    securities.previewUpdateSecurity.mockRejectedValue(
      new BadRequestException('No security matches "X"'),
    );

    const result = await prep.prepareUpdateSecurities(USER, [{ query: "X" }]);

    expect(result.okRows).toEqual([]);
    expect(result.skipped).toEqual([
      { index: 0, reason: 'No security matches "X"' },
    ]);
    expect(result.previewRows[0]).toMatchObject({
      status: "error",
      symbol: "X",
    });
  });

  it("flags delete rows that fail to resolve", async () => {
    securities.previewDeleteSecurity.mockRejectedValue(
      new BadRequestException('No security matches "X"'),
    );

    const result = await prep.prepareDeleteSecurities(USER, [{ query: "X" }]);

    expect(result.okRows).toEqual([]);
    expect(result.skipped).toEqual([
      { index: 0, reason: 'No security matches "X"' },
    ]);
    expect(result.previewRows[0]).toMatchObject({
      status: "error",
      symbol: "X",
    });
  });
});

import {
  refusingFetch,
  takeUnmockedFetchCalls,
  UnmockedFetchError,
} from "./no-network.setup";

// Pins `no-network.setup.ts` and `no-network.after-env.ts`: without them a
// forgotten fetch mock reaches the real provider, which passes on a machine
// without a network and times out on CI.
describe("fetch in the unit suite", () => {
  it("starts every test file with the refusing fetch installed", () => {
    expect(global.fetch).toBe(refusingFetch);
  });

  it("refuses at once, names the URL and records the call", async () => {
    await expect(
      fetch("https://query1.finance.yahoo.com/v8/finance/chart/BTC-EUR"),
    ).rejects.toThrow(
      /Unmocked fetch\(https:\/\/query1\.finance\.yahoo\.com\/v8\/finance\/chart\/BTC-EUR\)/,
    );
    await expect(fetch(new URL("https://example.test/a"))).rejects.toThrow(
      UnmockedFetchError,
    );

    // Taking the calls here is what keeps the after-each check from failing
    // this test; a test that swallowed the refusal is failed by it.
    expect(takeUnmockedFetchCalls()).toEqual([
      "https://query1.finance.yahoo.com/v8/finance/chart/BTC-EUR",
      "https://example.test/a",
    ]);
    expect(takeUnmockedFetchCalls()).toEqual([]);
  });

  it("does not record a call a spec mocked", async () => {
    const original = global.fetch;
    global.fetch = jest
      .fn()
      .mockResolvedValue(new Response("ok")) as unknown as typeof fetch;
    try {
      await expect((await fetch("https://example.test")).text()).resolves.toBe(
        "ok",
      );
    } finally {
      global.fetch = original;
    }
    expect(takeUnmockedFetchCalls()).toEqual([]);
  });
});

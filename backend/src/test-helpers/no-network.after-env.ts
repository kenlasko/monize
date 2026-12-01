import { takeUnmockedFetchCalls } from "./no-network.setup";

// Jest `setupFilesAfterEnv` entry for the unit suite, the second half of
// `no-network.setup.ts`: a test that reached the refusing `fetch` fails even
// when the code under test caught the refusal.
afterEach(() => {
  const calls = takeUnmockedFetchCalls();
  if (calls.length > 0) {
    throw new Error(
      `This test called fetch without mocking it: ${calls.join(", ")}. ` +
        "Assign global.fetch = jest.fn()... before the code under test runs.",
    );
  }
});

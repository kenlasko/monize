// Jest `setupFiles` entry for the unit suite. A unit test that forgets to mock
// `fetch` used to reach the real provider: on a machine without a network it
// failed fast and passed, on CI it waited on a live quote endpoint and timed
// out, so the same test was green locally and red in CI. Every unit test file
// starts with a `fetch` that refuses at once and names the URL. Production
// code usually catches a provider failure, so refusing alone would hide the
// missing mock: each refused call is also recorded, and
// `no-network.after-env.ts` fails the test that made one. A spec that assigns
// `global.fetch` or spies on it replaces this, exactly as it replaced the real
// one.

const CALLS_KEY = Symbol.for("monize.unmockedFetchCalls");

type CallLog = { [CALLS_KEY]?: string[] };

function callLog(): string[] {
  const holder = globalThis as CallLog;
  holder[CALLS_KEY] ??= [];
  return holder[CALLS_KEY];
}

export class UnmockedFetchError extends Error {
  constructor(target: string) {
    super(
      `Unmocked fetch(${target}) in a unit test: assign ` +
        'global.fetch = jest.fn()... (or jest.spyOn(global, "fetch")) ' +
        "before the code under test calls it.",
    );
    this.name = "UnmockedFetchError";
  }
}

function describeTarget(input: unknown): string {
  if (typeof input === "string") return input;
  if (input instanceof URL) return input.href;
  if (input && typeof input === "object" && "url" in input) {
    return String((input as { url: unknown }).url);
  }
  return String(input);
}

export const refusingFetch: typeof fetch = (input) => {
  const target = describeTarget(input);
  callLog().push(target);
  return Promise.reject(new UnmockedFetchError(target));
};

/** The URLs refused since the last call, which it clears. */
export function takeUnmockedFetchCalls(): string[] {
  const log = callLog();
  return log.splice(0, log.length);
}

global.fetch = refusingFetch;

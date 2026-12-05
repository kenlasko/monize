import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, it, expect } from "vitest";
import { EXCHANGE_ALIASES, canonicalExchangeName } from "./exchange-aliases";

const REPO_ROOT = join(__dirname, "..", "..", "..");

function backendAliases(): Record<string, string[]> {
  const source = readFileSync(
    join(REPO_ROOT, "backend/src/securities/exchange-table.ts"),
    "utf8",
  );
  const match = /const ROWS\s*=\s*\[([\s\S]*?)\]\s*as const/.exec(source);
  expect(match, "EXCHANGE_TABLE rows not found").toBeTruthy();
  const out: Record<string, string[]> = {};
  for (const row of match![1].matchAll(
    /code:\s*"([^"]+)",[\s\S]*?aliases:\s*\[([^\]]*)\]/g,
  )) {
    const aliases = [...row[2].matchAll(/"([^"]+)"/g)].map((m) => m[1]);
    if (aliases.length > 0) out[row[1]] = aliases;
  }
  return out;
}

describe("EXCHANGE_ALIASES", () => {
  it("matches the aliases of the backend EXCHANGE_TABLE", () => {
    expect(EXCHANGE_ALIASES).toEqual(backendAliases());
  });
});

describe("canonicalExchangeName", () => {
  it("resolves a stored display name to its canonical code", () => {
    expect(canonicalExchangeName("Jakarta")).toBe("IDX");
    expect(canonicalExchangeName("Tel Aviv")).toBe("TASE");
    expect(canonicalExchangeName("Kuala Lumpur Stock Exchange")).toBe("KLS");
    expect(canonicalExchangeName("São Paulo")).toBe("BVMF");
  });

  it("leaves a code or an unknown name unchanged", () => {
    expect(canonicalExchangeName("NYSE")).toBe("NYSE");
    expect(canonicalExchangeName("Nowhere")).toBe("Nowhere");
  });
});

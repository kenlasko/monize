import { DataSource } from "typeorm";
import { withScopedDb } from "../../../common/db/scoped-db";
import type { MnyParsedFile } from "../../mny/mny-parser.service";
import { syntheticKmyFile } from "../__fixtures__/kmy-raw-builders";
import { SyncRoute, fakeSyncManager } from "../__fixtures__/kmy-sync-manager";
import { mapKmyFile } from "../map/kmy-map-file";
import { kmyMappedAccountOptions, previewKmySync } from "./kmy-sync-preview";

jest.mock("../../../common/db/scoped-db");
const mockedScopedDb = withScopedDb as jest.MockedFunction<typeof withScopedDb>;

const FILE = "0a1b2c3d-4e5f-4071-8293-a4b5c6d7e8f9";

function parsedFile(
  options: Parameters<typeof mapKmyFile>[1]["options"] = {},
  fileId: string | null = FILE,
): MnyParsedFile {
  const raw = syntheticKmyFile();
  return mapKmyFile(
    { ...raw, fileInfo: { ...raw.fileInfo, fileId } },
    {
      options,
      userDefaultCurrency: "USD",
      phoneRegion: null,
      coinDecimals: new Map(),
      asOf: "2026-06-01",
    },
  );
}

function withRoutes(routes: SyncRoute[]) {
  const fake = fakeSyncManager(routes);
  mockedScopedDb.mockImplementation(((
    _ds: unknown,
    fn: (m: unknown) => unknown,
  ) => fn(fake.manager)) as unknown as typeof withScopedDb);
  return fake;
}

const SYNC_FILE: SyncRoute = {
  match: "FROM kmy_sync_files",
  rows: [{ id: "sf-1", kmm_file_id: FILE, last_synced_at: new Date() }],
};

describe("kmyMappedAccountOptions (spec 6.4)", () => {
  afterEach(() => jest.resetAllMocks());

  it("changes nothing for a file without identity, or one not synced yet", async () => {
    expect(
      await kmyMappedAccountOptions(
        {} as DataSource,
        "user-1",
        parsedFile({}, null),
      ),
    ).toBeNull();
    withRoutes([{ match: "FROM kmy_sync_files", rows: [] }]);
    expect(
      await kmyMappedAccountOptions({} as DataSource, "user-1", parsedFile()),
    ).toBeNull();
  });

  it("changes nothing when every mapped account is already included in its Monize currency", async () => {
    withRoutes([
      SYNC_FILE,
      {
        match: "JOIN accounts a",
        rows: [{ kmy_id: "A000001", currency_code: "USD" }],
      },
    ]);
    expect(
      await kmyMappedAccountOptions({} as DataSource, "user-1", parsedFile()),
    ).toBeNull();
  });

  it("includes an excluded mapped account, and maps one in its Monize currency", async () => {
    withRoutes([
      SYNC_FILE,
      {
        match: "JOIN accounts a",
        rows: [
          // Checking (ordinal 6) is mapped to a CAD account.
          { kmy_id: "A000001", currency_code: "CAD" },
          // EUR Savings (ordinal 7) is mapped and excluded below.
          { kmy_id: "A000003", currency_code: "EUR" },
        ],
      },
    ]);
    const parsed = parsedFile({
      accounts: [
        { handle: 7, include: false, currencyOverride: null },
        { handle: 99, include: false, currencyOverride: null },
      ],
    });
    const options = await kmyMappedAccountOptions(
      {} as DataSource,
      "user-1",
      parsed,
    );
    expect(options).toEqual(
      expect.arrayContaining([
        { handle: 99, include: false, currencyOverride: null },
        { handle: 6, include: true, currencyOverride: "CAD" },
        { handle: 7, include: true, currencyOverride: "EUR" },
      ]),
    );
    expect(options).toHaveLength(3);
  });

  it("finds a synthesized cash side's mapping under <id>#cash", async () => {
    withRoutes([
      SYNC_FILE,
      {
        match: "JOIN accounts a",
        rows: [{ kmy_id: "A000001#cash", currency_code: "CAD" }],
      },
    ]);
    const options = await kmyMappedAccountOptions(
      {} as DataSource,
      "user-1",
      parsedFile(),
    );
    expect(options).toEqual([
      { handle: 6, include: true, currencyOverride: "CAD" },
    ]);
  });
});

describe("previewKmySync", () => {
  afterEach(() => jest.resetAllMocks());

  it("classifies over an unlocked read and summarises it", async () => {
    const fake = withRoutes([{ match: "FROM kmy_sync_files", rows: [] }]);
    const result = await previewKmySync(
      {} as DataSource,
      "user-1",
      parsedFile(),
    );
    expect(result).toMatchObject({
      mode: "firstImport",
      needsStartFresh: false,
      counts: { new: 9 },
    });
    expect(fake.calls.some((call) => call.sql.includes("FOR UPDATE"))).toBe(
      false,
    );
  });
});

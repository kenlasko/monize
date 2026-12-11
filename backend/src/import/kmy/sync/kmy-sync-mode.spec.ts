import { fakeSyncManager } from "../__fixtures__/kmy-sync-manager";
import { resolveKmySyncMode } from "./kmy-sync-mode";

const FILE = "0a1b2c3d-4e5f-4071-8293-a4b5c6d7e8f9";
const OTHER = "11111111-2222-4333-8444-555555555555";
const SYNCED = new Date("2026-11-30T12:00:00Z");

function filesOf(rows: { id: string; kmm_file_id: string | null }[]) {
  return fakeSyncManager([
    {
      match: "FROM kmy_sync_files",
      rows: rows.map((row) => ({ ...row, last_synced_at: SYNCED })),
    },
  ]);
}

const NO_WIPE = { wipeExistingData: false };

describe("resolveKmySyncMode: the table of spec 4.2", () => {
  it("syncs a file with a sync file row, whatever the marker says", async () => {
    for (const marker of [false, true]) {
      const fake = filesOf([
        { id: "sf-1", kmm_file_id: FILE },
        ...(marker ? [{ id: "sf-0", kmm_file_id: null }] : []),
      ]);
      await expect(
        resolveKmySyncMode(fake.manager, "user-1", FILE, NO_WIPE),
      ).resolves.toEqual({
        mode: "sync",
        syncFileId: "sf-1",
        lastSyncedAt: SYNCED.toISOString(),
        otherFileSyncedAt: null,
        keylessMarker: marker,
        needsStartFresh: false,
        gated: false,
      });
    }
  });

  it("first-imports a file it has not seen, ungated without the marker", async () => {
    const resolution = await resolveKmySyncMode(
      filesOf([]).manager,
      "user-1",
      FILE,
      NO_WIPE,
    );
    expect(resolution).toMatchObject({
      mode: "firstImport",
      syncFileId: null,
      needsStartFresh: false,
      gated: false,
    });
  });

  it("gates a first import into a profile with the keyless marker", async () => {
    const resolution = await resolveKmySyncMode(
      filesOf([{ id: "sf-0", kmm_file_id: null }]).manager,
      "user-1",
      FILE,
      NO_WIPE,
    );
    expect(resolution).toMatchObject({
      mode: "firstImport",
      keylessMarker: true,
      needsStartFresh: true,
      gated: true,
    });
  });

  it("imports a file without identity without keys, gated only with the marker", async () => {
    expect(
      await resolveKmySyncMode(filesOf([]).manager, "user-1", null, NO_WIPE),
    ).toMatchObject({ mode: "withoutKeys", gated: false });
    expect(
      await resolveKmySyncMode(
        filesOf([{ id: "sf-0", kmm_file_id: null }]).manager,
        "user-1",
        null,
        NO_WIPE,
      ),
    ).toMatchObject({
      mode: "withoutKeys",
      needsStartFresh: true,
      gated: true,
    });
  });

  it("lets import alongside through the gate, still saying it was needed", async () => {
    expect(
      await resolveKmySyncMode(
        filesOf([{ id: "sf-0", kmm_file_id: null }]).manager,
        "user-1",
        FILE,
        { wipeExistingData: false, importAlongside: true },
      ),
    ).toMatchObject({ needsStartFresh: true, gated: false });
  });

  it("never reads the tables for a start-fresh job: the wipe removes them", async () => {
    const fake = filesOf([
      { id: "sf-1", kmm_file_id: FILE },
      { id: "sf-0", kmm_file_id: null },
    ]);
    expect(
      await resolveKmySyncMode(fake.manager, "user-1", FILE, {
        wipeExistingData: true,
      }),
    ).toEqual({
      mode: "firstImport",
      syncFileId: null,
      lastSyncedAt: null,
      otherFileSyncedAt: null,
      keylessMarker: false,
      needsStartFresh: false,
      gated: false,
    });
    expect(
      (
        await resolveKmySyncMode(fake.manager, "user-1", null, {
          wipeExistingData: true,
        })
      ).mode,
    ).toBe("withoutKeys");
    expect(fake.calls).toHaveLength(0);
  });

  it("names another synced file without gating on it", async () => {
    const resolution = await resolveKmySyncMode(
      filesOf([{ id: "sf-2", kmm_file_id: OTHER }]).manager,
      "user-1",
      FILE,
      NO_WIPE,
    );
    expect(resolution).toMatchObject({
      mode: "firstImport",
      otherFileSyncedAt: SYNCED.toISOString(),
      gated: false,
    });
  });

  it("reads a timestamp the driver returns as text", async () => {
    const fake = fakeSyncManager([
      {
        match: "FROM kmy_sync_files",
        rows: [
          {
            id: "sf-1",
            kmm_file_id: FILE,
            last_synced_at: "2026-11-30 12:00:00+00",
          },
        ],
      },
    ]);
    expect(
      (await resolveKmySyncMode(fake.manager, "user-1", FILE, NO_WIPE))
        .lastSyncedAt,
    ).toBe(SYNCED.toISOString());
  });
});

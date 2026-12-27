import { Test, TestingModule } from "@nestjs/testing";
import { ConfigModule } from "@nestjs/config";
import { TypeOrmModule } from "@nestjs/typeorm";
import { DataSource } from "typeorm";

import { AutoBackupService } from "@/backup/auto-backup.service";
import { BackupEncryptionService } from "@/backup/backup-encryption.service";
import { BackupService } from "@/backup/backup.service";
import { BackupOffsiteDispatchService } from "@/backup/offsite/backup-offsite-dispatch.service";
import { BACKUP_STORAGE_TARGET } from "@/backup/storage/backup-storage.interface";
import { DemoModeService } from "@/common/demo-mode.service";
import { UserMaintenanceService } from "@/common/jobs/user-maintenance.service";
import { SystemAlertService } from "@/system-alerts/system-alert.service";

import {
  INTEGRATION_TYPEORM_OPTIONS,
  cleanTables,
  createTestUserDirect,
} from "../helpers/integration-setup";

/**
 * Which slot an account is left holding when the schedule moves under it, read
 * back from PostgreSQL because the `UPDATE` decides it: a mocked `query` can
 * only show which parameters were sent.
 *
 * An unsaved policy runs in the zone the administrator's browser last reported.
 * Replacing the held slot each time that zone changed let two browsers postpone
 * every backup of the deployment for ever.
 *
 * Nothing is exported here: the account is reported as under maintenance, which
 * makes the sweep leave a due row unclaimed, so what is read is the reconcile's.
 */
describe("automatic backup slots when the schedule moves (integration)", () => {
  let module: TestingModule;
  let dataSource: DataSource;
  let service: AutoBackupService;
  let userId: string;

  // 02:00 UTC next falls at 2026-04-16T02:00Z, and 02:00 in Auckland (UTC+12)
  // at 2026-04-15T14:00Z.
  const NOW = new Date("2026-04-15T10:00:00Z");
  const NEXT_UTC = new Date("2026-04-16T02:00:00Z");
  const NEXT_AUCKLAND = new Date("2026-04-15T14:00:00Z");

  const browserReports = (zone: string) =>
    dataSource.query(
      `INSERT INTO user_preferences (user_id, timezone, last_client_timezone)
       VALUES ($1, 'browser', $2)
       ON CONFLICT (user_id) DO UPDATE SET last_client_timezone = $2`,
      [userId, zone],
    );

  const holdSlot = (timezone: string, nextBackupAt: Date) =>
    dataSource.query(
      `INSERT INTO auto_backup_settings
         (user_id, enabled, folder_path, frequency, backup_time, timezone,
          next_backup_at)
       VALUES ($1, true, '', 'daily', '02:00', $2, $3)`,
      [userId, timezone, nextBackupAt],
    );

  const savePolicy = (timezone: string) =>
    dataSource.query(
      `INSERT INTO auto_backup_policy (id, enabled, timezone)
       VALUES (true, true, $1)`,
      [timezone],
    );

  const heldRow = async (): Promise<{
    timezone: string;
    next_backup_at: Date;
  }> => {
    const rows = await dataSource.query(
      `SELECT timezone, next_backup_at FROM auto_backup_settings
        WHERE user_id = $1`,
      [userId],
    );
    return rows[0];
  };

  beforeAll(async () => {
    module = await Test.createTestingModule({
      imports: [
        ConfigModule.forRoot({ isGlobal: true }),
        TypeOrmModule.forRoot(INTEGRATION_TYPEORM_OPTIONS),
      ],
      providers: [
        AutoBackupService,
        { provide: BackupService, useValue: {} },
        { provide: BackupEncryptionService, useValue: {} },
        { provide: DemoModeService, useValue: { isDemo: false } },
        {
          provide: UserMaintenanceService,
          useValue: { isUnderMaintenance: async () => true },
        },
        { provide: SystemAlertService, useValue: {} },
        { provide: BackupOffsiteDispatchService, useValue: {} },
        // An object store: no folder for the policy to carry.
        {
          provide: BACKUP_STORAGE_TARGET,
          useValue: { locationSelectable: false },
        },
      ],
    }).compile();
    dataSource = module.get(DataSource);
    service = module.get(AutoBackupService);
  });

  beforeEach(async () => {
    await cleanTables(dataSource, [
      "auto_backup_settings",
      "auto_backup_policy",
      "user_preferences",
      "users",
    ]);
    const user = await createTestUserDirect(dataSource);
    userId = user.id;
    await dataSource.query(`UPDATE users SET role = 'admin' WHERE id = $1`, [
      userId,
    ]);
    // Only the clock: the driver needs its real timers.
    jest.useFakeTimers({
      now: NOW,
      doNotFake: [
        "setTimeout",
        "clearTimeout",
        "setInterval",
        "clearInterval",
        "setImmediate",
        "clearImmediate",
        "nextTick",
        "queueMicrotask",
        "performance",
        "hrtime",
      ],
    });
  });

  afterEach(() => {
    jest.useRealTimers();
  });

  afterAll(async () => {
    await module?.close();
  });

  it("keeps an earlier held slot when an unsaved policy's zone moves", async () => {
    await holdSlot("Pacific/Auckland", NEXT_AUCKLAND);
    await browserReports("UTC");

    await service.handleAutoBackupCron();

    const row = await heldRow();
    // The zone moved, and 02:00 UTC is twelve hours after the slot held.
    expect(row.timezone).toBe("UTC");
    expect(row.next_backup_at).toEqual(NEXT_AUCKLAND);
  });

  it("brings the slot forward when the new zone's is earlier", async () => {
    await holdSlot("UTC", NEXT_UTC);
    await browserReports("Pacific/Auckland");

    await service.handleAutoBackupCron();

    const row = await heldRow();
    expect(row.timezone).toBe("Pacific/Auckland");
    expect(row.next_backup_at).toEqual(NEXT_AUCKLAND);
  });

  it("leaves a due slot due when an unsaved policy's zone moves", async () => {
    const due = new Date("2026-04-15T09:00:00Z");
    await holdSlot("Asia/Tokyo", due);
    await browserReports("UTC");

    await service.handleAutoBackupCron();

    expect((await heldRow()).next_backup_at).toEqual(due);
  });

  it("replaces an earlier held slot with a saved policy's", async () => {
    await savePolicy("UTC");
    await holdSlot("Pacific/Auckland", NEXT_AUCKLAND);
    await browserReports("Pacific/Auckland");

    await service.handleAutoBackupCron();

    const row = await heldRow();
    expect(row.timezone).toBe("UTC");
    expect(row.next_backup_at).toEqual(NEXT_UTC);
  });
});

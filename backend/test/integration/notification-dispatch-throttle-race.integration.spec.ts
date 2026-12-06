import { ConfigService } from "@nestjs/config";
import { TestingModule } from "@nestjs/testing";
import { I18nService } from "nestjs-i18n";
import { DataSource } from "typeorm";
import { withUserContext } from "@/common/db/with-context";
import {
  NotificationSeverity,
  NotificationType,
} from "@/notification-center/entities/notification.entity";
import { NotificationCenterModule } from "@/notification-center/notification-center.module";
import { NotificationPreferenceService } from "@/notification-center/notification-preference.service";
import { NotificationService } from "@/notification-center/notification.service";
import { EmailService } from "@/notifications/email.service";
import { NotificationDispatchService } from "@/notifications/notification-dispatch.service";
import { PushSubscriptionService } from "@/push/push-subscription.service";
import {
  cleanTables,
  createIntegrationModule,
  createTestUserDirect,
} from "../helpers/integration-setup";
import { raceTwo } from "../helpers/race";

/**
 * INV-DISPATCH-003 on two real connections: with the throttle active, `notify`
 * takes the (user, category) advisory lock BEFORE it writes the row and decides
 * `priorInWindow` in the same transaction, so of two same-category events
 * racing, both rows are stored and exactly one interrupts the user.
 *
 * The gate holds that same advisory lock on a third connection, so both
 * notifies park on it after resolving the preferences; releasing it lets one
 * transaction write and decide, and the other only then take the lock and see
 * the committed row.
 */
describe("notification dispatch throttle race (integration, INV-DISPATCH-003)", () => {
  jest.setTimeout(60000);

  let module: TestingModule;
  let db: DataSource;
  let dispatch: NotificationDispatchService;
  let userId: string;
  let sendToUser: jest.Mock;

  const budgetInput = (
    severity: NotificationSeverity,
    dedupeKey: string,
  ): Parameters<NotificationDispatchService["notify"]>[1] => ({
    type: NotificationType.OVER_BUDGET,
    severity,
    title: `Budget ${dedupeKey}`,
    message: `Over budget ${dedupeKey}`,
    dedupeKey,
  });

  const notifyAs = (
    severity: NotificationSeverity,
    dedupeKey: string,
  ): Promise<unknown> =>
    withUserContext(userId, () =>
      dispatch.notify(userId, budgetInput(severity, dedupeKey)),
    );

  const gate = () => ({
    sql: "SELECT pg_advisory_xact_lock(hashtextextended($1, 0))",
    params: [`notif-fanout:${userId}:BUDGETS`],
    parked: 2,
  });

  const storedCount = async (): Promise<number> =>
    Number(
      (await db.query(`SELECT COUNT(*)::int AS n FROM notifications`))[0].n,
    );

  beforeAll(async () => {
    module = await createIntegrationModule([NotificationCenterModule]);
    db = module.get(DataSource);
    sendToUser = jest.fn().mockResolvedValue(undefined);
    const push: Partial<jest.Mocked<PushSubscriptionService>> = {
      sendToUser,
    };
    const email: Partial<jest.Mocked<EmailService>> = {
      getStatus: jest.fn().mockReturnValue({ configured: false }),
      sendMail: jest.fn(),
    };
    dispatch = new NotificationDispatchService(
      db,
      module.get(NotificationService),
      module.get(NotificationPreferenceService),
      push as unknown as PushSubscriptionService,
      email as unknown as EmailService,
      module.get(ConfigService),
      module.get(I18nService),
    );
  });

  afterAll(async () => {
    await module.close();
  });

  beforeEach(async () => {
    sendToUser.mockClear();
    await cleanTables(db, [
      "notifications",
      "notification_preferences",
      "user_preferences",
      "users",
    ]);
    userId = (await createTestUserDirect(db)).id;
    await db.query(
      `INSERT INTO notification_preferences
         (user_id, category, push, email_notification, unifiedpush, throttle_minutes)
       VALUES ($1, 'BUDGETS', true, false, false, 60)`,
      [userId],
    );
  });

  it("stores both rows and sends exactly one push for two same-category events", async () => {
    const outcome = await raceTwo(
      db,
      () => notifyAs(NotificationSeverity.WARNING, "race-a"),
      () => notifyAs(NotificationSeverity.WARNING, "race-b"),
      { gate: gate() },
    );

    expect(outcome.reasons).toEqual([]);
    expect(await storedCount()).toBe(2);
    expect(sendToUser).toHaveBeenCalledTimes(1);
  });

  // Not a race proof: the result is the same in either commit order. It pins
  // that the locked path still lets a strict escalation through.
  it("sends a strict escalation even though a prior row is in the window", async () => {
    await notifyAs(NotificationSeverity.WARNING, "first");
    expect(sendToUser).toHaveBeenCalledTimes(1);

    const outcome = await raceTwo(
      db,
      () => notifyAs(NotificationSeverity.CRITICAL, "escalated"),
      () => notifyAs(NotificationSeverity.WARNING, "repeat"),
      { gate: gate() },
    );

    expect(outcome.reasons).toEqual([]);
    expect(await storedCount()).toBe(3);
    // The escalation is never suppressed; the repeat is, whichever order they
    // commit in (the first WARNING is a prior at its own severity).
    expect(sendToUser).toHaveBeenCalledTimes(2);
  });
});

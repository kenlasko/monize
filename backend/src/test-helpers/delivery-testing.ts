import type { EntityManager } from "typeorm";
import { Delivery } from "../deliveries/entities/delivery.entity";
import { DeliveryEvent } from "../deliveries/entities/delivery-event.entity";

/**
 * A fake transaction manager for the delivery tracking specs. Raw `query`
 * calls are answered by the first `[pattern, answer]` whose pattern matches
 * the SQL (an answer may be a function of the parameters), `[]` otherwise;
 * `getRepository(Delivery)` and `getRepository(DeliveryEvent)` are mock
 * repositories. Every call is logged in order, so a spec can assert that a
 * refusal came before any write and that locks were taken in order.
 */
export type QueryAnswer = unknown | ((params: unknown[]) => unknown);

export interface FakeDeliveryDb {
  manager: EntityManager;
  query: jest.Mock;
  deliveries: Record<
    "findOne" | "find" | "update" | "delete" | "insert",
    jest.Mock
  >;
  events: Record<
    "findOne" | "find" | "update" | "delete" | "insert",
    jest.Mock
  >;
  /** Each call, in order: `sql:<statement>` or `Delivery.update`, ... */
  log: string[];
  /** The raw statements, in order. */
  statements(): string[];
}

const WRITE_SQL = /^\s*(INSERT|UPDATE|DELETE)\b/i;

export function fakeDeliveryDb(
  answers: ReadonlyArray<readonly [RegExp, QueryAnswer]> = [],
): FakeDeliveryDb {
  const log: string[] = [];
  const query = jest.fn(async (sql: string, params: unknown[] = []) => {
    log.push(`sql:${sql.replace(/\s+/g, " ").trim()}`);
    const found = answers.find(([pattern]) => pattern.test(sql));
    if (!found) return [];
    const answer = found[1];
    return typeof answer === "function"
      ? (answer as (p: unknown[]) => unknown)(params)
      : answer;
  });
  const repo = (label: string) => ({
    findOne: jest.fn().mockResolvedValue(null),
    find: jest.fn().mockResolvedValue([]),
    update: jest.fn().mockResolvedValue({ affected: 1 }),
    delete: jest.fn().mockResolvedValue({ affected: 1 }),
    insert: jest.fn().mockResolvedValue({ identifiers: [] }),
    label,
  });
  /** The repository the code sees: each call is logged, then answered by the spec's mock. */
  const logged = (mocks: ReturnType<typeof repo>) =>
    Object.fromEntries(
      (["findOne", "find", "update", "delete", "insert"] as const).map(
        (method) => [
          method,
          (...args: unknown[]) => {
            log.push(`${mocks.label}.${method}`);
            return mocks[method](...args);
          },
        ],
      ),
    );
  const deliveries = repo("Delivery");
  const events = repo("DeliveryEvent");
  const deliveriesSeen = logged(deliveries);
  const eventsSeen = logged(events);
  const manager = {
    query,
    getRepository: jest.fn((entity: unknown) => {
      if (entity === Delivery) return deliveriesSeen;
      if (entity === DeliveryEvent) return eventsSeen;
      throw new Error(`fakeDeliveryDb: no repository for ${String(entity)}`);
    }),
  } as unknown as EntityManager;
  return {
    manager,
    query,
    deliveries,
    events,
    log,
    statements: () => query.mock.calls.map(([sql]) => String(sql)),
  };
}

/** Whether a logged call writes: a repository write or an INSERT/UPDATE/DELETE statement. */
export function isWrite(entry: string): boolean {
  if (entry.startsWith("sql:")) return WRITE_SQL.test(entry.slice(4));
  return /\.(update|delete|insert|save)$/.test(entry);
}

/**
 * The answer `lockTargetTransaction` (step 1 of the delivery lock order) gets
 * for a transaction the user has and may name for an email. Without it the
 * fake answers `[]`, which reads as a transaction that is gone.
 */
export const TARGET_LOCKED: readonly [RegExp, QueryAnswer] = [
  /FOR KEY SHARE OF t/,
  [{ linkable: true }],
];

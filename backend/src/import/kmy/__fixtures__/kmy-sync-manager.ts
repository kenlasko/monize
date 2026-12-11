import type { EntityManager } from "typeorm";

/**
 * A stand-in `EntityManager` for the sync's unit specs: `query` answers by
 * the first route whose text the SQL contains (or whose pattern it matches),
 * and records every call; repositories record `update` and `insert`. Only the
 * surface the sync modules use is present, so a module reaching for more
 * fails loudly.
 */
export interface SyncRoute {
  readonly match: string | RegExp;
  readonly rows: unknown | ((params: readonly unknown[]) => unknown);
}

export interface SyncQueryCall {
  readonly sql: string;
  readonly params: readonly unknown[];
}

export interface FakeSyncManager {
  readonly manager: EntityManager;
  readonly calls: SyncQueryCall[];
  readonly repositories: Map<
    string,
    { update: jest.Mock; insert: jest.Mock; find: jest.Mock }
  >;
  /** The calls whose SQL contains `text`. */
  callsWith(text: string): SyncQueryCall[];
}

export function fakeSyncManager(
  routes: readonly SyncRoute[] = [],
): FakeSyncManager {
  const calls: SyncQueryCall[] = [];
  const repositories = new Map<
    string,
    { update: jest.Mock; insert: jest.Mock; find: jest.Mock }
  >();
  const repository = (entity: { name: string }) => {
    const existing = repositories.get(entity.name);
    if (existing) return existing;
    const created = {
      update: jest.fn().mockResolvedValue({ affected: 1 }),
      insert: jest.fn().mockResolvedValue({}),
      find: jest.fn().mockResolvedValue([]),
    };
    repositories.set(entity.name, created);
    return created;
  };
  const manager = {
    query: jest.fn(async (sql: string, params: unknown[] = []) => {
      calls.push({ sql, params });
      const route = routes.find((candidate) =>
        typeof candidate.match === "string"
          ? sql.includes(candidate.match)
          : candidate.match.test(sql),
      );
      if (!route) return [];
      return typeof route.rows === "function"
        ? (route.rows as (p: readonly unknown[]) => unknown)(params)
        : route.rows;
    }),
    getRepository: jest.fn(repository),
    find: jest.fn(async (entity: { name: string }) =>
      repository(entity).find(),
    ),
  };
  return {
    manager: manager as unknown as EntityManager,
    calls,
    repositories,
    callsWith: (text) => calls.filter((call) => call.sql.includes(text)),
  };
}

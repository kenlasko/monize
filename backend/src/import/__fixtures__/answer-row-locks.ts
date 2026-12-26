interface LookedUpRow {
  id?: string;
  amount?: number;
  status?: string;
  isSplit?: boolean;
  linkedTransaction?: LookedUpRow | null;
}

/**
 * A mocked manager's `query`: `lockTransactionRows` is answered from the rows
 * the same manager's query builders returned, as a locked re-read of them is,
 * and every other statement with `otherwise`.
 */
export function answerRowLocks(
  createQueryBuilder: jest.Mock,
  otherwise: unknown,
): jest.Mock {
  return jest.fn(async (sql: string, params?: unknown[]) => {
    if (!sql.includes("FOR UPDATE")) return otherwise;
    const rows: LookedUpRow[] = [];
    for (const { value: builder } of createQueryBuilder.mock.results) {
      for (const read of [builder?.getOne, builder?.getMany]) {
        for (const { value } of read?.mock.results ?? []) {
          rows.push(...[await value].flat().filter(Boolean));
        }
      }
    }
    const byId = new Map(
      rows
        .flatMap((row) => [row, row.linkedTransaction])
        .map((row) => [row?.id, row]),
    );
    return ((params?.[0] ?? []) as string[]).flatMap((id) => {
      const row = byId.get(id);
      return row
        ? [
            {
              id,
              amount: String(row.amount),
              status: row.status,
              is_split: !!row.isSplit,
            },
          ]
        : [];
    });
  });
}

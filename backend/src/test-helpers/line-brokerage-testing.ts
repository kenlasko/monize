/**
 * An `Account` repository's `find` for `resolveLineBrokerages`
 * (`src/transactions/split-line-brokerage.ts`), which reads
 * `where: { id: In([...]), userId }`: every id asked for is an open brokerage
 * account of the person's, unless `accounts` says what it is, or that it has
 * no row (`null`).
 */
export function brokerageAccountsFindMock(
  accounts: Readonly<Record<string, Record<string, unknown> | null>> = {},
): jest.Mock {
  return jest.fn(
    async (options?: { where?: { id?: unknown; userId?: unknown } }) => {
      const ids = (options?.where?.id as { value?: unknown })?.value;
      return (Array.isArray(ids) ? (ids as string[]) : [])
        .filter((id) => accounts[id] !== null)
        .map((id) => ({
          id,
          userId: options?.where?.userId,
          name: id,
          accountType: "INVESTMENT",
          accountSubType: "INVESTMENT_BROKERAGE",
          currencyCode: "USD",
          isClosed: false,
          ...accounts[id],
        }));
    },
  );
}

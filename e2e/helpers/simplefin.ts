import { expect, type APIRequestContext } from '@playwright/test';
import { ApiClient, uniqueId } from './api';

// The made-up SimpleFIN Bridge of the e2e stack (e2e/stubs/simplefin-bridge.cjs,
// the `simplefin-stub` service). A spec says what its bank holds; the backend
// reads it the way it reads the real Bridge. Every test takes a bank of its own.

const STUB_URL = process.env.E2E_SIMPLEFIN_STUB_URL || 'http://localhost:3003';

export interface StubRow {
  id: string;
  /** `YYYY-MM-DD` */
  date: string;
  /** Signed decimal text, as SimpleFIN sends it. */
  amount: string;
  description: string;
}

/** A day relative to today (UTC), as `YYYY-MM-DD`. */
export function daysAgo(days: number): string {
  return new Date(Date.now() - days * 86_400_000).toISOString().slice(0, 10);
}

interface Connections {
  accounts: { id: string }[];
}

export class StubBank {
  private constructor(
    private readonly request: APIRequestContext,
    private readonly api: ApiClient,
    private readonly scenarioId: string,
    readonly name: string,
    /** The Monize bank account id the link names (not a Monize account). */
    readonly bankAccountId: string,
  ) {}

  /** Connects a bank holding `rows` and links it to the Monize account `accountId`. */
  static async connect(
    request: APIRequestContext,
    api: ApiClient,
    accountId: string,
    rows: StubRow[],
  ): Promise<StubBank> {
    const scenarioId = uniqueId();
    const name = `Maple Test Bank ${scenarioId}`;
    await putScenario(request, scenarioId, name, rows);
    const setupToken = Buffer.from(
      `https://bridge.simplefin.org/simplefin/claim/${scenarioId}`,
    ).toString('base64');
    await api.post('/bank-sync/simplefin/connect', { setupToken });
    const [connection] = await api.get<Connections[]>('/bank-sync/connections');
    const bankAccountId = connection.accounts[0].id;
    await api.patch(`/bank-sync/accounts/${bankAccountId}`, {
      accountId,
      syncFromDate: daysAgo(30),
    });
    return new StubBank(request, api, scenarioId, name, bankAccountId);
  }

  /** Replaces what the bank holds, as if it had booked more since. */
  async holds(rows: StubRow[]): Promise<void> {
    await putScenario(this.request, this.scenarioId, this.name, rows);
  }

  /** What is left of the day's SimpleFIN requests; each download spends one. */
  async requestsRemaining(): Promise<number> {
    const status = await this.api.get<{ quota: { remaining: number } }>(
      '/bank-sync/status?provider=simplefin',
    );
    return status.quota.remaining;
  }
}

async function putScenario(
  request: APIRequestContext,
  id: string,
  bankName: string,
  transactions: StubRow[],
): Promise<void> {
  const response = await request.put(`${STUB_URL}/scenarios/${id}`, {
    data: { bankName, transactions },
  });
  expect(response.status(), 'the SimpleFIN stub took the scenario').toBe(204);
}

import { generateKeyPairSync } from "node:crypto";
import { DataSource } from "typeorm";

import { BankRowDecisionsModule } from "@/bank-sync/bank-row-decisions.module";
import { BankRowDecisionsService } from "@/bank-sync/bank-row-decisions.service";
import { BankRowProposalsService } from "@/bank-sync/bank-row-proposals.service";
import type { BankRowDecision } from "@/bank-sync/bank-row-decisions.types";
import { BankSyncConnectionsService } from "@/bank-sync/bank-sync-connections.service";
import { BankSyncCredentialsService } from "@/bank-sync/bank-sync-credentials.service";
import type { BankSyncSelection } from "@/bank-sync/bank-sync-selection";
import { BankSyncPreviewService } from "@/bank-sync/bank-sync-preview.service";
import { BankSyncModule } from "@/bank-sync/bank-sync.module";
import { BankSyncService } from "@/bank-sync/bank-sync.service";
import type { BankTransaction } from "@/bank-sync/providers/bank-sync-provider.interface";
import { EnableBankingProvider } from "@/bank-sync/providers/enable-banking/enable-banking.client";
import type { DecideBankRowDescriptor } from "@/ai/actions/ai-action.types";
import { AiReviewRequestsService } from "@/ai-review/ai-review-requests.service";
import { addDaysYMD, todayYMD } from "@/common/date-utils";
import { withUserContext } from "@/common/db/with-context";

import {
  cleanTables,
  createEnforcedIntegrationModule,
  createTestUserDirect,
  EnforcedIntegrationHarness,
} from "../helpers/integration-setup";
import { createTestAccount } from "../helpers/test-factories";

/**
 * An assistant's proposals about bank rows that look like transactions already
 * entered (docs/specs/bank-sync-assistant-matches.md, INV-BANKSYNC-006),
 * against a real PostgreSQL enforcing RLS, with the bank stubbed: what waits,
 * what a proposal writes, what an approval writes, and what an undo puts back.
 */
describe("Bank sync assistant matches (integration)", () => {
  jest.setTimeout(180000);

  let harness: EnforcedIntegrationHarness;
  let db: DataSource;
  let bankSync: BankSyncService;
  let proposals: BankRowProposalsService;
  let decisions: BankRowDecisionsService;
  let requests: AiReviewRequestsService;
  let connections: BankSyncConnectionsService;
  let credentials: BankSyncCredentialsService;
  let provider: EnableBankingProvider;

  let aliceId: string;
  let bobId: string;
  let accountId: string;
  let bankAccountId: string;
  let entryId: string;

  const PEM = generateKeyPairSync("rsa", { modulusLength: 2048 })
    .privateKey.export({ type: "pkcs8", format: "pem" })
    .toString();
  const today = todayYMD();
  const daysAgo = (days: number) => addDaysYMD(today, -days);
  const PROPOSER = {
    key: "pat:token-1",
    source: "mcp" as const,
    name: "Claude Desktop",
  };

  const asAlice = <T>(fn: () => Promise<T>) => withUserContext(aliceId, fn);
  const asBob = <T>(fn: () => Promise<T>) => withUserContext(bobId, fn);
  const query = <T = Record<string, unknown>>(
    sql: string,
    params?: unknown[],
  ) => db.query(sql, params) as Promise<T[]>;

  const bankRow = (over: Partial<BankTransaction> = {}): BankTransaction => ({
    entryReference: "r1",
    transactionId: null,
    bankReference: "BANK-REF",
    amount: "50.00",
    currencyCode: "PLN",
    direction: "debit",
    booked: true,
    bookingDate: daysAgo(3),
    valueDate: null,
    transactionDate: null,
    counterpartyName: "Biedronka 123",
    remittance: ["Card payment"],
    operation: {
      code: null,
      subCode: null,
      description: null,
      remittanceCode: null,
    },
    ...over,
  });

  const bankReturns = (rows: BankTransaction[]) => {
    jest.spyOn(provider, "fetchTransactions").mockResolvedValue(rows);
  };

  const enter = async (
    over: {
      date?: string;
      amount?: number;
      status?: string;
      reference?: string | null;
    } = {},
  ): Promise<string> =>
    (
      await query<{ id: string }>(
        `INSERT INTO transactions
           (user_id, account_id, transaction_date, amount, currency_code,
            payee_name, description, status, reference_number)
         VALUES ($1, $2, $3, $4, 'PLN', 'Biedronka', 'Groceries', $5, $6)
         RETURNING id`,
        [
          aliceId,
          accountId,
          over.date ?? daysAgo(5),
          over.amount ?? -50,
          over.status ?? "UNRECONCILED",
          over.reference ?? null,
        ],
      )
    )[0].id;

  const entry = async (id = entryId) =>
    (
      await query<{
        date: string;
        status: string;
        reference_number: string | null;
        description: string;
      }>(
        `SELECT TO_CHAR(transaction_date, 'YYYY-MM-DD') AS date, status,
                reference_number, description
           FROM transactions WHERE id = $1`,
        [id],
      )
    )[0];
  const ledger = () =>
    query<{ transaction_id: string | null; excluded: boolean }>(
      `SELECT transaction_id, excluded_at IS NOT NULL AS excluded
         FROM bank_sync_imported_transactions`,
    );
  /** The rows that hold the account, which its count always says too. */
  const waiting = async () => {
    const rows = await query<{ id: string; booking_date: string }>(
      `SELECT id, TO_CHAR(booking_date, 'YYYY-MM-DD') AS booking_date
         FROM bank_sync_waiting_rows
        WHERE unlisted_at IS NULL ORDER BY booking_date`,
    );
    const [{ waiting_row_count }] = await query<{ waiting_row_count: number }>(
      `SELECT COALESCE(SUM(waiting_row_count), 0)::int AS waiting_row_count
         FROM bank_sync_accounts`,
    );
    expect(waiting_row_count).toBe(rows.length);
    return rows;
  };
  const bankAccount = async () =>
    (
      await query<{ held: number; last_success_at: Date | null }>(
        `SELECT held_duplicate_count AS held, last_success_at
           FROM bank_sync_accounts WHERE id = $1`,
        [bankAccountId],
      )
    )[0];
  const openRequest = async () =>
    (
      await query<{ id: string; status: string }>(
        `SELECT id, status FROM ai_review_requests
          WHERE kind = 'bank_sync_match' ORDER BY created_at DESC LIMIT 1`,
      )
    )[0];

  const sync = () =>
    asAlice(() => bankSync.syncAccount(aliceId, bankAccountId, null));
  const preview = () =>
    asAlice(() => bankSync.previewAccount(aliceId, bankAccountId, null));
  /** Preview, then confirm it, deciding only the rows named. */
  const confirm = async (
    decide: (
      view: Awaited<ReturnType<typeof preview>>,
    ) => Partial<BankSyncSelection> = () => ({}),
  ) => {
    const view = await preview();
    return asAlice(() =>
      bankSync.syncAccount(aliceId, bankAccountId, null, view.planFingerprint, {
        importKeys: [],
        excludeKeys: [],
        mergeKeys: [],
        keepKeys: [],
        replaceKeys: [],
        ...decide(view),
      }),
    );
  };
  const list = () => asAlice(() => proposals.list(aliceId));
  const propose = (rowId: string, decision: BankRowDecision) =>
    asAlice(() =>
      proposals.propose(aliceId, PROPOSER, [
        { rowId, decision, reason: "Same shop and amount" },
      ]),
    );
  const cardOf = async (requestId: string) => {
    const request = await asAlice(() =>
      requests.getForUser(aliceId, requestId),
    );
    const action = await asAlice(() => proposals.buildCard(aliceId, request!));
    return action.descriptor as DecideBankRowDescriptor;
  };
  const proposedCard = async (decision: BankRowDecision) => {
    const [row] = (await list()).rows;
    expect(await propose(row.rowId, decision)).toEqual([
      { rowId: row.rowId, proposed: true },
    ]);
    return cardOf((await openRequest()).id);
  };
  const approve = (card: DecideBankRowDescriptor) =>
    asAlice(() => decisions.apply(aliceId, card));
  const approved = async (decision: BankRowDecision) => {
    await approve(await proposedCard(decision));
    return (await asAlice(() => decisions.list(aliceId)))[0];
  };

  beforeAll(async () => {
    process.env.ENCRYPTION_KEY = "integration-test-encryption-key-0123456789";
    harness = await createEnforcedIntegrationModule([
      BankSyncModule,
      BankRowDecisionsModule,
    ]);
    db = harness.owner;
    const get = harness.module.get.bind(harness.module);
    bankSync = get(BankSyncService, { strict: false });
    proposals = get(BankRowProposalsService, { strict: false });
    decisions = get(BankRowDecisionsService, { strict: false });
    requests = get(AiReviewRequestsService, { strict: false });
    connections = get(BankSyncConnectionsService, { strict: false });
    credentials = get(BankSyncCredentialsService, { strict: false });
    provider = get(EnableBankingProvider, { strict: false });
  });

  afterAll(async () => {
    await harness.close();
    delete process.env.ENCRYPTION_KEY;
  });

  beforeEach(async () => {
    jest.restoreAllMocks();
    await cleanTables(db, [
      "deleted_transactions",
      "bank_sync_decision_log",
      "ai_review_requests",
      "bank_sync_waiting_rows",
      "bank_sync_imported_transactions",
      "bank_sync_accounts",
      "bank_sync_connections",
      "bank_sync_credentials",
      "job_claims",
      "action_history",
      "transactions",
      "monthly_account_balances",
      "accounts",
      "payees",
      "users",
    ]);
    await db.query(
      `INSERT INTO currencies (code, name, symbol, decimal_places)
       VALUES ('PLN', 'Zloty', 'zl', 2) ON CONFLICT DO NOTHING`,
    );
    aliceId = (await createTestUserDirect(db, { firstName: "Alice" })).id;
    bobId = (await createTestUserDirect(db, { firstName: "Bob" })).id;
    accountId = (
      await createTestAccount(db, aliceId, {
        name: "Checking",
        currencyCode: "PLN",
        openingBalance: 1000,
        currentBalance: 1000,
      })
    ).id;
    const [connection] = await query<{ id: string }>(
      `INSERT INTO bank_sync_connections
         (user_id, provider, institution_name, institution_country, psu_type,
          status, external_session_id, valid_until)
       VALUES ($1, 'enable_banking', 'Test Bank', 'PL', 'personal', 'active',
               'session-1', CURRENT_TIMESTAMP + interval '30 days')
       RETURNING id`,
      [aliceId],
    );
    const [bank] = await query<{ id: string }>(
      `INSERT INTO bank_sync_accounts
         (user_id, connection_id, external_account_id, identification_hash,
          display_name, currency_code)
       VALUES ($1, $2, 'ext-1', 'hash-1', 'Main account', 'PLN')
       RETURNING id`,
      [aliceId, connection.id],
    );
    bankAccountId = bank.id;
    await asAlice(() =>
      credentials.save(aliceId, { applicationId: "app-1", privateKey: PEM }),
    );
    await asAlice(() =>
      bankSync.linkAccount(aliceId, bankAccountId, {
        accountId,
        syncFromDate: daysAgo(30),
      }),
    );
    jest.spyOn(provider, "fetchBalance").mockResolvedValue(null);
    bankReturns([bankRow()]);
    entryId = await enter();
  });

  describe("what waits", () => {
    it("a sync stores the row it held, with the entry it looks like", async () => {
      expect((await sync()).heldDuplicates).toBe(1);
      const listed = await list();
      expect(listed).toMatchObject({
        totalCount: 1,
        truncated: false,
        openPreviewFor: [],
      });
      expect(listed.rows[0]).toMatchObject({
        account: "Checking",
        bankRow: {
          date: daysAgo(3),
          payee: "Biedronka 123",
          currencyCode: "PLN",
        },
        registerEntry: { transactionId: entryId, date: daysAgo(5) },
        daysApart: 2,
        allowedDecisions: ["merge", "keep", "except"],
        proposal: "none",
      });
      // The bank's key never reaches the answer (INV-BANKSYNC-002).
      const [{ external_key }] = await query<{ external_key: string }>(
        `SELECT external_key FROM bank_sync_waiting_rows`,
      );
      expect(JSON.stringify(listed)).not.toContain(external_key);
    });

    it("a preview stores what it found, and the row keeps its id at the next one", async () => {
      await preview();
      const [first] = await waiting();
      expect(first.booking_date).toBe(daysAgo(3));
      await preview();
      expect(await waiting()).toEqual([first]);
      expect(await ledger()).toEqual([]);
    });

    it("a preview of an account that needs none stores nothing: looking does not stop the daily sync", async () => {
      bankReturns([]);
      await sync();
      bankReturns([bankRow()]);
      const view = await preview();
      expect(view.rows.map((row) => row.outcome)).toEqual([
        "possible_duplicate",
      ]);
      expect(await waiting()).toEqual([]);
    });

    it("a row left with Skip now that looks like nothing is not offered", async () => {
      await query(`DELETE FROM transactions`);
      await confirm();
      expect(await waiting()).toHaveLength(1);
      expect(await list()).toMatchObject({ rows: [], openPreviewFor: [] });
    });

    it("a row the bank no longer reports goes with a confirmed preview, and the proposal about it closes", async () => {
      await sync();
      const [row] = (await list()).rows;
      await propose(row.rowId, "merge");
      const card = await cardOf((await openRequest()).id);
      bankReturns([]);
      await sync();
      expect(await waiting()).toHaveLength(1);
      await confirm();
      expect(await waiting()).toEqual([]);
      expect((await openRequest()).status).toBe("rejected");
      expect((await list()).rows).toEqual([]);
      await expect(approve(card)).rejects.toMatchObject({ status: 409 });

      // Listed again, it waits under its id, and nobody turned it down.
      bankReturns([bankRow()]);
      await sync();
      expect((await list()).rows).toMatchObject([
        { rowId: row.rowId, proposal: "none" },
      ]);
    });

    it("names an account whose rows were stored before their content was, until a preview fills it in", async () => {
      await sync();
      await query(
        `UPDATE bank_sync_waiting_rows SET amount = NULL, currency_code = NULL`,
      );
      await query(`UPDATE bank_sync_accounts SET held_duplicate_count = 0`);
      expect(await list()).toMatchObject({
        rows: [],
        openPreviewFor: ["Checking"],
      });
      await preview();
      expect(await list()).toMatchObject({
        totalCount: 1,
        openPreviewFor: [],
      });
    });

    it("names an account whose held rows were counted before they were stored", async () => {
      await sync();
      await query(`DELETE FROM bank_sync_waiting_rows`);
      await query(`UPDATE bank_sync_accounts SET waiting_row_count = 0`);
      expect(await list()).toMatchObject({
        rows: [],
        openPreviewFor: ["Checking"],
      });
    });

    it("removing the connection clears them and closes the proposals", async () => {
      await sync();
      const [row] = (await list()).rows;
      await propose(row.rowId, "merge");
      const [{ connection_id }] = await query<{ connection_id: string }>(
        `SELECT connection_id FROM bank_sync_accounts`,
      );
      jest.spyOn(provider, "revokeSession").mockResolvedValue(undefined);
      await asAlice(() => connections.disconnect(aliceId, connection_id));
      expect(await waiting()).toEqual([]);
      expect((await openRequest()).status).toBe("rejected");
    });

    it("unlinking the bank account clears them", async () => {
      await sync();
      await asAlice(() =>
        bankSync.linkAccount(aliceId, bankAccountId, { accountId: null }),
      );
      expect(await waiting()).toEqual([]);
    });
  });

  describe("a proposal (INV-BANKSYNC-006)", () => {
    it("changes nothing in the register or the ledger, and one is open per row", async () => {
      await sync();
      const before = await entry();
      const [row] = (await list()).rows;
      await propose(row.rowId, "merge");
      expect(await entry()).toEqual(before);
      expect(await ledger()).toEqual([]);
      expect((await list()).rows[0].proposal).toBe("waiting");
      const [second] = await propose(row.rowId, "keep");
      expect(second).toMatchObject({ proposed: false });
      expect(second.error).toContain("already waits");
    });

    it("refuses a merge into a reconciled entry, and allows keeping it", async () => {
      await query(`UPDATE transactions SET status = 'RECONCILED'`);
      await sync();
      const [row] = (await list()).rows;
      expect(row.allowedDecisions).toEqual(["keep", "except"]);
      expect((await propose(row.rowId, "merge"))[0].proposed).toBe(false);
      expect((await propose(row.rowId, "keep"))[0].proposed).toBe(true);
    });

    it("another user sees no row, and can neither propose about it nor undo", async () => {
      const log = await (async () => {
        await sync();
        return approved("merge");
      })();
      bankReturns([bankRow({ entryReference: "r2", amount: "70.00" })]);
      await enter({ amount: -70 });
      await sync();
      const [row] = await waiting();
      expect(await asBob(() => proposals.list(bobId))).toMatchObject({
        rows: [],
      });
      const [result] = await asBob(() =>
        proposals.propose(bobId, PROPOSER, [
          { rowId: row.id, decision: "merge" },
        ]),
      );
      expect(result.proposed).toBe(false);
      await expect(
        asBob(() => decisions.undo(bobId, log.id)),
      ).rejects.toMatchObject({ status: 404 });
    });
  });

  describe("an approval", () => {
    it("merge: the entry takes the bank's date, reference and Cleared, and the next sync is clean", async () => {
      await sync();
      const log = await approved("merge");
      expect(await entry()).toEqual({
        date: daysAgo(3),
        status: "CLEARED",
        reference_number: "BANK-REF",
        description: "Groceries",
      });
      expect(await ledger()).toEqual([
        { transaction_id: entryId, excluded: false },
      ]);
      expect(await waiting()).toEqual([]);
      expect((await bankAccount()).held).toBe(0);
      expect((await openRequest()).status).toBe("applied");
      expect(log).toMatchObject({
        decision: "merge",
        assistantSource: "mcp",
        assistantName: "Claude Desktop",
        transactionId: entryId,
        before: { date: daysAgo(5), reference: null, status: "UNRECONCILED" },
        after: {
          date: daysAgo(3),
          reference: "BANK-REF",
          status: "CLEARED",
        },
        undoneAt: null,
      });
      expect(await sync()).toMatchObject({ imported: 0, heldDuplicates: 0 });
    });

    it("counts the possible duplicates that still wait, beside a row that was skipped", async () => {
      bankReturns([
        bankRow(),
        bankRow({ entryReference: "skipped", amount: "9.00" }),
      ]);
      await confirm();
      expect(await waiting()).toHaveLength(2);
      expect((await bankAccount()).held).toBe(1);
      // The skipped row comes to look like an entry, and is decided first.
      await enter({ amount: -9 });
      const skipped = (await list()).rows.find(
        (row) => row.bankRow.amount === "-9.0000",
      )!;
      await propose(skipped.rowId, "keep");
      await approve(await cardOf((await openRequest()).id));
      expect(await waiting()).toHaveLength(1);
      expect((await bankAccount()).held).toBe(1);
      await approved("keep");
      expect(await waiting()).toEqual([]);
      expect((await bankAccount()).held).toBe(0);
    });

    it("keep links the entry as it is; except writes an exception", async () => {
      await sync();
      const before = await entry();
      await approved("keep");
      expect(await entry()).toEqual(before);
      expect(await ledger()).toEqual([
        { transaction_id: entryId, excluded: false },
      ]);

      bankReturns([bankRow({ entryReference: "r2", amount: "70.00" })]);
      const other = await enter({ amount: -70 });
      await sync();
      const otherBefore = await entry(other);
      await approved("except");
      expect(await entry(other)).toEqual(otherBefore);
      expect(await ledger()).toContainEqual({
        transaction_id: null,
        excluded: true,
      });
    });

    it("writes nothing when the entry changed after the proposal", async () => {
      await sync();
      const card = await proposedCard("merge");
      await query(`UPDATE transactions SET reference_number = 'MINE'`);
      await expect(approve(card)).rejects.toMatchObject({ status: 409 });
      await expect(cardOf(card.aiReviewRequestId)).rejects.toMatchObject({
        status: 409,
      });
      expect(await entry()).toMatchObject({
        date: daysAgo(5),
        reference_number: "MINE",
      });
      expect(await ledger()).toEqual([]);
      expect((await openRequest()).status).toBe("proposed");
      expect(await waiting()).toHaveLength(1);
    });

    it("writes nothing once the person dismissed the proposal", async () => {
      await sync();
      const card = await proposedCard("merge");
      await asAlice(() => requests.dismiss(aliceId, card.aiReviewRequestId));
      const before = await entry();
      await expect(approve(card)).rejects.toMatchObject({ status: 409 });
      expect(await entry()).toEqual(before);
      expect(await ledger()).toEqual([]);
      expect((await list()).rows[0].proposal).toBe("dismissed");
    });

    it("of two identical rows each keeps the entry its proposal named", async () => {
      const second = await enter();
      bankReturns([bankRow(), bankRow({ entryReference: "r2" })]);
      await sync();
      const [one, two] = (await list()).rows;
      expect(
        [one, two].map((row) => row.registerEntry.transactionId).sort(),
      ).toEqual([entryId, second].sort());
      await propose(one.rowId, "except");
      const except = await cardOf((await openRequest()).id);
      await propose(two.rowId, "merge");
      const merge = await cardOf((await openRequest()).id);
      await approve(except);
      await approve(merge);
      expect(await entry(two.registerEntry.transactionId)).toMatchObject({
        status: "CLEARED",
      });
      expect(await entry(one.registerEntry.transactionId)).toMatchObject({
        status: "UNRECONCILED",
      });
    });

    it("refuses a merge card whose entry became a split since: its date would not move", async () => {
      await sync();
      const card = await proposedCard("merge");
      await query(`UPDATE transactions SET is_split = true`);
      await expect(approve(card)).rejects.toMatchObject({ status: 409 });
      expect(await ledger()).toEqual([]);
    });

    it("two approvals of one card at once write once", async () => {
      await sync();
      const card = await proposedCard("merge");
      const results = await Promise.allSettled([approve(card), approve(card)]);
      expect(results.map((r) => r.status).sort()).toEqual([
        "fulfilled",
        "rejected",
      ]);
      expect(await ledger()).toHaveLength(1);
      expect(await asAlice(() => decisions.list(aliceId))).toHaveLength(1);
    });
  });

  describe("an undo", () => {
    const undo = (id: string) => asAlice(() => decisions.undo(aliceId, id));

    it("of a merge puts the entry back and the next sync offers the row again", async () => {
      await sync();
      const before = await entry();
      const log = await approved("merge");
      // A later clean sync moved the window past the row.
      bankReturns([]);
      await sync();
      const undone = await undo(log.id);
      expect(undone.waitsAgain).toBe(true);
      expect(undone.entry.undoneAt).not.toBeNull();
      expect(await entry()).toEqual(before);
      expect(await ledger()).toEqual([]);
      expect(await waiting()).toHaveLength(1);
      expect((await bankAccount()).held).toBe(1);
      expect((await list()).rows[0]).toMatchObject({
        registerEntry: { transactionId: entryId },
        proposal: "none",
      });
      const read = jest
        .spyOn(provider, "fetchTransactions")
        .mockResolvedValue([bankRow()]);
      expect((await sync()).heldDuplicates).toBe(1);
      const [, dateFrom] = /"dateFrom":"([\d-]+)"/.exec(
        JSON.stringify(read.mock.calls[0]),
      )!;
      expect(dateFrom <= daysAgo(3)).toBe(true);
    });

    it("reaches a row older than the overlap of the last sync", async () => {
      await query(`DELETE FROM transactions`);
      entryId = await enter({ date: daysAgo(21) });
      bankReturns([bankRow({ bookingDate: daysAgo(20) })]);
      await sync();
      const log = await approved("merge");
      bankReturns([]);
      await sync();
      const success = (await bankAccount()).last_success_at;
      expect((await undo(log.id)).waitsAgain).toBe(true);
      const read = jest
        .spyOn(provider, "fetchTransactions")
        .mockResolvedValue([bankRow({ bookingDate: daysAgo(20) })]);
      const readFrom = () =>
        /"dateFrom":"([\d-]+)"/.exec(JSON.stringify(read.mock.lastCall))![1];
      await preview();
      expect(readFrom()).toBe(daysAgo(21));

      // Decided again, the account is where it was: no wider read is left over.
      expect((await bankAccount()).last_success_at).toEqual(success);
      await approved("merge");
      expect((await bankAccount()).held).toBe(0);
      await sync();
      expect(readFrom() > daysAgo(20)).toBe(true);
    });

    it("of a row whose transaction is gone by now offers it as new until it is imported", async () => {
      await query(`DELETE FROM transactions`);
      entryId = await enter({ date: daysAgo(21) });
      bankReturns([bankRow({ bookingDate: daysAgo(20) })]);
      await sync();
      const log = await approved("keep");
      await sync();
      await query(`DELETE FROM transactions`);
      expect((await undo(log.id)).waitsAgain).toBe(true);

      expect((await preview()).rows.map((row) => row.outcome)).toEqual(["new"]);
      expect(await waiting()).toHaveLength(1);
      const outcome = await confirm((view) => ({
        importKeys: [view.rows[0].externalKey!],
      }));
      expect(outcome.imported).toBe(1);
      expect(await waiting()).toEqual([]);
      expect((await bankAccount()).held).toBe(0);
    });

    it("keeps what else the wider read found within reach, once the row is decided", async () => {
      await query(`DELETE FROM transactions`);
      entryId = await enter({ date: daysAgo(31) });
      bankReturns([bankRow({ bookingDate: daysAgo(30) })]);
      await sync();
      const log = await approved("merge");
      await sync();
      expect((await undo(log.id)).waitsAgain).toBe(true);
      const late = bankRow({
        entryReference: "late",
        amount: "7.00",
        bookingDate: daysAgo(25),
      });
      bankReturns([bankRow({ bookingDate: daysAgo(30) }), late]);
      const outcomes = async () =>
        (await preview()).rows.map((row) => row.outcome).sort();
      expect(await outcomes()).toEqual(["new", "possible_duplicate"]);

      await confirm((view) => ({
        mergeKeys: [
          view.rows.find((r) => r.outcome === "possible_duplicate")!
            .externalKey!,
        ],
      }));
      const read = jest.spyOn(provider, "fetchTransactions");
      expect(await outcomes()).toContain("new");
      expect(JSON.stringify(read.mock.lastCall)).toContain(daysAgo(26));
    });

    it("leaves no row behind that became too old to read again", async () => {
      await sync();
      const log = await approved("merge");
      expect((await undo(log.id)).waitsAgain).toBe(true);
      await query(`UPDATE bank_sync_waiting_rows SET booking_date = $1`, [
        daysAgo(95),
      ]);
      const read = jest
        .spyOn(provider, "fetchTransactions")
        .mockResolvedValue([]);
      await sync();
      expect(JSON.stringify(read.mock.lastCall)).not.toContain(daysAgo(95));
      await confirm();
      expect(await waiting()).toEqual([]);
      expect((await bankAccount()).held).toBe(0);
    });

    it("of a row older than banks serve is undone, and does not wait", async () => {
      await query(`DELETE FROM transactions`);
      await asAlice(() =>
        bankSync.linkAccount(aliceId, bankAccountId, {
          accountId,
          syncFromDate: daysAgo(200),
        }),
      );
      entryId = await enter({ date: daysAgo(100) });
      bankReturns([bankRow({ bookingDate: daysAgo(100) })]);
      await sync();
      const log = await approved("merge");
      expect((await undo(log.id)).waitsAgain).toBe(false);
      expect(await waiting()).toEqual([]);
      expect(await entry()).toMatchObject({ status: "UNRECONCILED" });

      // A bank that lists it after all does not get it imported unasked.
      await query(`DELETE FROM transactions`);
      await query(`UPDATE bank_sync_accounts SET last_success_at = NULL`);
      expect((await sync()).imported).toBe(0);
      expect(await waiting()).toHaveLength(1);
    });

    it.each([
      ["the same bank", "hash-1", true],
      ["another bank", "hash-other", false],
    ])("after %s was connected to the account", async (_bank, hash, waits) => {
      await sync();
      const log = await approved("except");
      await query(`DELETE FROM bank_sync_connections`);
      await query(`DELETE FROM transactions`);
      const [{ id: connectionId }] = await query<{ id: string }>(
        `INSERT INTO bank_sync_connections
           (user_id, provider, institution_name, institution_country, psu_type,
            status, external_session_id, valid_until)
         VALUES ($1, 'enable_banking', 'Test Bank', 'PL', 'personal', 'active',
                 'session-2', CURRENT_TIMESTAMP + interval '30 days')
         RETURNING id`,
        [aliceId],
      );
      [{ id: bankAccountId }] = await query<{ id: string }>(
        `INSERT INTO bank_sync_accounts
           (user_id, connection_id, external_account_id, identification_hash,
            display_name, currency_code, account_id, sync_from_date,
            last_success_at)
         VALUES ($1, $2, 'ext-2', $5, 'Main account', 'PLN', $3, $4, now())
         RETURNING id`,
        [aliceId, connectionId, accountId, daysAgo(30), hash],
      );
      expect((await undo(log.id)).waitsAgain).toBe(waits);
      expect(await waiting()).toHaveLength(waits ? 1 : 0);
      if (waits) expect((await sync()).imported).toBe(0);
    });

    it("of keep and except releases the bank row and leaves the entry", async () => {
      await sync();
      for (const decision of ["keep", "except"] as const) {
        const before = await entry();
        const log = await approved(decision);
        expect((await undo(log.id)).waitsAgain).toBe(true);
        expect(await ledger()).toEqual([]);
        expect(await entry()).toEqual(before);
      }
    });

    describe("of an exception taken back in the preview", () => {
      const takeBack = async () => {
        const [{ external_key }] = await query<{ external_key: string }>(
          `SELECT external_key FROM bank_sync_imported_transactions`,
        );
        expect(
          await asAlice(() =>
            bankSync.removeExceptions(aliceId, bankAccountId, [external_key]),
          ),
        ).toEqual({ removed: 1 });
      };
      /** Everything an undo could write. */
      const state = async () => ({
        ledger: await query(`SELECT * FROM bank_sync_imported_transactions`),
        log: await query(`SELECT * FROM bank_sync_decision_log ORDER BY id`),
        waiting: await query(`SELECT * FROM bank_sync_waiting_rows`),
        bank: await query(`SELECT * FROM bank_sync_accounts`),
        entry: await query(`SELECT * FROM transactions`),
      });

      it("is refused and writes nothing", async () => {
        await sync();
        const log = await approved("except");
        await takeBack();
        const before = await state();
        await expect(undo(log.id)).rejects.toMatchObject({ status: 409 });
        expect(await state()).toEqual(before);
      });

      it("does not delete a newer exception for the same bank row", async () => {
        await sync();
        const first = await approved("except");
        await takeBack();
        await sync();
        const second = await approved("except");
        expect(second.id).not.toBe(first.id);
        const before = await state();
        expect(before.ledger).toHaveLength(1);
        await expect(undo(first.id)).rejects.toMatchObject({ status: 409 });
        expect(await state()).toEqual(before);

        // The newer one still undoes its own.
        await undo(second.id);
        expect(await ledger()).toEqual([]);
      });
    });

    it.each([
      ["reconciled", `UPDATE transactions SET status = 'RECONCILED'`],
      ["edited", `UPDATE transactions SET reference_number = 'X'`],
      ["deleted", `DELETE FROM transactions`],
      ["split", `UPDATE transactions SET is_split = true`],
      [
        "moved to another account",
        `UPDATE transactions SET account_id =
           (SELECT id FROM accounts WHERE name = 'Other')`,
      ],
    ])(
      "of a merge whose entry was %s since is refused and writes nothing",
      async (_name, change) => {
        await createTestAccount(db, aliceId, {
          name: "Other",
          currencyCode: "PLN",
        });
        await sync();
        const log = await approved("merge");
        await query(change);
        const before = await entry();
        await expect(undo(log.id)).rejects.toMatchObject({ status: 409 });
        expect(await entry()).toEqual(before);
        expect(await ledger()).toHaveLength(1);
        expect(await waiting()).toEqual([]);
      },
    );

    it("made while a sync reads the bank is not overwritten by that sync", async () => {
      await query(`DELETE FROM transactions`);
      entryId = await enter({ date: daysAgo(21) });
      bankReturns([bankRow({ bookingDate: daysAgo(20) })]);
      await sync();
      const log = await approved("merge");
      bankReturns([]);
      await sync();
      jest
        .spyOn(provider, "fetchTransactions")
        .mockImplementationOnce(async () => {
          expect((await undo(log.id)).waitsAgain).toBe(true);
          return [];
        });
      await sync();
      expect(await waiting()).toHaveLength(1);
      expect((await bankAccount()).held).toBe(1);
      const read = jest.spyOn(provider, "fetchTransactions");
      await sync();
      expect(JSON.stringify(read.mock.lastCall)).toContain(daysAgo(21));
    });

    it("made while a preview is built is not dropped by what the preview stores", async () => {
      await sync();
      const log = await approved("merge");
      const previewer = harness.module.get(BankSyncPreviewService, {
        strict: false,
      });
      const build = previewer.build.bind(previewer);
      jest.spyOn(previewer, "build").mockImplementationOnce(async (input) => {
        const view = await build(input);
        await undo(log.id);
        return view;
      });
      await preview();
      expect(await waiting()).toHaveLength(1);
      expect((await bankAccount()).held).toBe(1);
    });

    it("happens once, also when asked twice at the same time", async () => {
      await sync();
      const log = await approved("merge");
      const results = await Promise.allSettled([undo(log.id), undo(log.id)]);
      expect(results.map((r) => r.status).sort()).toEqual([
        "fulfilled",
        "rejected",
      ]);
      expect((await bankAccount()).held).toBe(1);
      await expect(undo(log.id)).rejects.toMatchObject({ status: 409 });
    });
  });
});

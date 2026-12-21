import { Global, Module } from "@nestjs/common";
import { TestingModule } from "@nestjs/testing";
import { DataSource } from "typeorm";

// The securities graph must be evaluated before anything that reaches
// HoldingsService (see holding-concurrent-trades.integration.spec.ts).
import { SecuritiesModule } from "@/securities/securities.module";
import { SecuritiesService } from "@/securities/securities.service";
import {
  Account,
  AccountSubType,
  AccountType,
} from "@/accounts/entities/account.entity";
import { settlePendingHistoryWrites } from "@/action-history/action-history.service";
import { AiModule } from "@/ai/ai.module";
import type { StoredAiReviewTradeProposal } from "@/ai-review/ai-review-work.types";
import { AiReviewModule } from "@/ai-review/ai-review.module";
import { AiReviewQueueModule } from "@/ai-review/ai-review-queue.module";
import { EVENT_BUS } from "@/common/events/event-bus.interface";
import { MemoryEventBus } from "@/common/events/memory-event-bus";
import { JobClaimModule } from "@/common/jobs/job-claim.module";
import { withUserContext } from "@/common/db/with-context";
import { EncryptionService } from "@/common/encryption/encryption.service";
import { EmailReceiptsModule } from "@/email-receipts/email-receipts.module";
import {
  ImapMailboxClient,
  type FetchSinceResult,
} from "@/email-receipts/imap/imap-mailbox-client";
import { EmailReceiptParsersService } from "@/email-receipts/parsers/email-receipt-parsers.service";
import { EmailReceiptsService } from "@/email-receipts/receipts/email-receipts.service";
import { EmailReceiptPollService } from "@/email-receipts/poll/email-receipt-poll.service";
import { ScheduledTransactionsService } from "@/scheduled-transactions/scheduled-transactions.service";
import { TransactionRulesModule } from "@/transaction-rules/transaction-rules.module";
import { TransactionsModule } from "@/transactions/transactions.module";

import {
  cleanTables,
  createEnforcedIntegrationModule,
  createTestUserDirect,
  EnforcedIntegrationHarness,
} from "../helpers/integration-setup";
import { createTestAccount } from "../helpers/test-factories";

/** The in-process event bus a `single` deployment binds, without the app's module. */
@Global()
@Module({
  providers: [{ provide: EVENT_BUS, useClass: MemoryEventBus }, MemoryEventBus],
  exports: [EVENT_BUS],
})
class TestEventBusModule {}

/**
 * Two people, one mailbox (docs/specs/email-receipt-trade-forwarder.md): an
 * account rule's `forwardedBy` is the address Gmail's automatic forwarding
 * names in `X-Forwarded-For`, and an `ignore` rule drops the second person's
 * copy of one trade. The numbered cases are the approved acceptance examples.
 * Real poll, pipeline and card against a PostgreSQL that enforces RLS.
 *
 * Synthetic data only: example.com addresses and invented names.
 */
describe("email receipts: accounts chosen by who forwarded the email (integration)", () => {
  jest.setTimeout(180000);

  const MAILBOX_LOGIN = "shared-mailbox@example.com";
  const DAN = "dan@example.com";
  const SANDI = "sandi@example.com";
  const SENT = "Tue, 8 Dec 2026 16:28:50 +0000";
  let harness: EnforcedIntegrationHarness;
  let module: TestingModule;
  let db: DataSource;
  let poller: EmailReceiptPollService;
  let parsers: EmailReceiptParsersService;
  let receipts: EmailReceiptsService;
  let imap: ImapMailboxClient;
  let encryption: EncryptionService;

  let userId: string;
  let mailboxId: string;
  let accounts: Record<string, string>;
  let uid: number;
  let messageNumber: number;

  const asUser = <T>(fn: () => Promise<T>) => withUserContext(userId, fn);

  const buy = (account: string, time?: string, nickname?: string) => [
    "Your order has been filled",
    ...(nickname ? [`Account nickname: ${nickname}`] : []),
    `Account: ${account}`,
    "Type: Buy",
    "Symbol: AAPL",
    "Shares: 10",
    "Average price: $200.00",
    "Total cost: $2,000.00",
    ...(time ? [`Time: ${time}`] : []),
  ];
  const dividend = (account: string) => [
    "You earned a dividend",
    "Type: Dividend",
    "Symbol: AAPL",
    "Total cost: $66.25",
    `Account: ${account}`,
  ];

  /** The broker's own email as Gmail forwards it: From and Date kept, the header added. */
  const email = (
    lines: readonly string[],
    forwarder: string | null,
    mailbox = MAILBOX_LOGIN,
  ) =>
    Buffer.from(
      [
        ...(forwarder === null
          ? []
          : [
              `X-Forwarded-To: ${mailbox}`,
              `X-Forwarded-For: ${forwarder} ${mailbox}`,
            ]),
        "From: Wealthsimple <notifications@o.wealthsimple.com>",
        `To: ${forwarder ?? MAILBOX_LOGIN}`,
        `Subject: ${lines[0]}`,
        `Date: ${SENT}`,
        `Message-ID: <m${++messageNumber}@wealthsimple.com>`,
        "Content-Type: text/plain; charset=utf-8",
        "",
        ...lines,
        "",
      ].join("\r\n"),
    );

  async function poll(...sources: Buffer[]) {
    const messages = sources.map((source) => ({
      uid: String(++uid),
      source,
      internalDate: new Date("2026-12-18T10:00:00Z"),
      size: source.length,
    }));
    const result: FetchSinceResult = {
      uidValidity: "1001",
      messages,
      skipped: [],
      highestUid: String(uid),
    };
    jest.spyOn(imap, "fetchSince").mockResolvedValueOnce(result);
    await asUser(() =>
      poller.pollMailbox(userId, mailboxId, { requireEnabled: true }),
    );
  }

  /** The emails in arrival order, and the account name and date each open proposal names. */
  async function state() {
    const emails = await db.query(
      `SELECT auto_forwarded_by, forwarded_by, status, status_reason
         FROM email_receipts ORDER BY uid`,
    );
    const requests: { proposal: StoredAiReviewTradeProposal }[] =
      await db.query(
        `SELECT proposal FROM ai_review_requests
        WHERE status = 'proposed' ORDER BY created_at`,
      );
    const name = (id: string) =>
      Object.keys(accounts).find((key) => accounts[key] === id);
    const proposals = requests.map(({ proposal }) => {
      // Verify the signed card and the input used to rebuild it on approval.
      expect(proposal.action.descriptor).toMatchObject({
        type: "create_investment_transaction",
        accountId: proposal.trade.accountId,
        transactionDate: proposal.trade.date,
      });
      return {
        account: name(proposal.trade.accountId),
        day: proposal.trade.date,
      };
    });
    return { emails, proposals };
  }

  const profile = (
    accountRules: unknown[],
    defaultAccountId?: string,
    accountPatterns: string[] = ["Account: {account}"],
  ) =>
    asUser(() =>
      parsers.create(userId, {
        name: "Wealthsimple",
        fromDomains: ["wealthsimple.com"],
        definition: {
          version: 2,
          trade: {
            account: accountPatterns,
            action: ["Type: {action}"],
            symbol: ["Symbol: {symbol}"],
            quantity: ["Shares: {quantity}"],
            price: ["Average price: {amount}"],
            total: ["Total cost: {amount}"],
            date: ["Time: {date}"],
            accountRules,
            ...(defaultAccountId ? { defaultAccountId } : {}),
          },
        },
      } as never),
    );

  const approvedRules = () => [
    { match: "RRSP", forwardedBy: DAN, accountId: accounts["Dan RRSP"] },
    { match: "RRSP", forwardedBy: SANDI, accountId: accounts["Sandi RRSP"] },
    { match: "TFSA", forwardedBy: DAN, accountId: accounts["Dan TFSA"] },
    { match: "TFSA", forwardedBy: SANDI, accountId: accounts["Sandi TFSA"] },
    {
      match: "Spousal RRSP",
      forwardedBy: SANDI,
      accountId: accounts["Sandi Spousal RRSP"],
    },
    { match: "Spousal RRSP", forwardedBy: DAN, ignore: true },
  ];

  beforeAll(async () => {
    process.env.JWT_SECRET ??= "integration-test-secret";
    process.env.ENCRYPTION_KEY ??= "x".repeat(40);
    harness = await createEnforcedIntegrationModule([
      SecuritiesModule,
      JobClaimModule,
      TransactionsModule,
      TransactionRulesModule,
      AiReviewModule,
      AiReviewQueueModule,
      AiModule,
      EmailReceiptsModule,
      TestEventBusModule,
    ]);
    module = harness.module;
    db = harness.owner;
    poller = module.get(EmailReceiptPollService);
    parsers = module.get(EmailReceiptParsersService);
    receipts = module.get(EmailReceiptsService);
    imap = module.get(ImapMailboxClient);
    encryption = module.get(EncryptionService);
    // The harness stubs ScheduledTransactionsService with `{}`; the trade card
    // asks it whether the trade pays a scheduled occurrence. None does here.
    Object.assign(module.get(ScheduledTransactionsService), {
      findInvestmentOccurrenceForTrade: async () => null,
    });
  });

  afterAll(async () => {
    await settlePendingHistoryWrites();
    await harness.close();
  });

  beforeEach(async () => {
    jest.restoreAllMocks();
    // A poll a test does not feed fails at once, as it would against a closed
    // port. Unstubbed, it dials the fixture host 8.8.8.8:993 for real and
    // waits out IMAP_CONNECTION_TIMEOUT_MS (30s) before failing the same way.
    jest
      .spyOn(imap, "fetchSince")
      .mockRejectedValue(new Error("no IMAP fetch was stubbed for this poll"));
    await settlePendingHistoryWrites();
    await cleanTables(db, [
      "single_use_tokens",
      "job_claims",
      "ai_review_requests",
      "email_receipts",
      "email_receipt_parsers",
      "email_receipt_mailboxes",
      "action_history",
      "investment_transactions",
      "holdings",
      "securities",
      "transaction_splits",
      "transactions",
      "monthly_account_balances",
      "payees",
      "categories",
      "accounts",
      "users",
    ]);
    await db.query(
      `INSERT INTO currencies (code, name, symbol, decimal_places) VALUES ('USD', 'US Dollar', '$', 2) ON CONFLICT DO NOTHING`,
    );
    userId = (await createTestUserDirect(db, { firstName: "Dan", email: DAN }))
      .id;
    uid = 40;
    messageNumber = 0;
    accounts = {};
    for (const name of [
      "Dan RRSP",
      "Sandi RRSP",
      "Dan TFSA",
      "Sandi TFSA",
      "Sandi Spousal RRSP",
    ]) {
      const make = async (label: string) =>
        (
          await createTestAccount(db, userId, {
            name: label,
            currencyCode: "USD",
            openingBalance: 0,
            currentBalance: 0,
          })
        ).id;
      const cash = await make(`${name} - Cash`);
      const brokerage = await make(name);
      await db.manager.update(Account, cash, {
        accountType: AccountType.INVESTMENT,
        accountSubType: AccountSubType.INVESTMENT_CASH,
        linkedAccountId: brokerage,
      });
      await db.manager.update(Account, brokerage, {
        accountType: AccountType.INVESTMENT,
        accountSubType: AccountSubType.INVESTMENT_BROKERAGE,
        linkedAccountId: cash,
      });
      accounts[name] = brokerage;
    }
    await asUser(() =>
      module.get(SecuritiesService).create(userId, {
        symbol: "AAPL",
        name: "Apple Inc.",
        securityType: "STOCK",
        currencyCode: "USD",
        // This fixture only needs the ticker and currency, never live quotes.
        skipPriceUpdates: true,
      }),
    );
    const [mailbox] = await db.query(
      `INSERT INTO email_receipt_mailboxes
         (user_id, host, port, security, username, password_enc, enabled, ai_mode, auto_apply)
       VALUES ($1, '8.8.8.8', 993, 'tls', $2, $3, true, 'off', false)
       RETURNING id`,
      [userId, MAILBOX_LOGIN, encryption.encrypt("app-password-for-tests")],
    );
    mailboxId = mailbox.id;
  });

  it("hides the seeded mailbox from the runtime connection without a user scope", async () => {
    expect(
      await harness.app.query("SELECT id FROM email_receipt_mailboxes"),
    ).toEqual([]);
  });

  const NO_ACCOUNT = {
    status: "parse_failed",
    status_reason: "trade_no_account",
  };

  describe("with one rule per person", () => {
    beforeEach(() => profile(approvedRules()));

    it.each([
      [1, "RRSP", DAN, "Dan RRSP"],
      [2, "RRSP", SANDI, "Sandi RRSP"],
      [3, "TFSA", "Sandi@Example.com", "Sandi TFSA"],
    ])("example %i: %s from %s", async (_n, text, from, expected) => {
      await poll(email(buy(text), from));
      const { emails, proposals } = await state();
      expect(proposals.map((p) => p.account)).toEqual([expected]);
      // The sender is the broker's still: no hand forward is recorded.
      expect(emails[0]).toMatchObject({
        auto_forwarded_by: from.toLowerCase(),
        forwarded_by: null,
        status: "review",
      });
    });

    it("example 4: someone else's email chooses no account", async () => {
      await poll(email(buy("RRSP"), "someone@example.com"));
      const { emails, proposals } = await state();
      expect(proposals).toEqual([]);
      expect(emails[0]).toMatchObject(NO_ACCOUNT);
    });

    it("example 5: no header, or one for another mailbox, chooses no account", async () => {
      await poll(
        email(buy("RRSP"), null),
        email(buy("RRSP"), DAN, "other@example.com"),
      );
      const { emails, proposals } = await state();
      expect(proposals).toEqual([]);
      expect(emails).toHaveLength(2);
      for (const row of emails) {
        expect(row).toMatchObject({ ...NO_ACCOUNT, auto_forwarded_by: null });
      }
    });

    it("an email forwarded through several people chooses no account and records no forwarder", async () => {
      // Sandi's Gmail forwarded to Dan's, which forwarded to the mailbox.
      await poll(email(buy("RRSP"), `${SANDI} ${DAN}`));
      const { emails, proposals } = await state();
      expect(proposals).toEqual([]);
      expect(emails[0]).toMatchObject({
        ...NO_ACCOUNT,
        auto_forwarded_by: null,
      });
    });

    it("an email with two X-Forwarded-For headers chooses no account and records no forwarder", async () => {
      // Each hop added its own header; the second one alone would name Dan.
      const twice = Buffer.concat([
        Buffer.from(`X-Forwarded-For: ${SANDI} ${DAN}\r\n`),
        email(buy("RRSP"), DAN),
      ]);
      await poll(twice);
      const { emails, proposals } = await state();
      expect(proposals).toEqual([]);
      expect(emails[0]).toMatchObject({
        ...NO_ACCOUNT,
        auto_forwarded_by: null,
      });
    });

    it("example 6: a trade keeps the day the email prints", async () => {
      await poll(email(buy("RRSP", "December 8, 2026 12:04 EST"), DAN));
      expect((await state()).proposals).toEqual([
        { account: "Dan RRSP", day: "2026-12-08" },
      ]);
    });

    it("example 7: a dividend with no day takes the day it was sent, not the day it was read", async () => {
      await poll(email(dividend("TFSA"), SANDI));
      expect((await state()).proposals).toEqual([
        { account: "Sandi TFSA", day: "2026-12-08" },
      ]);
    });

    it("example 9: the same buy by both people is two trades, one each", async () => {
      await poll(email(buy("RRSP"), DAN), email(buy("RRSP"), SANDI));
      expect((await state()).proposals.map((p) => p.account).sort()).toEqual([
        "Dan RRSP",
        "Sandi RRSP",
      ]);
    });

    it.each([
      [10, "a trade", buy, [SANDI, DAN]],
      [11, "a trade, the ignored copy first", buy, [DAN, SANDI]],
      [12, "a dividend", dividend, [SANDI, DAN]],
    ])(
      "example %i: both copies of %s propose one",
      async (_n, _what, body, order) => {
        // Two polls, so the order of arrival is the order of reading.
        for (const from of order) {
          await poll(email(body("Spousal RRSP"), from));
        }
        const { emails, proposals } = await state();
        expect(proposals.map((p) => p.account)).toEqual(["Sandi Spousal RRSP"]);
        expect(
          emails.find(
            (e: { auto_forwarded_by: string }) => e.auto_forwarded_by === DAN,
          ),
        ).toMatchObject({
          status: "ignored",
          status_reason: "trade_rule_ignored",
        });
      },
    );

    it("example 13: the ignored copy alone proposes nothing and says why", async () => {
      await poll(email(buy("Spousal RRSP"), DAN));
      const { emails, proposals } = await state();
      expect(proposals).toEqual([]);
      expect(emails).toHaveLength(1);
      expect(emails[0]).toMatchObject({
        status: "ignored",
        status_reason: "trade_rule_ignored",
      });
    });

    it("example 14: two identical buys, four emails, are two trades", async () => {
      const copies = [SANDI, DAN, SANDI, DAN];
      await poll(...copies.map((from) => email(buy("Spousal RRSP"), from)));
      expect((await state()).proposals.map((p) => p.account)).toEqual([
        "Sandi Spousal RRSP",
        "Sandi Spousal RRSP",
      ]);
    });

    it("books a matched trade without asking only when the mailbox switch is on", async () => {
      await db.query(`UPDATE email_receipt_mailboxes SET auto_apply = true`);
      await poll(email(buy("RRSP"), SANDI), email(buy("Spousal RRSP"), DAN));
      const trades = await db.query(
        `SELECT account_id FROM investment_transactions`,
      );
      expect(trades).toEqual([{ account_id: accounts["Sandi RRSP"] }]);
    });
  });

  it("a default account is never used once any rule names a forwarder", async () => {
    await profile(approvedRules(), accounts["Dan RRSP"]);
    // The account line cannot be read, as after the broker rewords it, and the
    // forwarder is either unknown or unreadable: still nobody's account.
    await poll(
      email(buy("Something else"), SANDI),
      email(
        buy("RRSP").filter((line) => !line.startsWith("Account:")),
        DAN,
      ),
      email(buy("RRSP"), "someone@example.com"),
      email(buy("RRSP"), null),
    );
    const { emails, proposals } = await state();
    expect(proposals).toEqual([]);
    expect(emails).toHaveLength(4);
    for (const row of emails) expect(row).toMatchObject(NO_ACCOUNT);
  });

  describe("with an account nickname both people's emails print", () => {
    beforeEach(() =>
      // The nickname is read first, as the help says; the account text is the
      // fallback for an email with no nickname line. Every rule has an address.
      profile(
        [
          {
            match: "Spousal",
            forwardedBy: SANDI,
            accountId: accounts["Sandi Spousal RRSP"],
          },
          { match: "Spousal", forwardedBy: DAN, ignore: true },
        ],
        undefined,
        ["Account nickname: {account}", "Account: {account}"],
      ),
    );

    it.each([
      ["Sandi's copy first", [SANDI, DAN]],
      ["Dan's copy first", [DAN, SANDI]],
    ])(
      "the same nickname in both copies proposes one trade: %s",
      async (_name, order) => {
        for (const from of order) {
          await poll(email(buy("RRSP", undefined, "Spousal"), from));
        }
        const { emails, proposals } = await state();
        expect(proposals.map((p) => p.account)).toEqual(["Sandi Spousal RRSP"]);
        expect(
          emails.find(
            (e: { auto_forwarded_by: string }) => e.auto_forwarded_by === DAN,
          ),
        ).toMatchObject({
          status: "ignored",
          status_reason: "trade_rule_ignored",
        });
      },
    );

    it("a third person's copy with the same nickname chooses no account", async () => {
      await poll(
        email(buy("RRSP", undefined, "Spousal"), "someone@example.com"),
      );
      const { emails, proposals } = await state();
      expect(proposals).toEqual([]);
      expect(emails[0]).toMatchObject(NO_ACCOUNT);
    });
  });

  it("uses the listing currency to ignore a copy with missing trade details", async () => {
    await profile([
      { match: "RRSP", forwardedBy: DAN, currency: "USD", ignore: true },
    ]);
    await poll(email(["Trade", "Account: RRSP", "Symbol: AAPL"], DAN));
    const { emails, proposals } = await state();
    expect(emails).toMatchObject([
      { status: "ignored", status_reason: "trade_rule_ignored" },
    ]);
    expect(proposals).toEqual([]);
  });

  it("an ignore rule with no address is refused, so no profile ignores everyone's copy", async () => {
    await expect(
      profile([{ match: "Spousal RRSP", ignore: true }]),
    ).rejects.toThrow(/ignore_needs_forwarder/);
  });

  describe("restoring an ignored email after its rule changed", () => {
    const restoreIgnored = () =>
      asUser(() =>
        receipts.reprocessSelection(
          userId,
          {
            filter: { status: "ignored" } as never,
          },
          { onlyStatuses: ["ignored"] },
        ),
      );

    it("keeps an email ignored while the rule still chooses it, and reads it under the changed rule", async () => {
      const parser = await profile(approvedRules());
      await poll(email(buy("Spousal RRSP"), DAN));
      expect((await state()).emails[0]).toMatchObject({
        status: "ignored",
        status_reason: "trade_rule_ignored",
      });

      // Restoring with the rule as it was ignores the email again.
      await restoreIgnored();
      expect((await state()).emails[0]).toMatchObject({
        status: "ignored",
        status_reason: "trade_rule_ignored",
      });
      expect((await state()).proposals).toEqual([]);

      // The rule changes: Dan's copy books to its own account instead.
      const changed = approvedRules();
      changed[5] = {
        match: "Spousal RRSP",
        forwardedBy: DAN,
        accountId: accounts["Dan RRSP"],
      } as never;
      await asUser(() =>
        parsers.update(userId, parser.id, {
          expectedRevision: parser.revision,
          definition: {
            version: 2,
            trade: {
              account: ["Account: {account}"],
              action: ["Type: {action}"],
              symbol: ["Symbol: {symbol}"],
              quantity: ["Shares: {quantity}"],
              price: ["Average price: {amount}"],
              total: ["Total cost: {amount}"],
              date: ["Time: {date}"],
              accountRules: changed,
            },
          },
        } as never),
      );
      const result = await restoreIgnored();
      expect(result.processed).toBe(1);

      const { emails, proposals } = await state();
      expect(emails[0]).toMatchObject({ status: "review" });
      expect(emails[0].status_reason).toBeNull();
      expect(proposals.map((p) => p.account)).toEqual(["Dan RRSP"]);
    });
  });

  it("example 8: a profile with no forwarder works for anyone, as before", async () => {
    await profile([{ match: "RRSP", accountId: accounts["Dan RRSP"] }]);
    await poll(
      email(buy("RRSP"), SANDI),
      email(dividend("RRSP"), null),
      email(dividend("RRSP"), DAN),
    );
    expect((await state()).proposals.map((p) => p.account)).toEqual([
      "Dan RRSP",
      "Dan RRSP",
      "Dan RRSP",
    ]);
  });
});

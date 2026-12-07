import { TestingModule } from "@nestjs/testing";
import { DataSource } from "typeorm";
// Import order matters: see the note at the top of
// holding-concurrent-trades.integration.spec.ts. InvestmentTransactionsService
// first.
import { InvestmentTransactionsService } from "@/securities/investment-transactions.service";
import {
  ActionHistoryService,
  settlePendingHistoryWrites,
} from "@/action-history/action-history.service";
import { SecuritiesModule } from "@/securities/securities.module";
import { SecuritiesService } from "@/securities/securities.service";
import { settlePendingPriceWrites } from "@/securities/security-price.service";
import { TransactionsModule } from "@/transactions/transactions.module";
import { TransactionsService } from "@/transactions/transactions.service";
import { TransactionToolPrepService } from "@/transactions/transaction-tool-prep.service";
import {
  Account,
  AccountSubType,
  AccountType,
} from "@/accounts/entities/account.entity";
import { InvestmentAction } from "@/securities/entities/investment-transaction.entity";
import { withUserContext } from "@/common/db/with-context";
import {
  cleanTables,
  createIntegrationModule,
  createTestUserDirect,
} from "../helpers/integration-setup";
import {
  createTestAccount,
  createTestCategory,
} from "../helpers/test-factories";
import { raceTwo } from "../helpers/race";

/**
 * INV-BALANCE-001 / INV-HOLDING-001 / INV-TRANSFER-001 -- an investment's cash
 * leg (the `transactions` row `investment_transactions.transaction_id` names)
 * reached through the ordinary transaction paths rather than the investment's.
 *
 * The trade owns its cash leg: the register edit refuses a change of amount,
 * account, date or VOID-ness and the delete refuses outright
 * (`investmentCashLegLocked`), so the leg can never disagree with the trade's
 * total. A split set on the leg was the one structural write left open: the
 * leg kept its amount, so the balance still equalled the ledger, but a
 * transfer line put money into another account that the trade never paid
 * there, a later edit of the trade re-totalled the leg under lines that no
 * longer added up to it, and deleting the trade deleted the leg and its lines
 * and left the transfer line's counterpart behind with no link and its amount
 * still in that account's balance -- half a transfer. Each split write is now
 * refused with the same message.
 *
 * Unrefused (main before this spec): the three split tests fail, each write
 * commits. The register edit and the investment edit both row-lock the cash
 * leg (`lockTransactionRow`), so they serialize there; the last test proves
 * that interleaving on two connections.
 */
describe("an investment's cash leg through the ordinary transaction paths (integration)", () => {
  jest.setTimeout(120000);

  let module: TestingModule;
  let investments: InvestmentTransactionsService;
  let transactions: TransactionsService;
  let prep: TransactionToolPrepService;
  let dataSource: DataSource;
  let userId: string;
  let brokerageId: string;
  let fundingId: string;
  let savingsId: string;
  let categoryId: string;
  let securityId: string;
  let buyId: string;
  let cashLegId: string;

  const OPENING_BALANCE = 100000;

  const asUser = <T>(fn: () => Promise<T>): Promise<T> =>
    withUserContext(userId, fn);

  beforeAll(async () => {
    module = await createIntegrationModule([
      SecuritiesModule,
      TransactionsModule,
    ]);
    investments = module.get(InvestmentTransactionsService);
    transactions = module.get(TransactionsService);
    prep = module.get(TransactionToolPrepService);
    dataSource = module.get(DataSource);
  });

  afterAll(async () => {
    await settlePendingHistoryWrites();
    await settlePendingPriceWrites();
    await module.close();
  });

  beforeEach(async () => {
    await cleanTables(dataSource, [
      "action_history",
      "holdings",
      "investment_transaction_charges",
      "investment_transactions",
      "securities",
      "transaction_splits",
      "transactions",
      "accounts",
      "categories",
      "payees",
      "monthly_account_balances",
      "users",
    ]);
    await dataSource.query(
      `INSERT INTO currencies (code, name, symbol, decimal_places)
       VALUES ('USD', 'US Dollar', '$', 2) ON CONFLICT DO NOTHING`,
    );

    userId = (await createTestUserDirect(dataSource)).id;

    const brokerage = await createTestAccount(dataSource, userId, {
      name: "Brokerage",
      openingBalance: 0,
      currentBalance: 0,
    });
    await dataSource.manager.update(Account, brokerage.id, {
      accountType: AccountType.INVESTMENT,
      accountSubType: AccountSubType.INVESTMENT_BROKERAGE,
    });
    brokerageId = brokerage.id;

    fundingId = (
      await createTestAccount(dataSource, userId, {
        name: "Funding",
        openingBalance: OPENING_BALANCE,
        currentBalance: OPENING_BALANCE,
      })
    ).id;
    savingsId = (
      await createTestAccount(dataSource, userId, {
        name: "Savings",
        openingBalance: 0,
        currentBalance: 0,
      })
    ).id;
    categoryId = (
      await createTestCategory(dataSource, userId, {
        name: "Groceries",
        isIncome: false,
      })
    ).id;

    securityId = (
      await asUser(() =>
        module.get(SecuritiesService).create(userId, {
          symbol: "AAPL",
          name: "Apple Inc.",
          securityType: "STOCK" as never,
          currencyCode: "USD",
        } as never),
      )
    ).id;

    // BUY 10 @ 100.00 funded from Funding: cash leg of -1,000.00.
    buyId = (
      await asUser(() =>
        investments.create(userId, {
          accountId: brokerageId,
          action: InvestmentAction.BUY,
          transactionDate: "2026-01-15",
          securityId,
          fundingAccountId: fundingId,
          quantity: 10,
          price: 100,
          commission: 0,
        } as never),
      )
    ).id;
    const [row]: { transaction_id: string }[] = await dataSource.query(
      `SELECT transaction_id FROM investment_transactions WHERE id = $1`,
      [buyId],
    );
    cashLegId = row.transaction_id;
  });

  /** Everything a refused write must leave as the trade wrote it. */
  async function state() {
    const balances: { id: string; balance: string }[] = await dataSource.query(
      `SELECT id, current_balance AS balance FROM accounts WHERE id = ANY($1)`,
      [[fundingId, savingsId]],
    );
    const balanceOf = (id: string) =>
      Number(balances.find((b) => b.id === id)!.balance);
    const [leg]: { amount: string; is_split: boolean; owner: string | null }[] =
      await dataSource.query(
        `SELECT t.amount, t.is_split,
                (SELECT it.id FROM investment_transactions it
                  WHERE it.transaction_id = t.id) AS owner
           FROM transactions t WHERE t.id = $1`,
        [cashLegId],
      );
    const [{ lines }]: { lines: number }[] = await dataSource.query(
      `SELECT count(*)::int AS lines FROM transaction_splits
        WHERE transaction_id = $1`,
      [cashLegId],
    );
    const [{ savingsRows }]: { savingsRows: number }[] = await dataSource.query(
      `SELECT count(*)::int AS "savingsRows" FROM transactions
        WHERE account_id = $1`,
      [savingsId],
    );
    const [{ ledger }]: { ledger: string }[] = await dataSource.query(
      `SELECT COALESCE(SUM(amount), 0) AS ledger FROM transactions
        WHERE account_id = $1`,
      [fundingId],
    );
    return {
      fundingBalance: balanceOf(fundingId),
      fundingLedger: Number(ledger),
      savingsBalance: balanceOf(savingsId),
      legAmount: Number(leg.amount),
      legIsSplit: leg.is_split,
      legOwner: leg.owner,
      lines,
      savingsRows,
    };
  }

  const asTrade = () => ({
    fundingBalance: 99000,
    fundingLedger: -1000,
    savingsBalance: 0,
    legAmount: -1000,
    legIsSplit: false,
    legOwner: buyId,
    lines: 0,
    savingsRows: 0,
  });

  /** A category line and a transfer line to Savings, summing to the leg. */
  const splitLines = () => [
    { amount: -600, categoryId },
    { amount: -400, transferAccountId: savingsId },
  ];

  const CASH_LEG_REFUSAL = /cash side of an investment transaction/;

  it("refuses a split set sent with the register edit", async () => {
    await expect(
      asUser(() =>
        transactions.update(userId, cashLegId, {
          splits: splitLines(),
        } as never),
      ),
    ).rejects.toThrow(CASH_LEG_REFUSAL);
    expect(await state()).toEqual(asTrade());
  });

  it("refuses replacing its split lines", async () => {
    await expect(
      asUser(() =>
        transactions.updateSplits(userId, cashLegId, splitLines() as never),
      ),
    ).rejects.toThrow(CASH_LEG_REFUSAL);
    expect(await state()).toEqual(asTrade());
  });

  it("refuses adding a split line", async () => {
    await expect(
      asUser(() =>
        transactions.addSplit(userId, cashLegId, {
          amount: -400,
          transferAccountId: savingsId,
        } as never),
      ),
    ).rejects.toThrow(CASH_LEG_REFUSAL);
    expect(await state()).toEqual(asTrade());
  });

  it("refuses an amount, account, date or VOID change and a delete, and lets a payee edit through", async () => {
    for (const change of [
      { amount: -900 },
      { accountId: savingsId },
      { transactionDate: "2026-01-16" },
      { status: "VOID" },
    ]) {
      await expect(
        asUser(() => transactions.update(userId, cashLegId, change as never)),
      ).rejects.toThrow(CASH_LEG_REFUSAL);
    }
    await expect(
      asUser(() => transactions.removeAny(userId, cashLegId)),
    ).rejects.toThrow(CASH_LEG_REFUSAL);
    await expect(
      asUser(() =>
        transactions.bulkDelete(userId, {
          mode: "ids",
          transactionIds: [cashLegId],
        } as never),
      ),
    ).rejects.toThrow(CASH_LEG_REFUSAL);
    expect(await state()).toEqual(asTrade());

    // A form resends the figures it holds: an unchanged amount and date are
    // not a change, and the leg's payee and memo are the person's to edit.
    await asUser(() =>
      transactions.update(userId, cashLegId, {
        amount: -1000,
        transactionDate: "2026-01-15",
        payeeName: "Broker",
        description: "Edited in the register",
      } as never),
    );
    expect(await state()).toEqual(asTrade());
  });

  describe("a cash leg split before the split routes refused it", () => {
    // The shape the open split routes could write: the trade's cash side is
    // a split parent with a transfer line into Savings. Built as a split row
    // through the create path and pointed at by the BUY, so it carries the
    // columns the real writer gives it.
    let legacyLegId: string;
    let savingsLegId: string;

    beforeEach(async () => {
      legacyLegId = (
        await asUser(() =>
          transactions.create(userId, {
            accountId: fundingId,
            transactionDate: "2026-01-15",
            amount: -1000,
            currencyCode: "USD",
            isSplit: true,
            splits: splitLines(),
          } as never),
        )
      ).id;
      await dataSource.query(
        `UPDATE investment_transactions SET transaction_id = $1 WHERE id = $2`,
        [legacyLegId, buyId],
      );
      const [line]: { linked_transaction_id: string }[] =
        await dataSource.query(
          `SELECT linked_transaction_id FROM transaction_splits
            WHERE transaction_id = $1 AND linked_transaction_id IS NOT NULL`,
          [legacyLegId],
        );
      savingsLegId = line.linked_transaction_id;
    });

    /** Every row, line and balance the two refusals below must not touch. */
    const snapshot = async () => ({
      rows: await dataSource.query(
        `SELECT id, account_id, amount::text AS amount, linked_transaction_id
           FROM transactions ORDER BY id`,
      ),
      lines: await dataSource.query(
        `SELECT id, transaction_id, amount::text AS amount,
                linked_transaction_id
           FROM transaction_splits ORDER BY id`,
      ),
      owner: await dataSource.query(
        `SELECT transaction_id FROM investment_transactions WHERE id = $1`,
        [buyId],
      ),
      balances: await dataSource.query(
        `SELECT id, current_balance::text AS balance FROM accounts ORDER BY id`,
      ),
    });

    it("refuses deleting its transfer line's leg, which would delete the trade's cash side", async () => {
      const before = await snapshot();
      // removeAny sends the leg to the pair delete, which refuses a pair
      // holding a cash leg; remove() is the joint register's route and the
      // safety net, which deletes a split line's leg with its parent.
      await expect(
        asUser(() => transactions.removeAny(userId, savingsLegId)),
      ).rejects.toThrow(CASH_LEG_REFUSAL);
      await expect(
        asUser(() => transactions.remove(userId, savingsLegId)),
      ).rejects.toThrow(CASH_LEG_REFUSAL);
      expect(await snapshot()).toEqual(before);
    });

    it("refuses a new amount on its transfer line's leg, which would re-total the cash side", async () => {
      const before = await snapshot();
      await expect(
        asUser(() =>
          transactions.updateTransfer(userId, savingsLegId, { amount: 300 }),
        ),
      ).rejects.toThrow(CASH_LEG_REFUSAL);
      expect(await snapshot()).toEqual(before);
    });

    /**
     * What a repair or a write of the trade must leave: Savings holds no leg
     * the trade's cash side no longer pays, the cash side is a plain row
     * owned by the BUY, and each account's balance is its ledger.
     */
    async function repaired(expected: {
      legAmount: number;
      legStatus: string;
    }): Promise<void> {
      const [leg]: {
        amount: string;
        is_split: boolean;
        status: string;
        lines: number;
        owner: string | null;
      }[] = await dataSource.query(
        `SELECT t.amount, t.is_split, t.status,
                (SELECT count(*)::int FROM transaction_splits s
                  WHERE s.transaction_id = t.id) AS lines,
                (SELECT it.id FROM investment_transactions it
                  WHERE it.transaction_id = t.id) AS owner
           FROM transactions t WHERE t.id = $1`,
        [legacyLegId],
      );
      expect({
        amount: Number(leg.amount),
        isSplit: leg.is_split,
        status: leg.status,
        lines: leg.lines,
        owner: leg.owner,
      }).toEqual({
        amount: expected.legAmount,
        isSplit: false,
        status: expected.legStatus,
        lines: 0,
        owner: buyId,
      });
      const accounts: { id: string; balance: string; ledger: string }[] =
        await dataSource.query(
          `SELECT a.id, a.current_balance AS balance,
                  a.opening_balance + COALESCE((
                    SELECT SUM(t.amount) FROM transactions t
                     WHERE t.account_id = a.id AND t.status <> 'VOID'
                       AND t.parent_transaction_id IS NULL), 0) AS ledger
             FROM accounts a WHERE a.id = ANY($1)`,
          [[fundingId, savingsId]],
        );
      for (const a of accounts) {
        expect(Number(a.balance)).toBeCloseTo(Number(a.ledger), 4);
      }
      const [{ savingsRows }]: { savingsRows: number }[] =
        await dataSource.query(
          `SELECT count(*)::int AS "savingsRows" FROM transactions
            WHERE account_id = $1`,
          [savingsId],
        );
      expect(savingsRows).toBe(0);
    }

    it("a register edit that empties its split set returns it to a plain leg", async () => {
      await asUser(() =>
        transactions.update(userId, legacyLegId, { splits: [] } as never),
      );
      await repaired({ legAmount: -1000, legStatus: "UNRECONCILED" });
    });

    const SPLIT_LEG_REFUSAL = /split into lines/;

    it("refuses its trade's edit, VOID change and delete, cards included, until it is emptied", async () => {
      const before = await snapshot();
      await expect(
        asUser(() =>
          investments.update(userId, buyId, { price: 110 } as never),
        ),
      ).rejects.toThrow(SPLIT_LEG_REFUSAL);
      await expect(
        asUser(() => investments.updateStatus(userId, buyId, "VOID" as never)),
      ).rejects.toThrow(SPLIT_LEG_REFUSAL);
      await expect(
        asUser(() => investments.remove(userId, buyId)),
      ).rejects.toThrow(SPLIT_LEG_REFUSAL);
      await expect(
        asUser(() =>
          investments.previewUpdateInvestmentTransaction(userId, buyId, {
            price: 110,
          }),
        ),
      ).rejects.toThrow(SPLIT_LEG_REFUSAL);
      await expect(
        asUser(() =>
          investments.previewDeleteInvestmentTransaction(userId, buyId),
        ),
      ).rejects.toThrow(SPLIT_LEG_REFUSAL);
      expect(await snapshot()).toEqual(before);

      // The repair the message names. The assistant's and MCP's tools read an
      // empty split set as the un-split, its own card: an ordinary update
      // card refuses it, and the un-split card lists every line it removes
      // (the transfer line naming Savings) without writing anything.
      await expect(
        asUser(() =>
          prep.prepareUpdate(userId, {
            transactionId: legacyLegId,
            splits: [],
          }),
        ),
      ).rejects.toThrow(/un-splits the cash side/);
      const card = await asUser(() =>
        prep.prepareUnsplit(userId, {
          transactionId: legacyLegId,
          splits: [],
        }),
      );
      expect(card.transactionId).toBe(legacyLegId);
      expect(card.lines).toHaveLength(splitLines().length);
      expect(card.lines.map((l) => l.transferAccountName)).toContain("Savings");
      expect(await snapshot()).toEqual(before);
      // Through the register edit, then the trade's delete leaves nothing
      // behind in Savings.
      await asUser(() =>
        transactions.update(userId, legacyLegId, { splits: [] } as never),
      );
      await repaired({ legAmount: -1000, legStatus: "UNRECONCILED" });
      await asUser(() => investments.remove(userId, buyId));
      const [{ legs }]: { legs: number }[] = await dataSource.query(
        `SELECT count(*)::int AS legs FROM transactions WHERE id = $1`,
        [legacyLegId],
      );
      expect(legs).toBe(0);
    });

    it("flags a transfer line whose transaction in the other account is reconciled", async () => {
      await dataSource.query(
        `UPDATE transactions SET status = 'RECONCILED' WHERE id = $1`,
        [savingsLegId],
      );
      const before = await snapshot();
      const preview = await asUser(() =>
        transactions.previewUnsplitInvestmentCashLeg(userId, legacyLegId),
      );
      const byKind = Object.fromEntries(
        preview.lines.map((line) => [
          line.isTransfer ? "transfer" : "category",
          line.transferLegReconciled,
        ]),
      );
      // The cash leg itself is not reconciled; the Savings leg the commit
      // would delete is, and the confirmation must be able to say so.
      expect(preview.isReconciled).toBe(false);
      expect(byKind).toEqual({ transfer: true, category: false });
      expect(await snapshot()).toEqual(before);
    });

    it("refuses an undo that would put lines back on the cash leg", async () => {
      // Category lines only, so the undo's own rule for lines carrying legs
      // in other accounts does not already refuse it.
      const lineOnlyLegId = (
        await asUser(() =>
          transactions.create(userId, {
            accountId: fundingId,
            transactionDate: "2026-01-15",
            amount: -1000,
            currencyCode: "USD",
            isSplit: true,
            splits: [
              { amount: -600, categoryId },
              { amount: -400, categoryId },
            ],
          } as never),
        )
      ).id;
      await dataSource.query(
        `UPDATE investment_transactions SET transaction_id = $1 WHERE id = $2`,
        [lineOnlyLegId, buyId],
      );
      await asUser(() =>
        transactions.update(userId, lineOnlyLegId, { splits: [] } as never),
      );
      await settlePendingHistoryWrites();

      await expect(
        asUser(() => module.get(ActionHistoryService).undo(userId)),
      ).rejects.toThrow(CASH_LEG_REFUSAL);
      const [row]: { is_split: boolean }[] = await dataSource.query(
        `SELECT is_split FROM transactions WHERE id = $1`,
        [lineOnlyLegId],
      );
      expect(row.is_split).toBe(false);
    });

    it("refuses deleting a security transfer whose other leg owns it, card and commit alike", async () => {
      const second = await createTestAccount(dataSource, userId, {
        name: "Brokerage 2",
        openingBalance: 0,
        currentBalance: 0,
      });
      await dataSource.manager.update(Account, second.id, {
        accountType: AccountType.INVESTMENT,
        accountSubType: AccountSubType.INVESTMENT_BROKERAGE,
      });
      const { transferOut, transferIn } = await asUser(() =>
        investments.transferSecurity(userId, {
          fromAccountId: brokerageId,
          toAccountId: second.id,
          securityId,
          transactionDate: "2026-02-01",
          quantity: 5,
          costPerShare: 100,
        } as never),
      );
      // The shape remove() guards over its whole delete set: the leg read
      // with the selected row names a split cash leg.
      await dataSource.query(
        `UPDATE investment_transactions SET transaction_id = $1 WHERE id = $2`,
        [legacyLegId, transferOut.id],
      );
      await expect(
        asUser(() =>
          investments.previewDeleteInvestmentTransaction(userId, transferIn.id),
        ),
      ).rejects.toThrow(/split into lines/);
      await expect(
        asUser(() => investments.remove(userId, transferIn.id)),
      ).rejects.toThrow(/split into lines/);
    });

    it("the un-split action removes its lines and their legs, then frees the trade", async () => {
      const preview = await asUser(() =>
        transactions.previewUnsplitInvestmentCashLeg(userId, legacyLegId),
      );
      expect(
        preview.lines.map((line) => ({
          categoryName: line.categoryName,
          isTransfer: line.isTransfer,
          transferAccountName: line.transferAccountName,
          amount: line.amount,
        })),
      ).toEqual(
        expect.arrayContaining([
          {
            categoryName: "Groceries",
            isTransfer: false,
            transferAccountName: null,
            amount: -600,
          },
          {
            categoryName: null,
            isTransfer: true,
            transferAccountName: "Savings",
            amount: -400,
          },
        ]),
      );

      await asUser(() =>
        transactions.unsplitInvestmentCashLeg(userId, legacyLegId, {
          expectedRevision: preview.revision,
        }),
      );
      await repaired({ legAmount: -1000, legStatus: "UNRECONCILED" });

      // Its undo would put the lines back on a cash leg: refused.
      await settlePendingHistoryWrites();
      await expect(
        asUser(() => module.get(ActionHistoryService).undo(userId)),
      ).rejects.toThrow();
      await repaired({ legAmount: -1000, legStatus: "UNRECONCILED" });

      await asUser(() =>
        investments.update(userId, buyId, { price: 110 } as never),
      );
      await repaired({ legAmount: -1100, legStatus: "UNRECONCILED" });
    });

    it("the un-split action refuses any other row, and a cash leg with no lines", async () => {
      const plainId = (
        await asUser(() =>
          transactions.create(userId, {
            accountId: fundingId,
            transactionDate: "2026-01-20",
            amount: -50,
            currencyCode: "USD",
          } as never),
        )
      ).id;
      for (const id of [plainId, savingsLegId]) {
        await expect(
          asUser(() =>
            transactions.previewUnsplitInvestmentCashLeg(userId, id),
          ),
        ).rejects.toThrow(/Only the cash side of an investment transaction/);
        await expect(
          asUser(() => transactions.unsplitInvestmentCashLeg(userId, id)),
        ).rejects.toThrow(/Only the cash side of an investment transaction/);
      }
      await asUser(() =>
        transactions.update(userId, legacyLegId, { splits: [] } as never),
      );
      await expect(
        asUser(() =>
          transactions.previewUnsplitInvestmentCashLeg(userId, legacyLegId),
        ),
      ).rejects.toThrow(/no split lines to remove/);
      await expect(
        asUser(() =>
          transactions.unsplitInvestmentCashLeg(userId, legacyLegId),
        ),
      ).rejects.toThrow(/no split lines to remove/);
    });

    it("names the cash leg in the refusal of its trade, for the app's Un-split offer", async () => {
      await expect(
        asUser(() => investments.remove(userId, buyId)),
      ).rejects.toMatchObject({
        response: {
          errorCode: "INVESTMENT_CASH_LEG_SPLIT",
          cashTransactionId: legacyLegId,
        },
      });
    });

    it("the assistant's and MCP's cards refuse the same two writes", async () => {
      const before = await snapshot();
      await expect(
        asUser(() => prep.prepareDelete(userId, savingsLegId)),
      ).rejects.toThrow(CASH_LEG_REFUSAL);
      await expect(
        asUser(() =>
          prep.prepareUpdate(userId, {
            transactionId: savingsLegId,
            amount: 300,
          }),
        ),
      ).rejects.toThrow(CASH_LEG_REFUSAL);
      // A new amount on the split leg itself is refused as a cash-leg write
      // first, as update() does, not answered with the split rule's
      // "resend the splits" (which the commit would then refuse).
      await expect(
        asUser(() =>
          prep.prepareUpdate(userId, {
            transactionId: legacyLegId,
            amount: -900,
          }),
        ),
      ).rejects.toThrow(CASH_LEG_REFUSAL);
      expect(await snapshot()).toEqual(before);
    });
  });

  describe("the assistant's and MCP's previews", () => {
    // Both build their cards through TransactionToolPrepService; each card
    // must refuse what its commit (update / removeAny) refuses, with the same
    // message, and offer what the commit accepts.
    it.each([
      ["an amount change", { amount: -900 }],
      ["a date change", { date: "2026-01-16" }],
      [
        "a split set",
        {
          splits: [
            { categoryName: "Groceries", amount: -600 },
            { categoryName: "Groceries", amount: -400 },
          ],
        },
      ],
    ])(
      "refuses %s on the cash leg, as the commit does",
      async (_label, edit) => {
        await expect(
          asUser(() =>
            prep.prepareUpdate(userId, { transactionId: cashLegId, ...edit }),
          ),
        ).rejects.toThrow(CASH_LEG_REFUSAL);
        expect(await state()).toEqual(asTrade());
      },
    );

    it("offers a payee edit that resends the unchanged amount and date", async () => {
      const result = await asUser(() =>
        prep.prepareUpdate(userId, {
          transactionId: cashLegId,
          amount: -1000,
          date: "2026-01-15",
          payeeName: "Broker",
        }),
      );
      expect(result.kind).toBe("standard");
    });

    it("refuses deleting the cash leg, one card or a batch", async () => {
      await expect(
        asUser(() => prep.prepareDelete(userId, cashLegId)),
      ).rejects.toThrow(CASH_LEG_REFUSAL);
      const bulk = await asUser(() =>
        prep.prepareDeleteBulk(userId, [cashLegId]),
      );
      expect(bulk.okRows).toEqual([]);
      expect(bulk.skipped).toEqual([
        { index: 0, reason: expect.stringMatching(CASH_LEG_REFUSAL) },
      ]);
      expect(await state()).toEqual(asTrade());
    });
  });

  it("a register edit racing an edit of its trade serializes on the cash leg", async () => {
    // Both racers park on the leg's row lock: the investment edit after its
    // holdings and investment-row locks, the register edit at its own lock.
    // The register edit is a form resend built on the leg before the trade
    // changed it (amount -1,000.00).
    const outcome = await raceTwo(
      dataSource,
      () =>
        asUser(() =>
          investments.update(userId, buyId, { price: 110 } as never),
        ),
      () =>
        asUser(() =>
          transactions.update(userId, cashLegId, {
            amount: -1000,
            payeeName: "Broker",
          } as never),
        ),
      {
        gate: {
          sql: "SELECT id FROM transactions WHERE id = $1 FOR UPDATE",
          params: [cashLegId],
        },
      },
    );

    // Whichever went first, the leg is the trade's new total and the balance
    // is the ledger.
    expect(outcome.a.status).toBe("fulfilled");
    expect(await state()).toEqual({
      ...asTrade(),
      fundingBalance: 98900,
      fundingLedger: -1100,
      legAmount: -1100,
    });
    if (outcome.b.status === "rejected") {
      // The trade committed first: the resent -1,000.00 is now a change of
      // amount, refused before any write.
      expect(String(outcome.b.reason)).toMatch(CASH_LEG_REFUSAL);
    }
  });
});

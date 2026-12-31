import { Injectable } from "@nestjs/common";
import { DataSource, In, IsNull, LessThanOrEqual, Not } from "typeorm";
import { withScopedDb } from "../common/db/scoped-db";
import { userTodayYMD } from "../common/users-by-timezone.util";
import { InvestmentTransaction } from "../securities/entities/investment-transaction.entity";
import { INVESTMENT_REPLAY_ORDER } from "../securities/investment-replay.util";
import { NON_VOID_INVESTMENT_STATUS } from "../securities/investment-row-effects.util";
import { TermDeposit } from "./entities/term-deposit.entity";
import { buildTermDepositRegister } from "./term-deposit-register";

/** Read-only register, separate from the contract writer. */
@Injectable()
export class TermDepositRegisterService {
  constructor(private readonly dataSource: DataSource) {}

  async list(userId: string, accountScope?: string[]) {
    if (accountScope?.length === 0) return [];

    return withScopedDb(this.dataSource, async (m) => {
      const today = await userTodayYMD(m, userId);
      const terms = await m.getRepository(TermDeposit).find({
        where:
          accountScope === undefined
            ? { userId }
            : [
                { userId, securityId: Not(IsNull()) },
                { userId, accountId: In(accountScope) },
              ],
        relations: ["security", "account", "account.institutionRef"],
      });
      const securityIds = terms.flatMap((term) =>
        term.securityId ? [term.securityId] : [],
      );
      const transactions =
        securityIds.length === 0
          ? []
          : await m.getRepository(InvestmentTransaction).find({
              where: {
                userId,
                securityId: In(securityIds),
                status: NON_VOID_INVESTMENT_STATUS,
                transactionDate: LessThanOrEqual(today),
                ...(accountScope === undefined
                  ? {}
                  : { accountId: In(accountScope) }),
              },
              relations: ["account", "account.institutionRef", "security"],
              order: INVESTMENT_REPLAY_ORDER,
            });
      return buildTermDepositRegister(terms, transactions, today, accountScope);
    });
  }
}

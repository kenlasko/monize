import { readFileSync } from "fs";
import { join } from "path";

/**
 * Money's own two reports for `sample-moneyplus-regression.mny`, exported from
 * Money Plus Sunset by the file's author: what Money says is in the file, so an
 * import is compared with it and never with an earlier import. The reports are
 * kept byte for byte (Windows-1252, Brazilian numbers in the quantity column).
 */

export interface MoneyRegisterRow {
  readonly date: string;
  readonly account: string;
  /** In the account's own currency, whatever the report's heading says. */
  readonly amount: number;
}

export interface MoneyInvestmentRow {
  readonly date: string;
  readonly security: string;
  readonly activity: string;
  /** As Money shows it: contracts for an option, 1 for 100 units. */
  readonly quantity: number | null;
  /**
   * In the security's currency, a bond's in percent of par. Money rounds the
   * price it stores, in the account's currency, to two places before it
   * converts it: the option exercise's 2.323 USD at 5.07 shows as 11.76 BRL.
   */
  readonly price: number | null;
  /** In the base currency, BRL, whatever the row's own currency. */
  readonly commission: number;
  /** In the base currency, BRL, whatever the row's own currency. */
  readonly total: number;
  readonly memo: string;
  /** As Money shows it: `Investment Income : Capital Gains`, or empty. */
  readonly category: string;
}

/**
 * BRL to one USD in every figure the investment report converts. It is the
 * file's one current rate (`CRNC_EXCHG`), not the 5 each trade records.
 */
export const MONEY_REPORT_RATE = 5.07;

const DATED = /^\d{4}-\d{2}-\d{2}$/;

function readReport(file: string): string[][] {
  return readFileSync(
    join(__dirname, "sample-moneyplus-regression", file),
    "latin1",
  )
    .split(/\r?\n/)
    .map((line) =>
      [...`,${line}`.matchAll(/,(?:"([^"]*)"|([^",]*))/g)].map(
        (field) => field[1] ?? field[2],
      ),
    );
}

/** `1.007` is a thousand and seven, `10,08` is ten and eight hundredths. */
function brazilianNumber(text: string): number | null {
  return text === "" ? null : Number(text.replace(/\./g, "").replace(",", "."));
}

export function readMoneyRegister(): MoneyRegisterRow[] {
  return readReport("money_account_transactions.csv")
    .filter((fields) => DATED.test(fields[1] ?? ""))
    .map((fields) => ({
      date: fields[1],
      account: fields[4],
      amount: Number(fields[7]),
    }));
}

export function readMoneyInvestments(): MoneyInvestmentRow[] {
  return readReport("money_investment_transactions.csv")
    .filter((fields) => DATED.test(fields[0]))
    .map((fields) => ({
      date: fields[0],
      security: fields[2],
      activity: fields[3],
      quantity: brazilianNumber(fields[5]),
      price: brazilianNumber(fields[6].replace(/[^\d.,]/g, "")),
      commission: Number(fields[7]),
      total: Number(fields[8]),
      memo: fields[9],
      category: fields[11],
    }));
}

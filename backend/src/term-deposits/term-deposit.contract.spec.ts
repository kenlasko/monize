import { readFileSync } from "fs";
import { join } from "path";
import {
  TERM_DEPOSIT_MAX_ANNUAL_RATE,
  TermDepositCompounding,
  TermDepositDayCount,
  TermDepositPaymentDay,
  TermDepositPaymentFrequency,
} from "./entities/term-deposit.entity";

/**
 * The values a term deposit may hold are written twice, in
 * `database/schema.sql` and in the entity's enums
 * (docs/specs/term-deposits.md section 4). This compares them both ways, so
 * neither can gain or lose one alone.
 */
const schema = readFileSync(
  join(__dirname, "../../../database/schema.sql"),
  "utf8",
);

function checkBody(name: string): string {
  const match = new RegExp(
    `CONSTRAINT ${name}\\s+CHECK \\(([^;]*?)\\)[,\\n]`,
  ).exec(schema);
  if (!match) throw new Error(`${name} is not in database/schema.sql`);
  return match[1];
}

const quoted = (body: string): string[] =>
  [...body.matchAll(/'([^']+)'/g)].map((m) => m[1]).sort();

describe("term_deposits values", () => {
  it.each([
    [
      "term_deposits_payment_frequency_check",
      Object.values(TermDepositPaymentFrequency),
    ],
    ["term_deposits_payment_day_check", Object.values(TermDepositPaymentDay)],
    ["term_deposits_compounding_check", Object.values(TermDepositCompounding)],
    ["term_deposits_day_count_check", Object.values(TermDepositDayCount)],
  ])("%s lists the enum's values", (constraint, values) => {
    expect(quoted(checkBody(constraint))).toEqual([...values].sort());
  });

  it("caps the rate where the entity says", () => {
    expect(checkBody("term_deposits_annual_rate_check")).toContain(
      `annual_rate <= ${TERM_DEPOSIT_MAX_ANNUAL_RATE}`,
    );
  });
});

import {
  TermDepositCompounding,
  TermDepositPaymentDay,
  TermDepositPaymentFrequency,
} from "./entities/term-deposit.entity";
import {
  NO_TERM_DEPOSIT_TERMS,
  assertTermDepositTerms,
  assertTypeTakesTermDeposit,
  defaultTermDepositAllocation,
  hasTermDepositTerms,
  mergeTermDepositTerms,
} from "./term-deposit-rules";

/** docs/specs/term-deposits.md section 4. Every figure is invented. */
describe("term deposit rules", () => {
  const terms = (over = {}) => ({ ...NO_TERM_DEPOSIT_TERMS, ...over });

  describe("mergeTermDepositTerms", () => {
    it("leaves an absent term, and clears a null or blank one", () => {
      const stored = terms({
        annualRate: 3.5,
        contractNumber: "SAMPLE-1",
        maturityDate: "2026-09-24",
      });
      expect(
        mergeTermDepositTerms({ annualRate: null, contractNumber: "" }, stored),
      ).toEqual(terms({ maturityDate: "2026-09-24" }));
    });

    it("keeps a rate of zero, which is not a missing rate", () => {
      const merged = mergeTermDepositTerms({ annualRate: 0 });
      expect(merged.annualRate).toBe(0);
      expect(hasTermDepositTerms(merged)).toBe(true);
    });

    it("trims a contract number and reads one of spaces as blank", () => {
      expect(
        mergeTermDepositTerms({ contractNumber: "  SAMPLE-1 " }).contractNumber,
      ).toBe("SAMPLE-1");
      expect(
        hasTermDepositTerms(mergeTermDepositTerms({ contractNumber: "   " })),
      ).toBe(false);
    });
  });

  describe("assertTermDepositTerms", () => {
    it("accepts a maturity date alone, and each other term alone", () => {
      for (const alone of [
        { maturityDate: "2026-09-24" },
        { issueDate: "2025-09-24" },
        { annualRate: 3.5 },
        { paymentFrequency: TermDepositPaymentFrequency.AT_MATURITY },
        { paymentDay: TermDepositPaymentDay.MONTH_END },
        { compounding: TermDepositCompounding.ANNUAL },
      ]) {
        expect(() => assertTermDepositTerms(terms(alone))).not.toThrow();
      }
    });

    it.each(["2025-09-23", "2025-09-24"])(
      "refuses a maturity of %s for an issue of 2025-09-24",
      (maturityDate) => {
        expect(() =>
          assertTermDepositTerms(
            terms({ issueDate: "2025-09-24", maturityDate }),
          ),
        ).toThrow(/after the issue date/);
      },
    );

    it.each(Object.values(TermDepositPaymentDay))(
      "refuses the payment day %s when interest is paid at maturity",
      (paymentDay) => {
        expect(() =>
          assertTermDepositTerms(
            terms({
              paymentDay,
              paymentFrequency: TermDepositPaymentFrequency.AT_MATURITY,
            }),
          ),
        ).toThrow(/payment day applies only/);
      },
    );

    it.each(
      Object.values(TermDepositPaymentFrequency).filter(
        (f) => f !== TermDepositPaymentFrequency.AT_MATURITY,
      ),
    )("accepts a payment day with %s payment", (paymentFrequency) => {
      expect(() =>
        assertTermDepositTerms(
          terms({
            paymentFrequency,
            paymentDay: TermDepositPaymentDay.ISSUE_DAY,
          }),
        ),
      ).not.toThrow();
    });

    it("accepts compounding beside a periodic payment", () => {
      expect(() =>
        assertTermDepositTerms(
          terms({
            compounding: TermDepositCompounding.SEMI_ANNUAL,
            paymentFrequency: TermDepositPaymentFrequency.MONTHLY,
          }),
        ),
      ).not.toThrow();
    });
  });

  describe("assertTypeTakesTermDeposit", () => {
    it.each(["STOCK", "BOND", "CASH", null, undefined])(
      "refuses terms on type %s",
      (type) => {
        expect(() =>
          assertTypeTakesTermDeposit(type, { annualRate: 3.5 }),
        ).toThrow(/type GIC/);
      },
    );

    it("lets a form resend blanks, or the stored terms, beside another type", () => {
      const stored = terms({ annualRate: 3.5 });
      for (const input of [
        null,
        undefined,
        { annualRate: null, contractNumber: "" },
        { annualRate: 3.5 },
      ]) {
        expect(() =>
          assertTypeTakesTermDeposit("STOCK", input, stored),
        ).not.toThrow();
      }
      expect(() =>
        assertTypeTakesTermDeposit("STOCK", { annualRate: 4 }, stored),
      ).toThrow(/type GIC/);
    });
  });

  describe("defaultTermDepositAllocation", () => {
    it.each([
      ["2025-09-24", "2025-12-23", "Cash"],
      ["2025-09-24", "2026-09-24", "Cash"],
      ["2025-09-24", "2026-09-25", "Fixed Income"],
      ["2025-09-24", "2030-09-24", "Fixed Income"],
      // 366 days, and still one year.
      ["2027-06-24", "2028-06-24", "Cash"],
      ["2028-02-29", "2029-02-28", "Cash"],
      ["2028-02-29", "2029-03-01", "Fixed Income"],
    ])("%s to %s starts as %s", (issueDate, maturityDate, name) => {
      expect(
        defaultTermDepositAllocation(terms({ issueDate, maturityDate })),
      ).toEqual([{ name, weight: 1 }]);
    });

    it("suggests nothing while a date is unknown", () => {
      expect(
        defaultTermDepositAllocation(terms({ maturityDate: "2026-09-24" })),
      ).toBeNull();
      expect(
        defaultTermDepositAllocation(terms({ issueDate: "2025-09-24" })),
      ).toBeNull();
    });
  });
});

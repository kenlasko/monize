import { todayInTimezoneOrUtc } from "../common/date-utils";
import { InvestmentAction } from "./entities/investment-transaction.entity";
import { applyActionToQuantity } from "./investment-replay.util";
import {
  expirePosition,
  expiryRealizedGain,
  expiryUnitsFor,
  isExpiredOpenOption,
  isOptionPastExpiry,
  positionBeforeExpiry,
  PositionLedgerRow,
} from "./option-expiry.util";

// docs/specs/stock-options.md section 7, SO-2 and SO-5.
describe("option expiry", () => {
  describe("applyActionToQuantity(EXPIRATION)", () => {
    it("moves a long toward zero by the units", () => {
      expect(applyActionToQuantity(100, InvestmentAction.EXPIRATION, 100)).toBe(
        0,
      );
    });

    it("moves a written position toward zero by the units", () => {
      expect(
        applyActionToQuantity(-100, InvestmentAction.EXPIRATION, 100),
      ).toBe(0);
    });

    it("leaves a flat position flat", () => {
      expect(applyActionToQuantity(0, InvestmentAction.EXPIRATION, 100)).toBe(
        0,
      );
    });
  });

  describe("expirePosition", () => {
    it("relieves a long's whole basis, realizing minus it (table A)", () => {
      const effect = expirePosition(100, 350.65, 100);
      expect(effect).toEqual({
        side: "long",
        units: 100,
        relieved: 350.65,
        costBasis: 0,
      });
      expect(expiryRealizedGain(effect)).toBe(-350.65);
    });

    it("relieves a written position's credit, realizing it (table D)", () => {
      const effect = expirePosition(-100, -119.35, 100);
      expect(effect).toEqual({
        side: "short",
        units: 100,
        relieved: 119.35,
        costBasis: 0,
      });
      expect(expiryRealizedGain(effect)).toBe(119.35);
    });

    it("closes nothing on a flat position", () => {
      const effect = expirePosition(0, 0, 100);
      expect(effect.side).toBe("none");
      expect(expiryRealizedGain(effect)).toBe(0);
    });

    it("never closes more than the position holds", () => {
      const effect = expirePosition(50, 100, 80);
      expect(effect.units).toBe(50);
      expect(effect.relieved).toBe(100);
    });
  });

  describe("isOptionPastExpiry / isExpiredOpenOption", () => {
    const option = { securityType: "OPTION", expirationDate: "2026-12-19" };

    it("is live on its expiration date and past it the day after", () => {
      expect(isOptionPastExpiry(option, "2026-12-19")).toBe(false);
      expect(isOptionPastExpiry(option, "2026-12-20")).toBe(true);
    });

    it("is never past expiry for another security type", () => {
      for (const securityType of ["EMPLOYEE_OPTION", "STOCK", null]) {
        expect(
          isOptionPastExpiry(
            { securityType, expirationDate: "2020-01-01" },
            "2026-12-20",
          ),
        ).toBe(false);
      }
    });

    it("is not past expiry without an expiration date", () => {
      expect(
        isOptionPastExpiry(
          { securityType: "OPTION", expirationDate: null },
          "2026-12-20",
        ),
      ).toBe(false);
      expect(isOptionPastExpiry(null, "2026-12-20")).toBe(false);
    });

    it("flags only a non-zero position", () => {
      expect(isExpiredOpenOption(option, 100, "2026-12-20")).toBe(true);
      expect(isExpiredOpenOption(option, -100, "2026-12-20")).toBe(true);
      expect(isExpiredOpenOption(option, 0, "2026-12-20")).toBe(false);
      expect(isExpiredOpenOption(option, "0.00000000", "2026-12-20")).toBe(
        false,
      );
    });

    it("reads the person's own day: past expiry in a zone ahead of UTC first", () => {
      // 12:00 UTC on 2026-12-20 is already 2026-12-21 in Auckland.
      const now = new Date("2026-12-20T12:00:00Z");
      const expiresToday = {
        securityType: "OPTION",
        expirationDate: "2026-12-20",
      };
      const utc = todayInTimezoneOrUtc("UTC", now);
      const auckland = todayInTimezoneOrUtc("Pacific/Auckland", now);
      expect(utc).toBe("2026-12-20");
      expect(auckland).toBe("2026-12-21");
      // Expiring "today" in UTC is still live; in Auckland it expired yesterday.
      expect(isExpiredOpenOption(expiresToday, 100, utc)).toBe(false);
      expect(isExpiredOpenOption(expiresToday, 100, auckland)).toBe(true);
    });
  });

  describe("positionBeforeExpiry", () => {
    let seq = 0;
    const row = (
      action: InvestmentAction,
      quantity: number,
      transactionDate: string,
      createdAt = new Date(Date.UTC(2026, 0, 1) + ++seq * 1000),
    ): PositionLedgerRow => ({
      id: `00000000-0000-4000-8000-${String(++seq).padStart(12, "0")}`,
      action,
      quantity,
      transactionDate,
      createdAt,
    });

    it("is the position after every row on or before a new row's date", () => {
      const rows = [
        row(InvestmentAction.BUY_TO_OPEN, 200, "2026-11-02"),
        row(InvestmentAction.SELL_TO_CLOSE, 100, "2026-11-20"),
        row(InvestmentAction.BUY_TO_OPEN, 50, "2026-12-18"),
        row(InvestmentAction.DIVIDEND, 0, "2026-11-25"),
      ];
      expect(
        positionBeforeExpiry(rows, { transactionDate: "2026-12-17" }),
      ).toBe(100);
      expect(
        positionBeforeExpiry(rows, { transactionDate: "2026-12-18" }),
      ).toBe(150);
    });

    it("reads a written position below zero", () => {
      const rows = [row(InvestmentAction.SELL_TO_OPEN, 100, "2026-11-02")];
      expect(
        positionBeforeExpiry(rows, { transactionDate: "2026-12-17" }),
      ).toBe(-100);
    });

    it("never counts the edited row and keeps its place among its date's rows", () => {
      const open = row(InvestmentAction.BUY_TO_OPEN, 200, "2026-12-17");
      const expiry = row(InvestmentAction.EXPIRATION, 200, "2026-12-17");
      const later = row(InvestmentAction.BUY_TO_OPEN, 30, "2026-12-17");
      const rows = [open, expiry, later];
      expect(
        positionBeforeExpiry(rows, {
          transactionDate: "2026-12-17",
          createdAt: expiry.createdAt,
          id: expiry.id,
        }),
      ).toBe(200);
    });

    it("stores the absolute position at the quantity column's scale", () => {
      expect(expiryUnitsFor(-100)).toBe(100);
      expect(expiryUnitsFor(0.1 + 0.2)).toBe(0.3);
    });
  });
});

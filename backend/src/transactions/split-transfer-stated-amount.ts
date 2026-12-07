import { BadRequestException } from "@nestjs/common";
import { assertAmountPrecision } from "../common/amount-precision.util";
import {
  moneyDecimalsForCode,
  precisionCurrencyFor,
} from "../common/currency-places.util";
import { roundFxRate } from "../common/fx-entry.util";
import { roundMoney } from "../common/round.util";
import { tr } from "../i18n/translate";

/**
 * What a split's transfer line credits its target WITHOUT a market rate: the
 * same amount between two accounts in one currency, or the stated received
 * amount at its implied rate across two (INV-SPLITFX-001). `null` when the
 * line crosses currencies and states nothing usable, so the caller converts at
 * the market rate for the date.
 *
 * Every refusal of a stated figure lives here, so each surface that accepts
 * one -- a hand-entered split, a scheduled posting, an occurrence override --
 * refuses the same things: more places than the target currency has, a
 * same-currency figure that differs from the line, zero on one side only, and
 * an unusable implied rate.
 */
export function statedSplitTransferCounterpart(
  amount: number,
  sourceCurrencyCode: string,
  targetCurrencyCode: string,
  suppliedTargetAmount: number | null | undefined,
  places: ReadonlyMap<string, number>,
): { amount: number; exchangeRate: number } | null {
  const sourceDecimals = moneyDecimalsForCode(places, sourceCurrencyCode);
  const targetDecimals = moneyDecimalsForCode(places, targetCurrencyCode);
  const sent = Math.abs(roundMoney(amount, sourceDecimals));
  const stated =
    suppliedTargetAmount !== undefined && suppliedTargetAmount !== null;
  if (stated) {
    assertAmountPrecision(
      suppliedTargetAmount,
      precisionCurrencyFor(places, targetCurrencyCode),
      "transferTargetAmount",
    );
  }
  if (sourceCurrencyCode === targetCurrencyCode) {
    if (stated && roundMoney(suppliedTargetAmount, targetDecimals) !== sent) {
      throw new BadRequestException(
        tr(
          "errors.transactions.transferSameCurrencyMustConserve",
          `A transfer between two ${targetCurrencyCode} accounts must move the same amount on both sides (received ${roundMoney(suppliedTargetAmount, targetDecimals)} against ${sent})`,
          { currency: targetCurrencyCode, amount: sent },
        ),
      );
    }
    return { amount: roundMoney(-amount, sourceDecimals), exchangeRate: 1 };
  }

  if (!stated) return null;
  const received = roundMoney(suppliedTargetAmount, targetDecimals);
  // Zero on one side only is value created or destroyed, not a rate.
  if ((sent === 0) !== (received === 0)) {
    throw new BadRequestException(
      tr(
        "errors.transactions.transferAmountsMustAgreeOnZero",
        `A transfer must move a non-zero amount on both sides, or zero on both (received ${sent} against ${received})`,
        { amount: sent, toAmount: received },
      ),
    );
  }
  // Zero on both sides moves nothing; the market path records the pair's rate
  // for it as it always has.
  if (sent === 0) return null;
  const impliedRate = roundFxRate(received / sent);
  if (!Number.isFinite(impliedRate) || impliedRate <= 0) {
    throw new BadRequestException(
      tr(
        "errors.transactions.transferImpliedRateInvalid",
        `The destination amount ${received} implies an unusable exchange rate against the source amount ${sent}`,
        { amount: sent, toAmount: received },
      ),
    );
  }
  // The counterpart moves the other way from the split line: a line taking
  // money out of the parent's account puts it into the target.
  return {
    amount: amount < 0 ? received : -received,
    exchangeRate: impliedRate,
  };
}

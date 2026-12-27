import type {
  MappedInvestments,
  MappedSecurities,
  MappedSecuritySplit,
} from "../model/mny-import-model";
import type { MnyWarning } from "../model/mny-warnings";
import type { MnyInvestmentData } from "../tables/read-investments";
import type { MnyTransactionData } from "../tables/read-transactions";

/** What a split history entry can hold: its columns are `NUMERIC(20, 8)`. */
const SPLIT_SHARE_LIMIT = 1e12;

export interface MapSecuritySplitsInput {
  readonly transactions: Pick<MnyTransactionData, "actionCodes">;
  readonly investments: Pick<
    MnyInvestmentData,
    "securitySplits" | "splitSecurities"
  >;
  readonly securities: Pick<MappedSecurities, "byHandle">;
}

export interface MappedSecuritySplits {
  readonly splits: NonNullable<MappedInvestments["securitySplits"]>;
  readonly warnings: readonly MnyWarning[];
}

/**
 * The `SEC_SPLIT` rows the file records, as each security's split history
 * (`docs/specs/security-split-history.md`). None of them is applied to a
 * position.
 *
 * The importer used to synthesize a SPLIT transaction per holder, on the design's
 * premise that ignoring a split leaves every later position wrong by its ratio.
 * **Money does not adjust its own share counts for these rows**, so applying them
 * makes the import disagree with the file. Two files say so, at seven positions,
 * with no counter-example:
 *
 * - The maintainer's brokerage held 200 VTI bought pre-`SEC_SPLIT` plus 100
 *   after, and transferred the account away with a single 300-share row. Money's
 *   `LOT` rows for both purchases are fully consumed by that transfer; applying
 *   the 1:2 ratio leaves 200 shares in an account Money shows as empty. XIU
 *   (1:4), XIC (1:4) and VWO (1:2) each do the same thing.
 * - Money Plus's own `sample.mny` agrees: `LOT` holds 3 MSFT against 6 replayed
 *   with the 1:2 split, 50 LEH against 1,225, and 110.25 ADM against 115.7625.
 *
 * The price series makes the reason visible. A split's `SP` row carries
 * `dPrice = 0` and `src = 0` -- a marker in the quote history, not a quote -- and
 * the prices either side of it are continuous, in the same units as the
 * transactions. `SEC_SPLIT` is quote-feed metadata: it turns up for securities
 * the user never held, and for the annual 1:1 "splits" Canadian ETFs record
 * against a reinvested distribution.
 *
 * So the rows are recorded rather than acted on, and only when they could have
 * mattered: a ratio of exactly 1 changes no position, and a security the import
 * left behind has no history to write to.
 *
 * A Money 97-2001 split is recorded without a warning, because there the reason
 * is measured rather than inferred: recording a split rewrites the trades before
 * it. Two copies of the same Money 99 file, before and after a 1:2 AMZN split
 * was recorded, differ by exactly that -- every AMZN `TRN_INV.qty` and
 * `LOT.qty` doubled, every `TRN_INV.dPrice` and quote halved, the other
 * securities untouched. Money 2000 does the same (issue #2975): its author's
 * copy from before a 2:1 split holds the fund purchase as 3.125 at 32.00, the
 * later file as 6.25 at 16.00, with the date, fee and cash unchanged. The
 * positions read from the file already include the split, so a warning would
 * only send the user to check a correct number.
 */
export function mapSecuritySplits(
  input: MapSecuritySplitsInput,
): MappedSecuritySplits {
  const { securitySplits, splitSecurities } = input.investments;
  const splits: MappedSecuritySplit[] = [];
  const warnings: MnyWarning[] = [];

  for (const split of securitySplits) {
    const securityHandle =
      split.handle === null ? undefined : splitSecurities.get(split.handle);
    const security =
      securityHandle === undefined
        ? undefined
        : input.securities.byHandle.get(securityHandle);

    if (
      security === undefined ||
      split.recordDate === null ||
      !isShareCount(split.sharesBefore) ||
      !isShareCount(split.sharesAfter) ||
      split.sharesBefore === split.sharesAfter
    ) {
      continue;
    }

    splits.push({
      securityHandle: security.handle,
      splitDate: split.recordDate,
      newShares: split.sharesAfter,
      oldShares: split.sharesBefore,
    });
    if (input.transactions.actionCodes === "moneyPlus") {
      warnings.push({
        code: "securitySplitNotApplied",
        subject: security.symbol,
        detail: `${split.recordDate}: ${split.sharesBefore} -> ${split.sharesAfter}`,
      });
    }
  }

  return { splits, warnings };
}

/** Above zero once rounded to the column's eight places, and inside it. */
function isShareCount(shares: number): boolean {
  return (
    Number.isFinite(shares) && shares >= 1e-8 && shares < SPLIT_SHARE_LIMIT
  );
}

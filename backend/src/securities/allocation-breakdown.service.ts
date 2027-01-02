import { Injectable } from "@nestjs/common";
import { stripBrokerageSuffix } from "../accounts/account-name.util";
import { Account } from "../accounts/entities/account.entity";
import { FxAggregate, shareOf } from "../common/fx-aggregate";
import { roundToDecimals } from "../common/round.util";
import {
  AllocationView,
  LookThroughContribution,
  SectorWeightingService,
  UnclassifiedReason,
  WeightingCompleteness,
} from "./sector-weighting.service";

/** One security, account or cash account inside a slice. */
export interface AllocationItemDetail {
  kind: "security" | "account" | "cashAccount";
  id: string;
  symbol: string | null;
  name: string;
  /** The portion that counts toward the slice; the items sum to the slice. */
  value: number;
  /** The whole security or balance the portion is part of. */
  fullValue: number;
  /** The portion's percentage of `fullValue`. */
  weightPercent: number;
  /** null when the slice is zero or less. */
  percentageOfSlice: number | null;
  percentageOfPortfolio: number;
  /** Why it is unclassified; only on items of `unclassified`. */
  reason?: UnclassifiedReason;
}

export interface AllocationSlice {
  /** A security id or `cash` by security; the rollup's bucket id otherwise. */
  id: string;
  name: string;
  /** The security's symbol, by security only. */
  symbol: string | null;
  /** The canonical name to translate; `cash` for account cash in every view. */
  key: string | null;
  value: number;
  percentage: number;
  items: AllocationItemDetail[];
}

export interface AllocationBreakdown extends WeightingCompleteness {
  by: AllocationView;
  currencyCode: string;
  /** null while anything could not be valued. */
  totalPortfolioValue: number | null;
  /** Every slice, largest first. */
  slices: AllocationSlice[];
  unclassified: AllocationSlice | null;
  /** The net account cash debt no slice shows, as a positive amount. */
  undrawnCashDebt: number | null;
  /** Short positions the by-security view leaves out. */
  undrawnSymbols: string[];
}

/** An item before rounding: one row's contributions added up. */
interface ItemParts {
  kind: AllocationItemDetail["kind"];
  id: string;
  symbol: string | null;
  name: string;
  value: FxAggregate;
  fullValue: FxAggregate;
  weight: number;
  reason?: UnclassifiedReason;
}

/**
 * The allocation report (docs/specs/asset-allocation-report.md): each slice of
 * a view with the securities and accounts that make it up. The slices are the
 * ones `SectorWeightingService` gives the charts; this only names their parts.
 */
@Injectable()
export class AllocationBreakdownService {
  constructor(private readonly weightings: SectorWeightingService) {}

  async getBreakdown(
    userId: string,
    by: AllocationView,
    accountIds?: string[],
  ): Promise<AllocationBreakdown> {
    const {
      items: buckets,
      detail,
      totalPortfolioValue,
      knownSubtotal: _netOfShorts,
      totalDirectValue: _direct,
      totalEtfValue: _etf,
      unclassifiedValue,
      unclassifiedPercentage,
      ...completeness
    } = await this.weightings.getLookThrough(by, userId, accountIds);

    const bySlice = new Map<string | null, LookThroughContribution[]>();
    for (const part of detail.contributions) {
      bySlice.set(part.bucketId, [...(bySlice.get(part.bucketId) ?? []), part]);
    }
    const itemsOf = (bucketId: string | null) => {
      const parts = bySlice.get(bucketId) ?? [];
      const rows =
        by === "security"
          ? parts.map((part) => accountRow(part, detail.accounts))
          : securityRows(parts);
      return shape(rows, detail.total, detail.places);
    };

    const slices = buckets.map((bucket): AllocationSlice => {
      const held = bySlice.get(bucket.id)?.[0]?.source;
      const security =
        by === "security" && held?.kind === "security"
          ? held.holding.security
          : null;
      return {
        id: by === "security" ? (bucket.key ?? bucket.id) : bucket.id,
        name: security?.name ?? bucket.name,
        symbol: security?.symbol ?? null,
        key: security ? null : bucket.key,
        value: bucket.totalValue,
        percentage: bucket.percentage,
        items: itemsOf(bucket.id),
      };
    });

    const unclassifiedItems = itemsOf(null);
    return {
      by,
      currencyCode: detail.currencyCode,
      totalPortfolioValue,
      knownSubtotal: detail.total.knownSubtotalAt(detail.places),
      ...completeness,
      slices,
      unclassified:
        unclassifiedItems.length > 0
          ? {
              id: "other",
              name: "Other",
              symbol: null,
              key: null,
              value: unclassifiedValue,
              percentage: unclassifiedPercentage,
              items: unclassifiedItems,
            }
          : null,
      undrawnCashDebt: detail.undrawnCashDebt
        ? -detail.undrawnCashDebt.knownSubtotalAt(detail.places)
        : null,
      undrawnSymbols: detail.undrawnSymbols,
    };
  }
}

/** By security: the account that holds it, or the cash account itself. */
function accountRow(
  { source, value, fullValue, weight }: LookThroughContribution,
  accounts: ReadonlyMap<string, Pick<Account, "name" | "accountSubType">>,
): ItemParts {
  const id =
    source.kind === "cashAccount"
      ? source.account.id
      : source.holding.accountId;
  return {
    kind: source.kind === "cashAccount" ? "cashAccount" : "account",
    id,
    symbol: null,
    name:
      source.kind === "cashAccount"
        ? source.account.name
        : stripBrokerageSuffix(
            accounts.get(id)?.name ?? "",
            accounts.get(id)?.accountSubType,
          ),
    value,
    fullValue,
    weight,
  };
}

/** The other views: a security held in several accounts is one row. */
function securityRows(parts: LookThroughContribution[]): ItemParts[] {
  const rows = new Map<string, ItemParts>();
  for (const { source, value, fullValue, weight, reason } of parts) {
    const { kind } = source;
    const id =
      source.kind === "cashAccount"
        ? source.account.id
        : source.holding.securityId;
    const known = rows.get(`${kind}:${id}`);
    if (known) {
      // The split is the security's, so its weight is the same in each account.
      rows.set(`${kind}:${id}`, {
        ...known,
        value: FxAggregate.sum([known.value, value]),
        fullValue: FxAggregate.sum([known.fullValue, fullValue]),
      });
      continue;
    }
    rows.set(`${kind}:${id}`, {
      kind,
      id,
      symbol:
        source.kind === "cashAccount" ? null : source.holding.security.symbol,
      name:
        source.kind === "cashAccount"
          ? source.account.name
          : source.holding.security.name,
      value,
      fullValue,
      weight,
      reason,
    });
  }
  return [...rows.values()];
}

/**
 * The rows as displayed, largest first: apportioned so they sum to the slice's
 * own reading (rule 6 of report-rounding-and-aggregation.md), each share
 * divided from the unrounded sums. A row worth nothing is left out.
 */
function shape(
  rows: ItemParts[],
  total: FxAggregate,
  places: number,
): AllocationItemDetail[] {
  const slice = FxAggregate.sum(rows.map((row) => row.value));
  const units = FxAggregate.apportionUnits(
    rows.map((row) => row.value),
    places,
  );
  return rows
    .map(({ value, fullValue, weight, ...row }, index) => ({
      drawn: value.sign !== 0,
      item: {
        ...row,
        value: Number(`${units[index]}e-${places}`),
        fullValue: fullValue.knownSubtotalAt(places),
        weightPercent: roundToDecimals(weight * 100, 2),
        percentageOfSlice:
          slice.sign > 0 ? roundToDecimals(shareOf(value, slice), 2) : null,
        percentageOfPortfolio: roundToDecimals(shareOf(value, total), 2),
      },
    }))
    .filter(({ drawn }) => drawn)
    .map(({ item }) => item)
    .sort((a, b) => b.value - a.value);
}

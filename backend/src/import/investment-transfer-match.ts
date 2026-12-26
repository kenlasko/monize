import { MONEY_SCALE, roundMoney } from "../common/round.util";
import type { ImportContext } from "./import-context";
import { transferAccountIdOf } from "./import-transfer-dedupe";
import {
  isQifCashTransfer,
  qifCashTransferAmount,
} from "./qif-cash-transfer-action";
import { statusFromQifFlags } from "./qif-status.util";
import { TransactionStatus } from "../transactions/entities/transaction-status.enum";

/**
 * How an investment file's cash transfers (XIn, XOut and their kin) between
 * accounts in two currencies find their other side (issue #3302).
 *
 * Each account's rows state only its own amount, so the two sides of one
 * transfer never carry the same figure, and an estimate at the market rate
 * equals neither. Same-currency transfers do not come here: their two sides
 * are equal, and `processCashTransfer` counts them.
 *
 * Two places hold the other side: the same file, when it carries both accounts
 * (`pairFileTransfers`), and the ledger, when an earlier file or account block
 * wrote an estimate for this account (`planTransfer`). Both pair through
 * `pairSides`: rows of one date and one pair of accounts belong together when
 * each side holds a single amount, or when the day's market rate leaves one
 * ledger they can make. Anything else is not guessed.
 *
 * Everything here is pure; `import-investment-processor.service.ts` reads the
 * ledger and writes.
 */

/** How far a stated amount may be from the market rate's and still fit it. */
const RATE_TOLERANCE = 0.1;

/** One cash transfer row of an investment file. */
export interface StatedTransfer {
  /** The parsed row, by reference: the processor looks its own row up by it. */
  readonly row: any;
  /** The account block the row is in: one account is imported per block. */
  readonly block: number;
  /** The cash account the row belongs to. */
  readonly accountId: string;
  /** Signed as `accountId` holds it: negative when the money leaves it. */
  readonly amount: number;
  readonly isVoid: boolean;
}

/** The two sides of the transfers of one date, from one account to another. */
interface TransferGroup {
  readonly out: readonly StatedTransfer[];
  readonly in: readonly StatedTransfer[];
}

/** What a file says about the sides of one group. */
export interface FilePairs {
  /** The other side of each paired row, in both directions. */
  readonly partnerOf: ReadonlyMap<StatedTransfer, StatedTransfer>;
  /** Both sides hold rows that could not be told apart. */
  readonly contested: boolean;
}

/** Every cash transfer of an import's investment rows, in processing order. */
export interface InvestmentTransferIndex {
  readonly byRow: ReadonlyMap<object, StatedTransfer>;
  readonly groups: ReadonlyMap<string, TransferGroup>;
  /** `filePairsOf`'s memo: a group's pairs, resolved once per import. */
  readonly filePairs: Map<string, FilePairs>;
}

/** A transfer leg the importing account already holds, with its other leg. */
export interface RecordedLeg {
  readonly id: string;
  readonly amount: number;
  /** The other leg's amount; `null` for a split parent, whose total it is not. */
  readonly otherAmount: number | null;
  /** The amount is the importer's estimate, not a stated one. */
  readonly provisional: boolean;
  /**
   * The other leg is the estimate, so this account's own file stated `amount`
   * and no other row of it can be this transfer.
   */
  readonly otherProvisional: boolean;
  readonly isVoid: boolean;
}

/** What to do with one stated transfer. */
export type TransferPlan<L extends RecordedLeg = RecordedLeg> =
  /** The account already holds this row. */
  | { readonly kind: "recorded" }
  /** The row states the amount `leg` estimates. */
  | { readonly kind: "confirm"; readonly leg: L }
  /** The same file states the other side: write both as stated. */
  | { readonly kind: "pair"; readonly partner: StatedTransfer }
  /** It belongs to a recorded transfer, and which one is not known. */
  | { readonly kind: "unmatched" }
  /** Nothing states the other side yet. */
  | { readonly kind: "estimate" };

const sizeOf = (amount: number): number =>
  roundMoney(Math.abs(amount), MONEY_SCALE);

const sameSize = (a: number, b: number): boolean => sizeOf(a) === sizeOf(b);

/**
 * Live entries before VOID ones, each in order: a VOID row or leg moves no
 * balance, so it is matched only with what the live ones leave.
 */
const liveFirst = <T extends { readonly isVoid: boolean }>(
  entries: readonly T[],
): T[] => [
  ...entries.filter((entry) => !entry.isVoid),
  ...entries.filter((entry) => entry.isVoid),
];

const isUniform = (sizes: readonly number[]): boolean =>
  new Set(sizes).size === 1;

/**
 * Whether two amounts of one currency are close enough to be one transfer's.
 * The same answer whichever of the two is the estimate, so an import's file
 * order cannot change it.
 */
function isWithinTolerance(a: number, b: number): boolean {
  return Math.max(a, b) <= Math.min(a, b) * (1 + RATE_TOLERANCE);
}

/** The group a transfer of `amount` on `date` belongs to. */
function groupKeyOf(
  date: string,
  accountId: string,
  otherAccountId: string,
  amount: number,
): string {
  const [from, to] =
    amount < 0 ? [accountId, otherAccountId] : [otherAccountId, accountId];
  return `${date}|${from}|${to}`;
}

/**
 * Index the cash transfers of the investment rows an import is about to
 * process: `blocks` is each account block's cash account and rows, in the order
 * they are processed. A row naming no known account, its own account or a zero
 * amount is no transfer between two accounts and is left out.
 */
export function indexInvestmentTransfers(
  blocks: readonly { cashAccountId: string; rows: readonly any[] }[],
  accountMap: ImportContext["accountMap"],
): InvestmentTransferIndex {
  const byRow = new Map<object, StatedTransfer>();
  const groups = new Map<
    string,
    { out: StatedTransfer[]; in: StatedTransfer[] }
  >();
  for (const [block, { cashAccountId, rows }] of blocks.entries()) {
    for (const row of rows) {
      if (!row.isTransfer || !row.transferAccount) continue;
      if (!isQifCashTransfer(row.action ?? "", row.transferAccount)) continue;
      const otherAccountId = transferAccountIdOf(
        { accountMap },
        row.transferAccount,
      );
      const amount = qifCashTransferAmount(row);
      if (!otherAccountId || otherAccountId === cashAccountId) continue;
      if (amount === 0) continue;

      const stated: StatedTransfer = {
        row,
        block,
        accountId: cashAccountId,
        amount,
        isVoid: statusFromQifFlags(row) === TransactionStatus.VOID,
      };
      const key = groupKeyOf(row.date, cashAccountId, otherAccountId, amount);
      const group = groups.get(key) ?? { out: [], in: [] };
      group[amount < 0 ? "out" : "in"].push(stated);
      groups.set(key, group);
      byRow.set(row, stated);
    }
  }
  return { byRow, groups, filePairs: new Map() };
}

/** The rows of `stated`'s own side that its account block holds, in order. */
export function ownSideOf(
  index: InvestmentTransferIndex,
  stated: StatedTransfer,
  otherAccountId: string,
): readonly StatedTransfer[] {
  const group = index.groups.get(
    groupKeyOf(
      stated.row.date,
      stated.accountId,
      otherAccountId,
      stated.amount,
    ),
  );
  const side = stated.amount < 0 ? group?.out : group?.in;
  return side?.filter((row) => row.block === stated.block) ?? [stated];
}

/**
 * Pair the rows of two sides, each row once and equal amounts in order.
 *
 * With one amount on each side every pairing is the same pairing. Otherwise
 * the amounts that fit one another are taken as a group, and a group is paired
 * only when every way to pair it writes the same ledger: when one side of it
 * holds a single amount, on at least as many rows as the other. Two payments
 * of 100 received as 73 and 74 are such a group; 100 and 102 against 73 and 74
 * are not. The rule is per group, not per side, so a transfer that is settled
 * and gone cannot change the answer for the ones that are left. `fits` is
 * `null` when no rate can tell.
 */
function pairSides<L, R>(
  lefts: readonly L[],
  rights: readonly R[],
  sizeOfLeft: (left: L) => number,
  sizeOfRight: (right: R) => number,
  uniform: boolean,
  fits: ((left: number, right: number) => boolean) | null,
): [L, R][] {
  const zip = (ls: readonly L[], rs: readonly R[]): [L, R][] =>
    ls.slice(0, rs.length).map((left, i) => [left, rs[i]]);
  if (uniform) return zip(lefts, rights);
  if (!fits) return [];

  const leftSizes = [...new Set(lefts.map(sizeOfLeft))];
  const rightSizes = [...new Set(rights.map(sizeOfRight))];
  const rightsFor = (left: number) => rightSizes.filter((r) => fits(left, r));
  const leftsFor = (right: number) => leftSizes.filter((l) => fits(l, right));

  return leftSizes.flatMap((left) => {
    const groupRights = rightsFor(left);
    if (groupRights.length === 0) return [];
    const groupLefts = leftsFor(groupRights[0]);
    // Each group once, at its first amount.
    if (groupLefts[0] !== left) return [];
    const closed =
      groupLefts.every((l) => rightsFor(l).length === groupRights.length) &&
      groupRights.every((r) => leftsFor(r).length === groupLefts.length);
    if (!closed) return [];

    const ls = lefts.filter((row) => groupLefts.includes(sizeOfLeft(row)));
    const rs = rights.filter((row) => groupRights.includes(sizeOfRight(row)));
    const sameLedger =
      (groupLefts.length === 1 && groupRights.length === 1) ||
      (groupLefts.length === 1 && ls.length >= rs.length) ||
      (groupRights.length === 1 && rs.length >= ls.length);
    return sameLedger ? zip(ls, rs) : [];
  });
}

const NO_FILE_PAIRS: FilePairs = { partnerOf: new Map(), contested: false };

/**
 * The pairs the file itself states for the group `stated` is in. `rateOf` is
 * asked for the market rate from the paying to the receiving account's currency
 * only when the amounts alone do not decide.
 */
export async function filePairsOf(
  index: InvestmentTransferIndex,
  stated: StatedTransfer,
  otherAccountId: string,
  rateOf: () => Promise<number | null>,
): Promise<FilePairs> {
  const key = groupKeyOf(
    stated.row.date,
    stated.accountId,
    otherAccountId,
    stated.amount,
  );
  const known = index.filePairs.get(key);
  if (known) return known;
  const group = index.groups.get(key);
  const pairs = group ? await pairFileTransfers(group, rateOf) : NO_FILE_PAIRS;
  index.filePairs.set(key, pairs);
  return pairs;
}

async function pairFileTransfers(
  group: TransferGroup,
  rateOf: () => Promise<number | null>,
): Promise<FilePairs> {
  if (group.out.length === 0 || group.in.length === 0) return NO_FILE_PAIRS;
  const size = (stated: StatedTransfer) => sizeOf(stated.amount);
  const uniform =
    isUniform(group.out.map(size)) && isUniform(group.in.map(size));
  const rate = uniform ? null : await rateOf();
  const pairs = pairSides(
    liveFirst(group.out),
    liveFirst(group.in),
    size,
    size,
    uniform,
    rate === null
      ? null
      : (paid, received) => isWithinTolerance(paid * rate, received),
  );
  return {
    partnerOf: new Map(
      pairs.flatMap(([paid, received]) => [
        [paid, received],
        [received, paid],
      ]),
    ),
    contested:
      pairs.length < group.out.length && pairs.length < group.in.length,
  };
}

/**
 * What to do with `stated`, given every row its account block holds for the
 * same date, accounts and direction (`ownSide`) and every leg the account has
 * recorded for them (`legs`, oldest first).
 *
 * The answer is for the whole side at once, so it does not depend on which row
 * is processed first, and it is worked out again for each row from the ledger
 * as it then stands: a row already written is `recorded`, and one that failed
 * leaves nothing behind.
 */
export function planTransfer<L extends RecordedLeg>(
  stated: StatedTransfer,
  ownSide: readonly StatedTransfer[],
  filePairs: FilePairs,
  legs: readonly L[],
): TransferPlan<L> {
  const plans = new Map<StatedTransfer, TransferPlan<L>>();
  const rows = liveFirst(ownSide);
  // Each leg answers for one row.
  const free = new Set(liveFirst(legs));
  const claim = (matches: (leg: L) => boolean): L | undefined => {
    const leg = [...free].find(matches);
    if (leg) free.delete(leg);
    return leg;
  };

  // A stated amount the account already holds. An estimate is not one, even
  // when it is equal: the row is what confirms it. Of several equal legs a row
  // is the one whose other side is its partner's amount, then one on its own
  // side of VOID, before one the person has since voided.
  const isPartners = (row: StatedTransfer, leg: L) => {
    const partner = filePairs.partnerOf.get(row);
    return (
      !!partner &&
      leg.otherAmount !== null &&
      sameSize(leg.otherAmount, partner.amount)
    );
  };
  const preferences: ((row: StatedTransfer, leg: L) => boolean)[] = [
    (row, leg) => leg.isVoid === row.isVoid && isPartners(row, leg),
    (row, leg) => leg.isVoid === row.isVoid,
    () => true,
  ];
  for (const preferred of preferences) {
    for (const row of rows) {
      if (plans.has(row)) continue;
      const leg = claim(
        (l) =>
          !l.provisional && sameSize(l.amount, row.amount) && preferred(row, l),
      );
      if (leg) plans.set(row, { kind: "recorded" });
    }
  }

  // The file states the other side, so the leg is the one linked to exactly
  // that amount. When that transfer is recorded at another stated amount, the
  // row is neither a new transfer nor a reason to overwrite it.
  for (const row of rows) {
    const partner = filePairs.partnerOf.get(row);
    if (!partner || plans.has(row)) continue;
    const estimate = claim((l) => l.provisional && isPartners(row, l));
    if (estimate) {
      plans.set(row, { kind: "confirm", leg: estimate });
    } else if (claim((l) => !l.provisional && isPartners(row, l))) {
      plans.set(row, { kind: "unmatched" });
    } else {
      plans.set(row, { kind: "pair", partner });
    }
  }

  // An estimate at exactly the row's amount is its, whatever else is close.
  for (const row of rows) {
    if (plans.has(row)) continue;
    const leg = claim((l) => l.provisional && sameSize(l.amount, row.amount));
    if (leg) plans.set(row, { kind: "confirm", leg });
  }

  // The rest are matched with the estimates that are left.
  const open = rows.filter((row) => !plans.has(row));
  const estimates = [...free].filter((leg) => leg.provisional);
  const pairs = pairSides(
    open,
    estimates,
    (row) => sizeOf(row.amount),
    (leg) => sizeOf(leg.amount),
    !filePairs.contested &&
      isUniform(rows.map((row) => sizeOf(row.amount))) &&
      isUniform(estimates.map((leg) => sizeOf(leg.amount))),
    isWithinTolerance,
  );
  for (const [row, leg] of pairs) plans.set(row, { kind: "confirm", leg });
  const plan = plans.get(stated);
  if (plan) return plan;

  // A row close to a confirmed amount no row of the file states may be that
  // transfer: the person confirmed the estimate, or it was written before
  // estimates were flagged. Writing it as a new one would record it twice.
  const mayBeRecorded = [...free].some(
    (leg) =>
      !leg.provisional &&
      !leg.otherProvisional &&
      isWithinTolerance(sizeOf(leg.amount), sizeOf(stated.amount)),
  );
  return pairs.length < estimates.length || mayBeRecorded
    ? { kind: "unmatched" }
    : { kind: "estimate" };
}

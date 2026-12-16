import { MnyBill } from "../model/mny-rows";
import { toDate, toHandle, toInteger, toNumber } from "../model/mny-values";
import { MnyDatabase } from "../msisam/open-mny";
import { keepsSeriesInTransactions, readTemplateBills } from "./template-bills";
import { RowSpec, TableAvailability, readTableByName } from "./table-reader";

/**
 * Reader for `BILL`, Money's scheduled bills and deposits.
 *
 * Money 97-99 and the Money 2000 / 2001 MSISAM files have no `BILL` table --
 * assuming the Money Plus table set is what crash-looped the PR #192 proof of
 * concept on a Money 2001 file. They keep their series as `TRN` templates
 * instead, which `readTemplateBills` turns into `BILL` rows.
 */

const BILL_SPEC: RowSpec<MnyBill> = {
  handle: { from: "hbill", as: toHandle },
  status: { from: "st", as: (value) => toInteger(value, -1) },
  frequency: { from: "frq", as: (value) => toInteger(value, -1) },
  occurrencesPerUnit: { from: "cFrqInst", as: (value) => toNumber(value, 1) },
  nextDue: { from: "dt", as: toDate },
  templateTransaction: { from: "lHtrn", as: toHandle },
  series: { from: "hbillHead", as: toHandle },
  // -1, not 0, when absent: 0 is a real first instance, and a made-up one
  // would let the cadence divide a gap by a step the file never stated.
  instance: { from: "iinst", as: (value) => toInteger(value, -1) },
  endsOn: { from: "dtMax", as: toDate },
  maxInstances: { from: "cInstMax", as: toInteger },
  nextUnpaidInstance: {
    from: "iinstNextUnpaid",
    as: (value) => toInteger(value, -1),
  },
};

export interface MnyBillData {
  readonly bills: MnyBill[];
  /** False only when neither `BILL` nor `TRN` could be read. */
  readonly supported: boolean;
  readonly availability: TableAvailability;
}

export function readBillData(db: MnyDatabase): MnyBillData {
  if (keepsSeriesInTransactions(db)) {
    return readTemplateBills(db);
  }
  const bills = readTableByName(db, "BILL", BILL_SPEC);

  return {
    bills: bills.rows,
    supported: bills.availability.present,
    availability: bills.availability,
  };
}

import { BenchmarkSeriesDefinition } from "../../bond-adapter";
import { BLS_CPI_LANDING_URL, BLS_HOST } from "./us-bls-cpi";
import { TBILL_13W_SOURCE_URL } from "./us-tbill-13w";
import { TREASURY_HOST } from "./series/series-source";
import { FISCAL_DATA_HOST, I_BOND_INFLATION_URL } from "./us-i-bond-inflation";

export const US_CPI_U_NSA = "US_CPI_U_NSA";
export const US_TBILL_13W_MMY = "US_TBILL_13W_MMY";
export const US_I_BOND_INFLATION = "US_I_BOND_INFLATION";

/**
 * The series the TIPS and the floating rate notes reference (country spec
 * section 6), and the semiannual inflation rate of Series I savings bonds
 * (`docs/specs/us-savings-bonds.md` section 5).
 */
export const usBenchmarks: readonly BenchmarkSeriesDefinition[] = [
  {
    code: US_CPI_U_NSA,
    kind: "MONTHLY",
    publisher: "BLS",
    sourceUrl: BLS_CPI_LANDING_URL,
    hosts: [BLS_HOST],
    unit: "INDEX_LEVEL",
    providerId: "bls",
  },
  {
    code: US_TBILL_13W_MMY,
    kind: "STEP",
    publisher: "Treasury",
    sourceUrl: TBILL_13W_SOURCE_URL,
    hosts: [TREASURY_HOST],
    unit: "RATE_FRACTION",
    providerId: "treasurydirect",
  },
  {
    code: US_I_BOND_INFLATION,
    kind: "STEP",
    publisher: "Treasury",
    sourceUrl: I_BOND_INFLATION_URL,
    hosts: [FISCAL_DATA_HOST],
    unit: "RATE_FRACTION",
    providerId: "fiscaldata",
  },
];

/**
 * The names a stored exchange answers to besides its canonical code. A security
 * saved from a Yahoo lookup before its exchange was supported holds the display
 * name (`Jakarta`, `Tel Aviv`); that name is a row alias on the server, so a
 * lookup keyed by code must resolve it first. Mirrors the `aliases` of each
 * `EXCHANGE_TABLE` row in `backend/src/securities/exchange-table.ts`;
 * `exchange-aliases.test.ts` fails when the two drift.
 */
export const EXCHANGE_ALIASES: Record<string, readonly string[]> = {
  TSX: ["TSE", "TORONTO", "TORONTO STOCK EXCHANGE"],
  "TSX-V": ["TSXV", "TSX VENTURE"],
  CSE: ["CANADIAN SECURITIES EXCHANGE"],
  BVMF: ["SAO", "SÃO PAULO", "SAO PAULO", "B3"],
  BMV: ["MEXICO", "MEX", "MEXICAN STOCK EXCHANGE"],
  BUE: ["BUENOS AIRES", "BYMA"],
  SGO: ["SANTIAGO", "SANTIAGO STOCK EXCHANGE"],
  LSE: ["LONDON"],
  AMS: ["AMSTERDAM", "EURONEXT AMSTERDAM"],
  MIL: ["MILAN", "BORSA ITALIANA"],
  STO: ["STOCKHOLM", "STOCKHOLM STOCK EXCHANGE", "NASDAQ STOCKHOLM"],
  SIX: ["SWISS", "SIX SWISS EXCHANGE"],
  BME: ["MCE", "MADRID", "MADRID STOCK EXCHANGE CATS", "BOLSA DE MADRID"],
  BRU: ["BRUSSELS", "BRUSSELS STOCK EXCHANGE", "EURONEXT BRUSSELS"],
  LIS: ["LISBON", "LISBON STOCK EXCHANGE", "EURONEXT LISBON"],
  DUB: ["IRISH", "ISE", "EURONEXT DUBLIN"],
  OSL: ["OSLO", "OSLO BORS"],
  CPH: ["COPENHAGEN", "NASDAQ COPENHAGEN"],
  HEL: ["HELSINKI", "NASDAQ HELSINKI"],
  VIE: ["VIENNA", "VIENNA STOCK EXCHANGE", "WIENER BORSE"],
  WSE: ["WARSAW", "WARSAW STOCK EXCHANGE", "GPW"],
  IST: ["ISTANBUL", "BORSA ISTANBUL"],
  ATH: ["ATHENS", "ATHENS STOCK EXCHANGE"],
  PRA: ["PRAGUE", "PRAGUE STOCK EXCHANGE"],
  BUD: ["BUDAPEST", "BUDAPEST STOCK EXCHANGE"],
  HKEX: ["HONG KONG"],
  SHA: ["SHANGHAI", "SHANGHAI STOCK EXCHANGE"],
  SHE: ["SHENZHEN", "SHENZHEN STOCK EXCHANGE"],
  KRX: ["KSE", "KOREA", "KOREA EXCHANGE"],
  TAI: ["TAIWAN", "TAIWAN STOCK EXCHANGE"],
  SGX: ["SES", "SINGAPORE", "SINGAPORE EXCHANGE"],
  BSE: ["BOMBAY", "BOMBAY STOCK EXCHANGE"],
  NSE: ["NSI", "NATIONAL STOCK EXCHANGE OF INDIA"],
  NZX: ["NZSE", "NZE", "NEW ZEALAND"],
  IDX: ["JKT", "JAKARTA", "INDONESIA STOCK EXCHANGE"],
  KLS: ["KUALA LUMPUR", "KUALA LUMPUR STOCK EXCHANGE", "BURSA MALAYSIA"],
  SET: ["THAILAND", "STOCK EXCHANGE OF THAILAND"],
  KOSDAQ: ["KOE"],
  TWO: ["TAIPEI", "TAIPEI EXCHANGE", "TPEX"],
  HOSE: ["VSE", "HO CHI MINH", "VIETNAM"],
  JSE: ["JOHANNESBURG", "JOHANNESBURG STOCK EXCHANGE"],
  TASE: ["TEL AVIV", "TEL AVIV STOCK EXCHANGE"],
  TADAWUL: ["SAUDI", "SAUDI STOCK EXCHANGE", "SAUDI EXCHANGE"],
  QSE: ["DOH", "QATAR", "QATAR STOCK EXCHANGE"],
  DFM: ["DUBAI", "DUBAI FINANCIAL MARKET"],
  CAI: ["EGX", "CAIRO", "CAIRO STOCK EXCHANGE", "EGYPTIAN EXCHANGE"],
};

const CODE_BY_NAME: ReadonlyMap<string, string> = new Map(
  Object.entries(EXCHANGE_ALIASES).flatMap(([code, aliases]) =>
    aliases.map((alias) => [alias.toUpperCase(), code] as const),
  ),
);

/** The canonical code a stored alias stands for, or the name unchanged. */
export function canonicalExchangeName(name: string): string {
  return CODE_BY_NAME.get(name.trim().toUpperCase()) ?? name;
}

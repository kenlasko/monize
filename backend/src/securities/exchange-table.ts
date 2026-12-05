/**
 * One row per canonical exchange: the single place an exchange's provider
 * facts are written. `SECURITY_EXCHANGES`, `EXCHANGE_TO_COUNTRY` and every
 * provider and import map (`exchange-maps.ts`) are derived from it, so adding
 * an exchange is one row here (plus the frontend's `EXCHANGE_OPTIONS` entry and
 * import-currency entry, which cannot import backend code).
 *
 * - `code` is the canonical value a security stores and the pickers offer; the
 *   order of the rows is the order of `SECURITY_EXCHANGES` and the frontend's
 *   `EXCHANGE_OPTIONS` (`frontend/src/lib/constants.test.ts` reads the codes
 *   from this file).
 * - `aliases` are the other names a stored security or a preferred-exchange
 *   setting may carry for the exchange (Yahoo's display name that an older
 *   lookup stored, the long name). Every Yahoo and MSN name map accepts the
 *   code and every alias.
 * - `importCodes` are the other codes an imported file may name the exchange
 *   by (Google Finance's `LON`, `FRA`, `EPA`). Only the import's currency map
 *   accepts them, beside the code: an alias such as `TSE` (Toronto to Yahoo,
 *   Tokyo to many files) would otherwise override the currency a person mapped.
 * - `yahoo.suffix` is the listing suffix Yahoo quotes the exchange under (`""`
 *   for a US venue, whose listings carry none); `yahoo.displays` are the
 *   substrings of Yahoo's `exchDisp` that name it in a search result.
 * - `msnMic` is the ISO MIC MSN names the exchange by.
 * - `CRYPTO` is a coin pair, which trades on no exchange: no country, no
 *   currency, no suffix.
 *
 * Minor quote units (GBp, ZAc) are a property of the quote currency, not the
 * exchange, and stay in `common/quote-minor-unit.util.ts`.
 * `exchange-table.spec.ts` holds the rows to these rules.
 */

export interface ExchangeYahooFacts {
  readonly suffix: string;
  readonly displays: readonly string[];
}

export interface ExchangeRow {
  readonly code: string;
  readonly country: string | null;
  readonly currency: string | null;
  readonly aliases: readonly string[];
  readonly importCodes: readonly string[];
  readonly yahoo: ExchangeYahooFacts | null;
  readonly msnMic: string | null;
}

const ROWS = [
  // North America
  {
    code: "NYSE",
    country: "United States",
    currency: "USD",
    aliases: [],
    importCodes: [],
    yahoo: { suffix: "", displays: ["NYSE", "NYQ"] },
    msnMic: "XNYS",
  },
  {
    code: "NASDAQ",
    country: "United States",
    currency: "USD",
    aliases: [],
    importCodes: [],
    yahoo: { suffix: "", displays: ["NASDAQ", "NMS", "NGM"] },
    msnMic: "XNAS",
  },
  {
    code: "AMEX",
    country: "United States",
    currency: "USD",
    aliases: [],
    importCodes: [],
    yahoo: { suffix: "", displays: ["AMEX"] },
    msnMic: "XASE",
  },
  {
    code: "ARCA",
    country: "United States",
    currency: "USD",
    aliases: [],
    importCodes: ["NYSEARCA"],
    yahoo: { suffix: "", displays: ["ARCA", "PCX"] },
    msnMic: "ARCX",
  },
  {
    code: "BATS",
    country: "United States",
    currency: "USD",
    aliases: [],
    importCodes: [],
    yahoo: { suffix: "", displays: ["BATS"] },
    msnMic: null,
  },
  {
    code: "TSX",
    country: "Canada",
    currency: "CAD",
    aliases: ["TSE", "TORONTO", "TORONTO STOCK EXCHANGE"],
    importCodes: [],
    yahoo: { suffix: ".TO", displays: ["TORONTO", "TSX"] },
    msnMic: "XTSE",
  },
  {
    code: "TSX-V",
    country: "Canada",
    currency: "CAD",
    aliases: ["TSXV", "TSX VENTURE"],
    importCodes: ["TSXV"],
    yahoo: { suffix: ".V", displays: ["TSX VENTURE", "TSXV"] },
    msnMic: "XTSX",
  },
  {
    code: "CSE",
    country: "Canada",
    currency: "CAD",
    aliases: ["CANADIAN SECURITIES EXCHANGE"],
    importCodes: [],
    yahoo: { suffix: ".CN", displays: ["CSE", "CANADIAN"] },
    msnMic: "XCNQ",
  },
  {
    code: "NEO",
    country: "Canada",
    currency: "CAD",
    aliases: [],
    importCodes: [],
    yahoo: { suffix: ".NE", displays: ["NEO"] },
    msnMic: "NEOE",
  },
  // Latin America (and Mexico)
  {
    code: "BVMF",
    country: "Brazil",
    currency: "BRL",
    aliases: ["SAO", "SÃO PAULO", "SAO PAULO", "B3"],
    importCodes: [],
    yahoo: { suffix: ".SA", displays: ["SÃO PAULO", "SAO PAULO"] },
    msnMic: "BVMF",
  },
  {
    code: "BMV",
    country: "Mexico",
    currency: "MXN",
    aliases: ["MEXICO", "MEX", "MEXICAN STOCK EXCHANGE"],
    importCodes: [],
    yahoo: { suffix: ".MX", displays: ["MEXICO"] },
    msnMic: "XMEX",
  },
  {
    code: "BUE",
    country: "Argentina",
    currency: "ARS",
    aliases: ["BUENOS AIRES", "BYMA"],
    importCodes: ["BCBA"],
    yahoo: { suffix: ".BA", displays: ["BUENOS AIRES"] },
    msnMic: "XBUE",
  },
  {
    code: "SGO",
    country: "Chile",
    currency: "CLP",
    aliases: ["SANTIAGO", "SANTIAGO STOCK EXCHANGE"],
    importCodes: [],
    yahoo: { suffix: ".SN", displays: ["SANTIAGO"] },
    msnMic: "XSGO",
  },
  // Europe
  {
    code: "LSE",
    country: "United Kingdom",
    currency: "GBP",
    aliases: ["LONDON"],
    importCodes: ["LON"],
    yahoo: { suffix: ".L", displays: ["LSE", "LONDON"] },
    msnMic: "XLON",
  },
  {
    code: "XETRA",
    country: "Germany",
    currency: "EUR",
    aliases: [],
    importCodes: [],
    yahoo: { suffix: ".DE", displays: ["XETRA", "GER"] },
    msnMic: "XETR",
  },
  {
    code: "Frankfurt",
    country: "Germany",
    currency: "EUR",
    aliases: [],
    importCodes: ["FRA"],
    yahoo: { suffix: ".F", displays: ["FRANKFURT", "FRA"] },
    msnMic: "XFRA",
  },
  {
    code: "Paris",
    country: "France",
    currency: "EUR",
    aliases: [],
    importCodes: ["EPA"],
    yahoo: { suffix: ".PA", displays: ["PARIS", "PAR", "EURONEXT"] },
    msnMic: "XPAR",
  },
  {
    code: "AMS",
    country: "Netherlands",
    currency: "EUR",
    aliases: ["AMSTERDAM", "EURONEXT AMSTERDAM"],
    importCodes: [],
    yahoo: { suffix: ".AS", displays: ["AMSTERDAM"] },
    msnMic: "XAMS",
  },
  {
    code: "MIL",
    country: "Italy",
    currency: "EUR",
    aliases: ["MILAN", "BORSA ITALIANA"],
    importCodes: [],
    yahoo: { suffix: ".MI", displays: ["MILAN"] },
    msnMic: "XMIL",
  },
  {
    code: "STO",
    country: "Sweden",
    currency: "SEK",
    aliases: ["STOCKHOLM", "STOCKHOLM STOCK EXCHANGE", "NASDAQ STOCKHOLM"],
    importCodes: [],
    yahoo: { suffix: ".ST", displays: ["STOCKHOLM"] },
    msnMic: "XSTO",
  },
  {
    code: "SIX",
    country: "Switzerland",
    currency: "CHF",
    aliases: ["SWISS", "SIX SWISS EXCHANGE"],
    importCodes: ["SWX", "VTX", "EBS"],
    yahoo: { suffix: ".SW", displays: ["SWISS"] },
    msnMic: "XSWX",
  },
  {
    code: "BME",
    country: "Spain",
    currency: "EUR",
    aliases: ["MCE", "MADRID", "MADRID STOCK EXCHANGE CATS", "BOLSA DE MADRID"],
    importCodes: [],
    yahoo: { suffix: ".MC", displays: ["MCE", "MADRID"] },
    msnMic: "XMAD",
  },
  {
    code: "BRU",
    country: "Belgium",
    currency: "EUR",
    aliases: ["BRUSSELS", "BRUSSELS STOCK EXCHANGE", "EURONEXT BRUSSELS"],
    importCodes: ["EBR"],
    yahoo: { suffix: ".BR", displays: ["BRUSSELS"] },
    msnMic: "XBRU",
  },
  {
    code: "LIS",
    country: "Portugal",
    currency: "EUR",
    aliases: ["LISBON", "LISBON STOCK EXCHANGE", "EURONEXT LISBON"],
    importCodes: ["ELI"],
    yahoo: { suffix: ".LS", displays: ["LISBON"] },
    msnMic: "XLIS",
  },
  {
    code: "DUB",
    country: "Ireland",
    currency: "EUR",
    aliases: ["IRISH", "ISE", "EURONEXT DUBLIN"],
    importCodes: [],
    yahoo: { suffix: ".IR", displays: ["IRISH", "DUBLIN"] },
    msnMic: "XMSM",
  },
  {
    code: "OSL",
    country: "Norway",
    currency: "NOK",
    aliases: ["OSLO", "OSLO BORS"],
    importCodes: [],
    yahoo: { suffix: ".OL", displays: ["OSLO"] },
    msnMic: "XOSL",
  },
  {
    code: "CPH",
    country: "Denmark",
    currency: "DKK",
    aliases: ["COPENHAGEN", "NASDAQ COPENHAGEN"],
    importCodes: [],
    yahoo: { suffix: ".CO", displays: ["COPENHAGEN"] },
    msnMic: "XCSE",
  },
  {
    code: "HEL",
    country: "Finland",
    currency: "EUR",
    aliases: ["HELSINKI", "NASDAQ HELSINKI"],
    importCodes: [],
    yahoo: { suffix: ".HE", displays: ["HELSINKI", "HEL"] },
    msnMic: "XHEL",
  },
  {
    code: "VIE",
    country: "Austria",
    currency: "EUR",
    aliases: ["VIENNA", "VIENNA STOCK EXCHANGE", "WIENER BORSE"],
    importCodes: [],
    yahoo: { suffix: ".VI", displays: ["VIENNA"] },
    msnMic: "XWBO",
  },
  {
    code: "WSE",
    country: "Poland",
    currency: "PLN",
    aliases: ["WARSAW", "WARSAW STOCK EXCHANGE", "GPW"],
    importCodes: [],
    yahoo: { suffix: ".WA", displays: ["WARSAW", "WSE"] },
    msnMic: "XWAR",
  },
  {
    code: "IST",
    country: "Turkey",
    currency: "TRY",
    aliases: ["ISTANBUL", "BORSA ISTANBUL"],
    importCodes: [],
    yahoo: { suffix: ".IS", displays: ["ISTANBUL", "IST"] },
    msnMic: "XIST",
  },
  {
    code: "ATH",
    country: "Greece",
    currency: "EUR",
    aliases: ["ATHENS", "ATHENS STOCK EXCHANGE"],
    importCodes: [],
    yahoo: { suffix: ".AT", displays: ["ATHENS"] },
    msnMic: "XATH",
  },
  {
    code: "PRA",
    country: "Czech Republic",
    currency: "CZK",
    aliases: ["PRAGUE", "PRAGUE STOCK EXCHANGE"],
    importCodes: [],
    yahoo: { suffix: ".PR", displays: ["PRAGUE"] },
    msnMic: "XPRA",
  },
  {
    code: "BUD",
    country: "Hungary",
    currency: "HUF",
    aliases: ["BUDAPEST", "BUDAPEST STOCK EXCHANGE"],
    importCodes: [],
    yahoo: { suffix: ".BD", displays: ["BUDAPEST", "BUD"] },
    msnMic: "XBUD",
  },
  // Asia-Pacific
  {
    code: "Tokyo",
    country: "Japan",
    currency: "JPY",
    aliases: [],
    importCodes: ["TYO"],
    yahoo: { suffix: ".T", displays: ["TOKYO", "JPX", "TSE"] },
    msnMic: "XTKS",
  },
  {
    code: "HKEX",
    country: "Hong Kong",
    currency: "HKD",
    aliases: ["HONG KONG"],
    importCodes: ["HKG"],
    yahoo: { suffix: ".HK", displays: ["HKEX", "HONG KONG"] },
    msnMic: "XHKG",
  },
  {
    code: "SHA",
    country: "China",
    currency: "CNY",
    aliases: ["SHANGHAI", "SHANGHAI STOCK EXCHANGE"],
    importCodes: [],
    yahoo: { suffix: ".SS", displays: ["SHANGHAI"] },
    msnMic: "XSHG",
  },
  {
    code: "SHE",
    country: "China",
    currency: "CNY",
    aliases: ["SHENZHEN", "SHENZHEN STOCK EXCHANGE"],
    importCodes: [],
    yahoo: { suffix: ".SZ", displays: ["SHENZHEN"] },
    msnMic: "XSHE",
  },
  {
    code: "ASX",
    country: "Australia",
    currency: "AUD",
    aliases: [],
    importCodes: [],
    yahoo: { suffix: ".AX", displays: ["ASX", "SYDNEY", "AUSTRALIAN"] },
    msnMic: "XASX",
  },
  {
    // KOSPI listings (.KS); a KOSDAQ listing (.KQ) belongs to the KOSDAQ row.
    code: "KRX",
    country: "South Korea",
    currency: "KRW",
    aliases: ["KSE", "KOREA", "KOREA EXCHANGE"],
    importCodes: [],
    yahoo: { suffix: ".KS", displays: ["KSE", "KOREA"] },
    msnMic: "XKRX",
  },
  {
    code: "TAI",
    country: "Taiwan",
    currency: "TWD",
    aliases: ["TAIWAN", "TAIWAN STOCK EXCHANGE"],
    importCodes: [],
    yahoo: { suffix: ".TW", displays: ["TAIWAN"] },
    msnMic: "XTAI",
  },
  {
    code: "SGX",
    country: "Singapore",
    currency: "SGD",
    aliases: ["SES", "SINGAPORE", "SINGAPORE EXCHANGE"],
    importCodes: [],
    yahoo: { suffix: ".SI", displays: ["SES", "SINGAPORE"] },
    msnMic: "XSES",
  },
  // BSE and NSE list the same tickers (RELIANCE.BO, RELIANCE.NS), so the
  // exchange alone picks the suffix, and neither row may name the other's
  // suffix, alias or display.
  {
    code: "BSE",
    country: "India",
    currency: "INR",
    aliases: ["BOMBAY", "BOMBAY STOCK EXCHANGE"],
    importCodes: [],
    yahoo: { suffix: ".BO", displays: ["BSE", "BOMBAY"] },
    msnMic: "XBOM",
  },
  {
    code: "NSE",
    country: "India",
    currency: "INR",
    aliases: ["NSI", "NATIONAL STOCK EXCHANGE OF INDIA"],
    importCodes: [],
    yahoo: { suffix: ".NS", displays: ["NSE", "NSI"] },
    msnMic: "XNSE",
  },
  {
    code: "NZX",
    country: "New Zealand",
    currency: "NZD",
    aliases: ["NZSE", "NZE", "NEW ZEALAND"],
    importCodes: ["NZE"],
    yahoo: { suffix: ".NZ", displays: ["NZSE", "NZE", "NZX", "NEW ZEALAND"] },
    msnMic: "XNZE",
  },
  {
    code: "IDX",
    country: "Indonesia",
    currency: "IDR",
    aliases: ["JKT", "JAKARTA", "INDONESIA STOCK EXCHANGE"],
    importCodes: [],
    yahoo: { suffix: ".JK", displays: ["JAKARTA"] },
    msnMic: "XIDX",
  },
  {
    code: "KLS",
    country: "Malaysia",
    currency: "MYR",
    aliases: ["KUALA LUMPUR", "KUALA LUMPUR STOCK EXCHANGE", "BURSA MALAYSIA"],
    importCodes: [],
    yahoo: { suffix: ".KL", displays: ["KUALA LUMPUR"] },
    msnMic: "XKLS",
  },
  {
    code: "SET",
    country: "Thailand",
    currency: "THB",
    aliases: ["THAILAND", "STOCK EXCHANGE OF THAILAND"],
    importCodes: ["BKK"],
    yahoo: { suffix: ".BK", displays: ["THAILAND", "SET"] },
    msnMic: "XBKK",
  },
  {
    code: "KOSDAQ",
    country: "South Korea",
    currency: "KRW",
    aliases: ["KOE"],
    importCodes: [],
    yahoo: { suffix: ".KQ", displays: ["KOSDAQ", "KOE"] },
    msnMic: "XKOS",
  },
  {
    code: "TWO",
    country: "Taiwan",
    currency: "TWD",
    aliases: ["TAIPEI", "TAIPEI EXCHANGE", "TPEX"],
    importCodes: [],
    yahoo: { suffix: ".TWO", displays: ["TAIPEI"] },
    msnMic: "ROCO",
  },
  {
    code: "HOSE",
    country: "Vietnam",
    currency: "VND",
    aliases: ["VSE", "HO CHI MINH", "VIETNAM"],
    importCodes: [],
    yahoo: { suffix: ".VN", displays: ["HOSE", "VSE"] },
    msnMic: "XSTC",
  },
  // Africa and the Middle East
  {
    code: "JSE",
    country: "South Africa",
    currency: "ZAR",
    aliases: ["JOHANNESBURG", "JOHANNESBURG STOCK EXCHANGE"],
    importCodes: ["JNB"],
    yahoo: { suffix: ".JO", displays: ["JOHANNESBURG", "JSE"] },
    msnMic: "XJSE",
  },
  {
    code: "TASE",
    country: "Israel",
    currency: "ILS",
    aliases: ["TEL AVIV", "TEL AVIV STOCK EXCHANGE"],
    importCodes: [],
    yahoo: { suffix: ".TA", displays: ["TEL AVIV"] },
    msnMic: "XTAE",
  },
  {
    code: "TADAWUL",
    country: "Saudi Arabia",
    currency: "SAR",
    aliases: ["SAUDI", "SAUDI STOCK EXCHANGE", "SAUDI EXCHANGE"],
    importCodes: [],
    yahoo: { suffix: ".SR", displays: ["SAUDI"] },
    msnMic: "XSAU",
  },
  {
    code: "QSE",
    country: "Qatar",
    currency: "QAR",
    aliases: ["DOH", "QATAR", "QATAR STOCK EXCHANGE"],
    importCodes: [],
    yahoo: { suffix: ".QA", displays: ["QATAR", "DOH"] },
    msnMic: "DSMD",
  },
  {
    code: "DFM",
    country: "United Arab Emirates",
    currency: "AED",
    aliases: ["DUBAI", "DUBAI FINANCIAL MARKET"],
    importCodes: [],
    yahoo: { suffix: ".AE", displays: ["DUBAI", "DFM"] },
    msnMic: "XDFM",
  },
  {
    // Egyptian Exchange. `.CA` is Cairo on Yahoo, not Canada.
    code: "CAI",
    country: "Egypt",
    currency: "EGP",
    aliases: ["EGX", "CAIRO", "CAIRO STOCK EXCHANGE", "EGYPTIAN EXCHANGE"],
    importCodes: [],
    yahoo: { suffix: ".CA", displays: ["EGX", "CAIRO"] },
    msnMic: "XCAI",
  },
  // Cryptocurrency: a Yahoo `<COIN>-<FIAT>` pair, which trades on no exchange
  // and has no country (so it is absent from `EXCHANGE_TO_COUNTRY`).
  {
    code: "CRYPTO",
    country: null,
    currency: null,
    aliases: [],
    importCodes: [],
    yahoo: null,
    msnMic: null,
  },
] as const satisfies readonly ExchangeRow[];

type CodesOf<T extends readonly { readonly code: string }[]> = {
  readonly [K in keyof T]: T[K] extends { readonly code: infer C } ? C : never;
};

/** Every row, in `SECURITY_EXCHANGES` order. */
export const EXCHANGE_TABLE: readonly ExchangeRow[] = ROWS;

/** The canonical codes, in table order, as a literal tuple (`z.enum` takes it). */
export const EXCHANGE_CODES = ROWS.map((row) => row.code) as unknown as CodesOf<
  typeof ROWS
>;

export type ExchangeCode = (typeof ROWS)[number]["code"];

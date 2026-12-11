/**
 * Microsoft Money's tax-line catalogues, for the `.mny` import
 * (`docs/future-plans/category-tax-groups.md` sections 10.2 and 10.3).
 *
 * `TXSRC.txn` names a tax line by refnum, and the refnum means something only
 * in the edition of Money that wrote the file: German Money reuses numbers from
 * the US range with other meanings (574 is capital income in German, Form 4835
 * "CCC loans" in US). So a catalogue is chosen by the file's locale
 * (`DHD.lcid`, `moneyTaxCatalogueFor`), and a file with no catalogue gets
 * neutral lines instead of a guessed meaning (section 10.4).
 *
 * GENERATED once from the Money Plus install's `WebCache/tax.tbl` (US, TXF
 * refnums 256-685) and `WebCache/taxCDN.tbl` (Canada, refnums 701-795); do not
 * edit the tables below by hand. Rows are `L RNum "Name" Cpy Srt Sgn Frm Line`:
 * level 0 rows are form headers, level 2 rows are lines, and a line belongs to
 * the header above it. The line number is the last `:` token of the `Line`
 * column (`2003:A:1` -> `1`); a column with no line token gives null. Where
 * `tax.tbl` lists one refnum under two forms (655, 656, 664, 665 and 666 under
 * 1099R twice; 674, 675 and 676 under both Schedule K-1 and 1099-MISC) the
 * first row wins.
 *
 * Canada: the level-0 headers of `taxCDN.tbl` are T1 sections ("Total Income",
 * "Net income"), not forms, so every Canadian line is on one form, "T1 General".
 * The table carries 1998's three-digit T1 line numbers (`1998:T1:104`); CRA has
 * used five digits since 2019, so a three-digit number gains "00" (`10400`,
 * plan section 13 Q3). Money's own number stays in the line's `externalRef`.
 *
 * PROVENANCE PENDING (plan section 13 Q4): `name` below is Money's own line
 * text from `tax.tbl` / `taxCDN.tbl`. Refnums, forms and line numbers are
 * facts; whether to keep Microsoft's wording or replace it with the public IRS
 * and CRA titles is Ken's decision. The names live only in the `name` column
 * of these tables, so that swap is one edit here.
 */

/**
 * The `Sgn` column: I income, E expense, S a detail with no amount (a payer's
 * name, a date), B either (a gain or loss).
 */
export type MoneyTaxSign = "I" | "E" | "S" | "B";

export type MoneyTaxEdition = "US" | "CA";

/** A form header: `[refnum, form name]`. */
type FormRow = readonly [refnum: number, name: string];

/** A line: `[refnum, form name, line number, name, sign, allows copies]`. */
type LineRow = readonly [
  refnum: number,
  formName: string,
  lineNumber: string | null,
  name: string,
  sign: MoneyTaxSign,
  allowsCopies: boolean,
];

const US_FORMS: readonly FormRow[] = [
  [458, "W-2"],
  [458, "W-2 (Spouse)"],
  [256, "Form 1040"],
  [270, "Schedule A"],
  [285, "Schedule B"],
  [291, "Schedule C"],
  [497, "Schedule C-EZ"],
  [320, "Schedule D"],
  [325, "Schedule E"],
  [343, "Schedule F"],
  [565, "Schedule H"],
  [446, "Schedule K-1 Worksheet"],
  [643, "1099 DIV"],
  [640, "1099 INT"],
  [634, "1099-G"],
  [553, "1099-MISC"],
  [629, "1099-MSA"],
  [657, "1099 OID"],
  [678, "1099 Q"],
  [473, "1099R"],
  [380, "Form 2106"],
  [400, "Form 2441"],
  [403, "Form 3903"],
  [503, "Form 4137"],
  [412, "Form 4684"],
  [418, "Form 4797"],
  [569, "Form 4835"],
  [425, "Form 4952"],
  [427, "Form 6252"],
  [437, "Form 8606"],
  [441, "Form 8815"],
  [536, "Form 8829"],
  [617, "Form 8839"],
  [639, "Form 8863"],
  [392, "Home Sale Worksheets"],
  [547, "W-2G"],
  [467, "W-2P"],
];

/**
 * Lines in `tax.tbl` order. The last 23 come from its "old categories" section
 * (refnums Money no longer offers but an old file may still carry); each of
 * those is filed under the main-table form its `Line` column names, since the
 * section has only one header of its own (W-2P).
 */
const US_LINES: readonly LineRow[] = [
  [460, "W-2", "1", "Salary", "I", true],
  [461, "W-2", "2", "Federal withholding", "E", true],
  [462, "W-2", "4", "Soc Sec tax withholding", "E", true],
  [463, "W-2", "19", "Local withholding", "E", true],
  [480, "W-2", "6", "Medicare tax withholding", "E", true],
  [464, "W-2", "17", "State withholding", "E", true],
  [465, "W-2", "10", "Dependent care benefits", "I", true],
  [267, "W-2", "12", "Moving exp. reimb.", "I", true],
  [466, "W-2", "c", "Payer", "S", true],
  [506, "W-2 (Spouse)", "1", "Salary, spouse", "I", true],
  [507, "W-2 (Spouse)", "2", "Federal withholding,spouse", "E", true],
  [508, "W-2 (Spouse)", "4", "Soc Sec tax withhld, spouse", "E", true],
  [509, "W-2 (Spouse)", "19", "Local withholding, spouse", "E", true],
  [510, "W-2 (Spouse)", "6", "Medicare tax withhld, spouse", "E", true],
  [511, "W-2 (Spouse)", "17", "State withholding, spouse", "E", true],
  [512, "W-2 (Spouse)", "10", "Dependent care ben., spouse", "I", true],
  [546, "W-2 (Spouse)", "12", "Moving exp. reimb., spouse", "I", true],
  [513, "W-2 (Spouse)", "c", "Payer, spouse", "S", true],
  [257, "Form 1040", "21", "Other income-misc.", "I", false],
  [258, "Form 1040", "7", "Sick pay or disab. pay", "I", false],
  [259, "Form 1040", "21", "Prizes, awards", "I", false],
  [261, "Form 1040", "11", "Alimony received", "I", false],
  [262, "Form 1040", "24", "IRA contribution self", "E", false],
  [481, "Form 1040", "24", "IRA contribution spouse", "E", false],
  [607, "Form 1040", "33", "Med savings contrib, self", "E", false],
  [608, "Form 1040", "33", "Med savings contrib, spouse", "E", false],
  [609, "Form 1040", "30", "SIMPLE contrib, self", "E", false],
  [610, "Form 1040", "30", "SIMPLE contrib, spouse", "E", false],
  [263, "Form 1040", "30", "Keogh deduction", "E", false],
  [516, "Form 1040", "30", "Keogh deduction, spouse", "E", false],
  [517, "Form 1040", "30", "SEP deduction", "E", false],
  [518, "Form 1040", "30", "SEP deduction, spouse", "E", false],
  [264, "Form 1040", "32a", "Alimony paid", "E", false],
  [265, "Form 1040", "31", "Early withd penalty", "E", false],
  [266, "Form 1040", "20a", "Soc. Sec. income", "I", false],
  [611, "Form 1040", "61", "Fed tax w/h, Soc. Sec. inc.", "E", false],
  [483, "Form 1040", "20a", "Soc. Sec. income, spouse", "I", false],
  [612, "Form 1040", "61", "Fed tax w/h,Soc. Sec.,spouse", "E", false],
  [519, "Form 1040", "20a", "RR retirement income", "I", false],
  [613, "Form 1040", "61", "Fed tax w/h, RR retire inc.", "E", false],
  [520, "Form 1040", "20a", "RR retirement inc, spouse", "I", false],
  [614, "Form 1040", "61", "Fed tax w/h,RR retire,spouse", "E", false],
  [268, "Form 1040", "62", "Fed. estimated tax", "E", false],
  [521, "Form 1040", "62", "Fed est. tax, qrtrly", "E", false],
  [269, "Form 1040", "7", "Taxable fringe benefits", "I", false],
  [636, "Form 1040", "25", "Student loan interest", "E", false],
  [680, "Form 1040", "23", "Educator expenses,self", "E", false],
  [681, "Form 1040", "23", "Educator expenses,spouse", "E", false],
  [271, "Schedule A", "20", "Subscriptions", "E", false],
  [272, "Schedule A", "27", "Gambling losses", "E", false],
  [273, "Schedule A", "1", "Medicine and drugs", "E", false],
  [274, "Schedule A", "1", "Med. transport/lodging", "E", false],
  [484, "Schedule A", "1", "Doctors, dentists, hosp.", "E", false],
  [275, "Schedule A", "5", "State taxes", "E", false],
  [544, "Schedule A", "5", "Local taxes", "E", false],
  [522, "Schedule A", "5", "State est. tax, qrtrly", "E", false],
  [276, "Schedule A", "6", "Real estate tax", "E", false],
  [535, "Schedule A", "7", "Personal property taxes", "E", false],
  [277, "Schedule A", "8", "Other taxes", "E", false],
  [280, "Schedule A", "15", "Cash charity contributions", "E", false],
  [485, "Schedule A", "16", "Non-cash charity contrib", "E", false],
  [281, "Schedule A", "21", "Tax preparation fees", "E", false],
  [282, "Schedule A", "22", "Investment man. fees", "E", false],
  [283, "Schedule A", "10", "Home mortgage int. (1098)", "E", false],
  [545, "Schedule A", "11", "Home mortgage int. (no 1098)", "E", false],
  [284, "Schedule A", "12", "Points paid", "E", false],
  [486, "Schedule A", "22", "Misc. (subject to 2%)", "E", false],
  [523, "Schedule A", "27", "Misc. (not subject to 2%)", "E", false],
  [286, "Schedule B", "9a", "Total dividend income", "I", true],
  [683, "Schedule B", "9b", "Qualified dividend", "I", true],
  [487, "Schedule B", "8b", "Div inc., non-taxable", "I", true],
  [488, "Schedule B", "13", "Div inc., capital gain dist", "I", true],
  [684, "Schedule B", "13", "Div inc., PostMay5 cap gain", "I", true],
  [615, "Schedule B", "61", "Fed tax w/h, dividend income", "E", true],
  [287, "Schedule B", "1", "Interest income", "I", true],
  [288, "Schedule B", "1", "US govt. interest", "I", true],
  [289, "Schedule B", "1", "State and mun. bond int.", "I", true],
  [290, "Schedule B", "1", "TE priv. act. bond int", "I", true],
  [489, "Schedule B", "1", "Interest inc., non-taxable", "I", true],
  [490, "Schedule B", "1", "Int inc., fed-tax, state-non", "I", true],
  [491, "Schedule B", "1", "Int inc., fed-non, state-tax", "I", true],
  [492, "Schedule B", "1", "Int inc., orig issue disc", "I", true],
  [616, "Schedule B", "61", "Fed tax w/h, interest income", "E", true],
  [524, "Schedule B", "1", "Seller financed mtge int.", "I", true],
  [292, "Schedule C", null, "Spouse", "S", true],
  [293, "Schedule C", "1", "Gross receipts", "I", true],
  [294, "Schedule C", "24b", "Meals and entertainment", "E", true],
  [493, "Schedule C", "36", "Purchases, cost of goods", "E", true],
  [494, "Schedule C", "37", "Labor, cost of goods sold", "E", true],
  [495, "Schedule C", "38", "Materials, cost of goods", "E", true],
  [496, "Schedule C", "39", "Other costs, cost of goods", "E", true],
  [296, "Schedule C", "2", "Returns and allowances", "E", true],
  [297, "Schedule C", "26", "Wages paid", "E", true],
  [298, "Schedule C", "17", "Legal and professional", "E", true],
  [299, "Schedule C", "20a", "Rent on vehicles, mach, eq", "E", true],
  [300, "Schedule C", "20b", "Rent on other bus prop", "E", true],
  [301, "Schedule C", "22", "Supplies", "E", true],
  [302, "Schedule C", "27", "Other business expense", "E", true],
  [303, "Schedule C", "6", "Other business income", "I", true],
  [304, "Schedule C", "8", "Advertising", "E", true],
  [305, "Schedule C", "27", "Bad debts", "E", true],
  [306, "Schedule C", "9", "Car and truck expenses", "E", true],
  [307, "Schedule C", "10", "Commissions and fees", "E", true],
  [685, "Schedule C", "11", "Contract labor", "E", true],
  [308, "Schedule C", "14", "Employee benefits progs.", "E", true],
  [309, "Schedule C", "12", "Depletion", "E", true],
  [310, "Schedule C", "15", "Insurance (not health)", "E", true],
  [311, "Schedule C", "16a", "Interest expense, mortgage", "E", true],
  [312, "Schedule C", "16b", "Interest expense, other", "E", true],
  [313, "Schedule C", "18", "Office expense", "E", true],
  [314, "Schedule C", "19", "Pension and profit shrg", "E", true],
  [315, "Schedule C", "21", "Repairs and maintenance", "E", true],
  [316, "Schedule C", "23", "Taxes and licenses", "E", true],
  [317, "Schedule C", "24a", "Travel", "E", true],
  [318, "Schedule C", "25", "Utilities", "E", true],
  [319, "Schedule C", "A", "Principal business/prof", "S", true],
  [498, "Schedule C-EZ", null, "Spouse", "S", true],
  [499, "Schedule C-EZ", "1", "Gross receipts", "I", true],
  [500, "Schedule C-EZ", "2", "Total expenses", "E", true],
  [501, "Schedule C-EZ", "A", "Principal business/prof", "S", true],
  [321, "Schedule D", "1", "ST gain/loss - security", "I", true],
  [323, "Schedule D", "8", "LT gain/loss - security", "I", true],
  [673, "Schedule D", null, "Short/Long gain or loss", "I", true],
  [682, "Schedule D", null, "Wash Sale - security", "I", true],
  [644, "Schedule D", "20", "28% cap gain", "I", true],
  [645, "Schedule D", "19", "Unrec sec 1250", "I", true],
  [646, "Schedule D", "20", "Sec 1202 gain", "I", true],
  [677, "Schedule D", "35", "Qualified 5-year gain", "I", true],
  [326, "Schedule E", "3", "Rents received", "I", true],
  [327, "Schedule E", "4", "Royalties received", "I", true],
  [328, "Schedule E", "5", "Advertising", "E", true],
  [329, "Schedule E", "6", "Auto and travel", "E", true],
  [330, "Schedule E", "7", "Cleaning and maintenance", "E", true],
  [331, "Schedule E", "8", "Commissions", "E", true],
  [332, "Schedule E", "9", "Insurance", "E", true],
  [333, "Schedule E", "10", "Legal and professional", "E", true],
  [502, "Schedule E", "11", "Management fees", "E", true],
  [334, "Schedule E", "12", "Mortgage interest exp", "E", true],
  [335, "Schedule E", "13", "Other interest expense", "E", true],
  [336, "Schedule E", "14", "Repairs", "E", true],
  [337, "Schedule E", "15", "Supplies", "E", true],
  [338, "Schedule E", "16", "Taxes", "E", true],
  [339, "Schedule E", "17", "Utilities", "E", true],
  [341, "Schedule E", "18", "Other expenses", "E", true],
  [342, "Schedule E", "1", "Kind/location of property", "S", true],
  [514, "Schedule F", null, "Spouse", "S", true],
  [543, "Schedule F", "12", "Car and truck expense", "E", true],
  [344, "Schedule F", "24", "Labor hired", "E", true],
  [345, "Schedule F", "27", "Repairs and maintenance", "E", true],
  [346, "Schedule F", "23a", "Interest expense-mort", "E", true],
  [347, "Schedule F", "23b", "Interest expense-other", "E", true],
  [348, "Schedule F", "26b", "Rent-land, animals", "E", true],
  [349, "Schedule F", "26a", "Rent-veh., mach., equip.", "E", true],
  [350, "Schedule F", "18", "Feed purchased", "E", true],
  [351, "Schedule F", "28", "Seed and plants purchased", "E", true],
  [352, "Schedule F", "19", "Fertilizers and lime", "E", true],
  [353, "Schedule F", "30", "Supplies purchased", "E", true],
  [355, "Schedule F", "33", "Vet, breeding and medicine", "E", true],
  [356, "Schedule F", "21", "Gasoline, fuel, oil", "E", true],
  [357, "Schedule F", "29", "Storage and warehousing", "E", true],
  [358, "Schedule F", "31", "Taxes", "E", true],
  [359, "Schedule F", "22", "Insurance (not health)", "E", true],
  [360, "Schedule F", "32", "Utilities", "E", true],
  [361, "Schedule F", "20", "Freight and trucking", "E", true],
  [362, "Schedule F", "14", "Conservation expense", "E", true],
  [363, "Schedule F", "25", "Pension and profit shrg", "E", true],
  [364, "Schedule F", "17", "Employee benefit prog.", "E", true],
  [365, "Schedule F", "34", "Other farm expenses", "E", true],
  [366, "Schedule F", "13", "Chemicals", "E", true],
  [367, "Schedule F", "15", "Custom hire (mach. work)", "E", true],
  [368, "Schedule F", "4", "Sales livestock/crops raised", "I", true],
  [369, "Schedule F", "1", "Resales of livestock", "I", true],
  [370, "Schedule F", "9", "Custom hire (machine work)", "I", true],
  [371, "Schedule F", "5a", "Coop. distributions", "I", true],
  [372, "Schedule F", "6a", "Agric. pgm payments", "I", true],
  [373, "Schedule F", "7a", "CCC loans-election", "I", true],
  [374, "Schedule F", "7b", "CCC loans-forfeited", "I", true],
  [375, "Schedule F", "8a", "Crop ins. proceeds-recd", "I", true],
  [376, "Schedule F", "8d", "Crop ins. proceeds-defd", "I", true],
  [377, "Schedule F", "10", "Other farm income", "I", true],
  [378, "Schedule F", "2", "Cost livestock for resale", "E", true],
  [379, "Schedule F", "A", "Principal product", "S", true],
  [567, "Schedule H", "1", "Cash wages paid", "E", true],
  [568, "Schedule H", "5", "Federal tax withheld", "E", true],
  [447, "Schedule K-1 Worksheet", null, "Spouse", "S", true],
  [448, "Schedule K-1 Worksheet", "1", "Ordinary income/loss", "B", true],
  [449, "Schedule K-1 Worksheet", "2", "Rental real est. inc/loss", "B", true],
  [450, "Schedule K-1 Worksheet", "3", "Other rental income/loss", "B", true],
  [451, "Schedule K-1 Worksheet", "4a", "Interest income", "I", true],
  [452, "Schedule K-1 Worksheet", "4b", "Dividends", "I", true],
  [527, "Schedule K-1 Worksheet", "4c", "Royalties", "I", true],
  [453, "Schedule K-1 Worksheet", "4d", "Net ST capital gain/loss", "B", true],
  [454, "Schedule K-1 Worksheet", "4e1", "Net LT capital gain/loss", "B", true],
  [674, "Schedule K-1 Worksheet", "4e2", "28% rate gain(loss)", "B", true],
  [675, "Schedule K-1 Worksheet", "4e3", "Qualified 5-year gain", "B", true],
  [455, "Schedule K-1 Worksheet", "5", "Guaranteed payments", "I", true],
  [456, "Schedule K-1 Worksheet", "6", "Net sec 1231 gain/loss", "B", true],
  [676, "Schedule K-1 Worksheet", "7", "Other Income (loss)", "B", true],
  [528, "Schedule K-1 Worksheet", "19", "Tax-exempt interest", "I", true],
  [679, "Schedule K-1 Worksheet", "17g", "Total Foreign Taxes", "E", true],
  [457, "Schedule K-1 Worksheet", "A", "Partnership or S corp name", "S", true],
  [647, "1099 DIV", "3", "NonTaxable distributions", "I", true],
  [648, "1099 DIV", "5", "Investment Expense, div", "E", true],
  [649, "1099 DIV", "6", "Foreign tax, div", "E", true],
  [650, "1099 DIV", "7", "Foreign country, div", "S", true],
  [651, "1099 DIV", "8", "Cash liquidation", "I", true],
  [652, "1099 DIV", "9", "Non-cash liquidation", "I", true],
  [641, "1099 INT", "6", "Foreign tax, int", "E", true],
  [642, "1099 INT", "7", "Foreign country, int", "S", true],
  [653, "1099 INT", "5", "Intestment expense, int", "E", true],
  [635, "1099-G", null, "Spouse", "S", true],
  [479, "1099-G", "1", "Unemployment comp", "I", true],
  [605, "1099-G", "1a", "Unemployment comp repaid", "E", true],
  [260, "1099-G", "2", "State and local refunds", "I", true],
  [606, "1099-G", "4", "Fed tax w/h,unemploymt comp", "E", true],
  [554, "1099-MISC", null, "Spouse", "S", true],
  [555, "1099-MISC", "1", "Rents", "I", true],
  [556, "1099-MISC", "2", "Royalties", "I", true],
  [557, "1099-MISC", "3", "Other income", "I", true],
  [558, "1099-MISC", "4", "Federal tax withheld", "E", true],
  [559, "1099-MISC", "5", "Fishing boat proceeds", "I", true],
  [560, "1099-MISC", "6", "Medical/health payments", "I", true],
  [561, "1099-MISC", "7", "Nonemployee compensation", "I", true],
  [562, "1099-MISC", "10", "Crop insurance proceeds", "I", true],
  [563, "1099-MISC", "16", "State tax withheld", "E", true],
  [564, "1099-MISC", null, "Payer", "S", true],
  [654, "1099-MISC", "17", "State ID", "S", true],
  [630, "1099-MSA", null, "Spouse", "S", true],
  [631, "1099-MSA", "1", "MSA gross distribution", "I", true],
  [632, "1099-MSA", "2", "MSA earnings-excess contrib", "I", true],
  [633, "1099-MSA", null, "Payer", "S", true],
  [658, "1099 OID", "2", "Other periodic int,OID", "I", true],
  [659, "1099 OID", "3", "Early wdrawal pen, OID", "E", true],
  [660, "1099 OID", "4", "Fed tax wheld, OID", "E", true],
  [661, "1099 OID", "5", "Description", "S", true],
  [662, "1099 OID", "6", "OID, US treas obligl", "I", true],
  [663, "1099 OID", "7", "Investment Expense, OID", "E", true],
  [672, "1099 Q", "1", "Gross distribution", "I", true],
  [474, "1099R", null, "Spouse", "S", true],
  [475, "1099R", "1", "Pension total dist - gross", "I", true],
  [476, "1099R", "2a", "Pension total dist - taxable", "I", true],
  [529, "1099R", "4", "Pension federal withholding", "E", true],
  [530, "1099R", "10", "Pension state withholding", "E", true],
  [531, "1099R", "13", "Pension local withholding", "E", true],
  [667, "1099R", "7a", "Pension Distrib code 7A", "S", true],
  [668, "1099R", "7b", "Pension Distrib code 7b", "S", true],
  [669, "1099R", "11", "Pension State ID", "S", true],
  [670, "1099R", "2b", "Pension Tax. not determined", "S", true],
  [671, "1099R", "2b", "Pension Total distribution", "S", true],
  [603, "1099R", null, "Pension Payer", "S", true],
  [477, "1099R", "1", "IRA total dist - gross", "I", true],
  [478, "1099R", "2a", "IRA total dist - taxable", "I", true],
  [532, "1099R", "4", "IRA federal withholding", "E", true],
  [533, "1099R", "10", "IRA state withholding", "E", true],
  [534, "1099R", "13", "IRA local withholding", "E", true],
  [655, "1099R", "7a", "IRA Distribution code 7A", "S", true],
  [656, "1099R", "7b", "IRA Distribution code 7b", "S", true],
  [664, "1099R", "11", "IRA State ID", "S", true],
  [665, "1099R", "2b", "IRA Taxable not determined", "S", true],
  [666, "1099R", "2b", "IRA Total distribution", "S", true],
  [604, "1099R", null, "IRA Payer", "S", true],
  [623, "1099R", "1", "SIMPLE total distrib-gross", "I", true],
  [624, "1099R", "2a", "SIMPLE total distrib-taxable", "I", true],
  [625, "1099R", "4", "SIMPLE federal withholding", "E", true],
  [626, "1099R", "10", "SIMPLE state withholding", "E", true],
  [627, "1099R", "13", "SIMPLE local withholding", "E", true],
  [628, "1099R", null, "SIMPLE Payer", "S", true],
  [381, "Form 2106", "4", "Education expense", "E", true],
  [382, "Form 2106", "1", "Automobile exp.", "E", true],
  [383, "Form 2106", "3", "Travel", "E", true],
  [384, "Form 2106", "2", "Local transportation", "E", true],
  [385, "Form 2106", "4", "Other bus. exp.", "E", true],
  [386, "Form 2106", "5", "Meal and entertain. exp", "E", true],
  [387, "Form 2106", "7,A", "Emp. expense reimb.", "I", true],
  [388, "Form 2106", "7,B", "Emp. meal exp reimb", "I", true],
  [389, "Form 2106", "4", "Job seeking exp", "E", true],
  [390, "Form 2106", "4", "Special clothing exp", "E", true],
  [391, "Form 2106", "4", "Emp home office exp", "E", true],
  [401, "Form 2441", "1", "Child care - day care", "E", false],
  [402, "Form 2441", "1", "Child care - household", "E", false],
  [526, "Form 3903", null, "Spouse", "S", true],
  [406, "Form 3903", "1", "Trans./store hshld goods", "E", true],
  [407, "Form 3903", "2", "Travel and lodging", "E", true],
  [504, "Form 4137", null, "Spouse", "S", true],
  [505, "Form 4137", "1", "Cash/charge tips received", "I", true],
  [413, "Form 4684", "2", "Basis of casualty prop", "E", true],
  [414, "Form 4684", "3", "Insurance/reimb", "I", true],
  [415, "Form 4684", "5", "FMV before casualty", "I", true],
  [416, "Form 4684", "6", "FMV after casualty", "I", true],
  [417, "Form 4684", "1", "Description of property", "S", true],
  [419, "Form 4797", "2", "LT dep. loss - business", "E", false],
  [420, "Form 4797", "2", "LT dep. gain - business", "I", false],
  [421, "Form 4797", "10", "ST dep. prop. - business", "B", false],
  [422, "Form 4797", "2", "LT dep. loss - res. rent.", "E", false],
  [423, "Form 4797", "2", "LT dep. gain - res. rent.", "I", false],
  [424, "Form 4797", "10", "ST dep. prop. - res. rent.", "B", false],
  [570, "Form 4835", null, "Spouse", "S", true],
  [571, "Form 4835", "1", "Sale of livestock/produce", "I", true],
  [572, "Form 4835", "2a", "Total co-op distributions", "I", true],
  [573, "Form 4835", "3a", "Agricultural program paymnts", "I", true],
  [574, "Form 4835", "4a", "CCC loans reported/election", "I", true],
  [575, "Form 4835", "4b", "CCC loans forfeited/repaid", "I", true],
  [576, "Form 4835", "5a", "Crop ins. proceeds rec'd", "I", true],
  [577, "Form 4835", "5d", "Crop ins. proceeds deferred", "I", true],
  [578, "Form 4835", "6", "Other income", "I", true],
  [579, "Form 4835", "8", "Car and truck expenses", "E", true],
  [580, "Form 4835", "9", "Chemicals", "E", true],
  [581, "Form 4835", "10", "Conservation expenses", "E", true],
  [582, "Form 4835", "11", "Custom hire (machine work)", "E", true],
  [583, "Form 4835", "13", "Employee benefit programs", "E", true],
  [584, "Form 4835", "14", "Feed purchased", "E", true],
  [585, "Form 4835", "15", "Fertilizers and lime", "E", true],
  [586, "Form 4835", "16", "Freight and trucking", "E", true],
  [587, "Form 4835", "17", "Gasoline, fuel, and oil", "E", true],
  [588, "Form 4835", "18", "Insurance(other than health)", "E", true],
  [589, "Form 4835", "19a", "Interest expense, mortgage", "E", true],
  [590, "Form 4835", "19b", "Interest expense, other", "E", true],
  [591, "Form 4835", "20", "Labor hired", "E", true],
  [592, "Form 4835", "21", "Pension/profit-sharing plans", "E", true],
  [593, "Form 4835", "22a", "Rent/lease vehicles, equip.", "E", true],
  [594, "Form 4835", "22b", "Rent/lease land, animals", "E", true],
  [595, "Form 4835", "23", "Repairs and maintenance", "E", true],
  [596, "Form 4835", "24", "Seeds and plants purchased", "E", true],
  [597, "Form 4835", "25", "Storage and warehousing", "E", true],
  [598, "Form 4835", "26", "Supplies purchased", "E", true],
  [599, "Form 4835", "27", "Taxes", "E", true],
  [600, "Form 4835", "28", "Utilities", "E", true],
  [601, "Form 4835", "29", "Vet, breeding, medicine", "E", true],
  [602, "Form 4835", "30", "Other expenses", "E", true],
  [426, "Form 4952", "1", "Investment interest expense", "E", false],
  [428, "Form 6252", "5", "Selling price", "I", true],
  [429, "Form 6252", "6", "Debt assumed by buyer", "I", true],
  [430, "Form 6252", "8", "Basis of property sold", "E", true],
  [431, "Form 6252", "9", "Depreciation allowed", "I", true],
  [432, "Form 6252", "11", "Expenses of sale", "E", true],
  [433, "Form 6252", "19", "Gross profit percentage", "I", true],
  [434, "Form 6252", "21", "Payments recd this year", "I", true],
  [435, "Form 6252", "23", "Payments recd prior years", "I", true],
  [436, "Form 6252", "1", "Description of property", "S", true],
  [515, "Form 8606", null, "Spouse", "S", true],
  [438, "Form 8606", "6", "IRAs value at end of year", "E", true],
  [439, "Form 8606", "1", "IRA contribs-nondeductible", "E", true],
  [440, "Form 8606", "2", "IRA basis at beg of year", "E", true],
  [442, "Form 8815", "2", "Qual. higher ed. expenses", "E", false],
  [443, "Form 8815", "3", "Nontaxable ed. benefits", "I", false],
  [444, "Form 8815", "5", "EE US svgs bonds proceeds", "I", false],
  [445, "Form 8815", "6", "Post-89 EE bond face value", "I", false],
  [537, "Form 8829", "10b", "Deductible mortgage interest", "E", true],
  [538, "Form 8829", "11b", "Real estate taxes", "E", true],
  [539, "Form 8829", "17b", "Insurance", "E", true],
  [540, "Form 8829", "18b", "Repairs and maintenance", "E", true],
  [541, "Form 8829", "19b", "Utilities", "E", true],
  [542, "Form 8829", "20b", "Other expenses", "E", true],
  [618, "Form 8839", "5", "Adoption fees", "E", false],
  [619, "Form 8839", "5", "Court costs", "E", false],
  [620, "Form 8839", "5", "Attorney fees", "E", false],
  [621, "Form 8839", "5", "Traveling expenses", "E", false],
  [622, "Form 8839", "5", "Other expenses", "E", false],
  [637, "Form 8863", "1c", "Hope cr. qual. expenses", "E", false],
  [638, "Form 8863", "4c", "Lifetime cr. qual. expenses", "E", false],
  [393, "Home Sale Worksheets", "1", "Selling price of old home", "I", true],
  [394, "Home Sale Worksheets", "2", "Expense of sale", "E", true],
  [395, "Home Sale Worksheets", "4", "Basis of home sold", "E", true],
  [398, "Home Sale Worksheets", null, "Date old home sold", "S", true],
  [548, "W-2G", null, "Spouse", "S", true],
  [549, "W-2G", "1", "Gross winnings", "I", true],
  [550, "W-2G", "2", "Federal tax withheld", "E", true],
  [551, "W-2G", "14", "State tax withheld", "E", true],
  [552, "W-2G", null, "Payer", "S", true],
  [468, "W-2P", null, "Spouse", "I", true],
  [469, "W-2P", "9", "Pensions and annuities-gross", "I", true],
  [470, "W-2P", "10", "Pensions and annuities-txble", "I", true],
  [471, "W-2P", "9", "IRA distributions - gross", "I", true],
  [472, "W-2P", "10", "IRA distributions - taxable", "I", true],
  [354, "Schedule F", "33", "Breeding fees", "E", true],
  [340, "Schedule E", "17", "Wages paid", "E", true],
  [295, "Schedule C", "37", "Cost of goods sold", "E", true],
  [322, "Schedule D", "1d", "ST gain/loss - other", "I", true],
  [324, "Schedule D", "9d", "LT gain/loss - other", "I", true],
  [404, "Form 3903", "6", "Meals during moving", "E", true],
  [405, "Form 3903", "11", "Meals househunting & temp", "E", true],
  [408, "Form 3903", "9", "Pre-moving expense", "E", true],
  [409, "Form 3903", "10", "Temp. living exp.", "E", true],
  [410, "Form 3903", "14", "Moving sale cost", "E", true],
  [411, "Form 3903", "15", "Moving purch. cost", "E", true],
  [459, "W-2", null, "Spouse", "S", true],
  [566, "Schedule H", null, "Spouse", "S", false],
  [482, "Form 1040", "23", "IRA contrib,non-work spouse", "E", false],
  [525, "Home Sale Worksheets", null, "Spouse", "S", true],
  [396, "Home Sale Worksheets", "8", "Fixing-up expenses", "E", true],
  [397, "Home Sale Worksheets", "11b", "Cost of new home", "I", true],
  [399, "Home Sale Worksheets", "11a", "Date moved into new home", "S", true],
];

const CA_FORMS: readonly FormRow[] = [
  [701, "T1 General"],
  [735, "T1 General"],
  [751, "T1 General"],
  [761, "T1 General"],
  [780, "T1 General"],
];

const CA_LINES: readonly LineRow[] = [
  [702, "T1 General", "10100", "Employment income", "I", false],
  [703, "T1 General", "10200", "Commissions", "I", false],
  [704, "T1 General", "10400", "Other employment income", "I", false],
  [705, "T1 General", "11300", "Old Age Security pension", "I", false],
  [706, "T1 General", "11400", "Can./Que. Pens. Plan ben.", "I", false],
  [707, "T1 General", "15200", "Disability benefits incl.", "I", false],
  [708, "T1 General", "11500", "Other pensions or superan.", "I", false],
  [709, "T1 General", "11900", "Unemployment Insur. ben.", "I", false],
  [710, "T1 General", "12000", "Tax. div. from Can. corp.", "I", false],
  [711, "T1 General", "12100", "Interest and other inv. inc.", "I", false],
  [712, "T1 General", "12200", "Net partnership income", "I", false],
  [713, "T1 General", "16000", "Rental income Gross", "I", false],
  [714, "T1 General", "12600", "Rental income Net", "I", false],
  [715, "T1 General", "12700", "Taxable capital gains", "I", false],
  [716, "T1 General", "12800", "Alimony or maint. allow.", "I", false],
  [717, "T1 General", "12900", "RRSP income", "I", false],
  [718, "T1 General", "13000", "Other income", "I", false],
  [719, "T1 General", "16200", "Business income Gross", "I", false],
  [720, "T1 General", "13500", "Business income Net", "I", false],
  [721, "T1 General", "16400", "Professional income Gross", "I", false],
  [722, "T1 General", "13700", "Professional income Net", "I", false],
  [723, "T1 General", "16600", "Commission income Gross", "I", false],
  [724, "T1 General", "13900", "Commission income Net", "I", false],
  [725, "T1 General", "16800", "Farming income Gross", "I", false],
  [726, "T1 General", "14100", "Farming income Net", "I", false],
  [727, "T1 General", "17000", "Fishing income Gross", "I", false],
  [728, "T1 General", "14300", "Fishing income Net", "I", false],
  [729, "T1 General", "14400", "Workers' Comp. payments", "I", false],
  [733, "T1 General", "14500", "Social assist. payments", "I", false],
  [734, "T1 General", "14600", "Net federal supplements", "I", false],
  [736, "T1 General", "20600", "Pension adjustment amt.", "I", false],
  [737, "T1 General", "20700", "Reg. pension plan contr.", "I", false],
  [738, "T1 General", "20800", "RRSP contributions", "I", false],
  [739, "T1 General", "21200", "Annual union, prof. dues", "I", false],
  [740, "T1 General", "21400", "Child care expenses", "I", false],
  [741, "T1 General", "21500", "Attendant care expenses", "I", false],
  [742, "T1 General", "22800", "Business inv. loss Gross", "I", false],
  [743, "T1 General", "21700", "Bus. inv. loss Allow ded.", "I", false],
  [744, "T1 General", "21900", "Moving expenses", "I", false],
  [745, "T1 General", "22000", "Alimony or maint. paid", "I", false],
  [746, "T1 General", "22100", "Carrying charg./int. exp.", "I", false],
  [747, "T1 General", "22400", "Explor. and develop. exp.", "I", false],
  [748, "T1 General", "22900", "Other employment exp.", "I", false],
  [749, "T1 General", "23200", "Other deductions", "I", false],
  [750, "T1 General", "23500", "Social ben. repayment", "I", false],
  [752, "T1 General", "24800", "Emp. home relo. loan ded.", "I", false],
  [753, "T1 General", "24900", "Stock opt. and shares ded.", "I", false],
  [754, "T1 General", "25000", "Oth. payment deductions", "I", false],
  [755, "T1 General", "25100", "Ltd. part. loss. oth. yrs.", "I", false],
  [756, "T1 General", "25200", "Non-cap. loss. oth. years", "I", false],
  [757, "T1 General", "25300", "Net cap. loss. oth. years", "I", false],
  [758, "T1 General", "25400", "Capital gains deductions", "I", false],
  [759, "T1 General", "25500", "Northern res. deductions", "I", false],
  [760, "T1 General", "25600", "Additional deductions", "I", false],
  [762, "T1 General", "30000", "Basic personal amount", "I", false],
  [763, "T1 General", "30100", "Age amount", "I", false],
  [764, "T1 General", "30300", "Spousal amount", "I", false],
  [765, "T1 General", "30500", "Equivalent-to-spouse amt.", "I", false],
  [766, "T1 General", "30600", "Amounts for infirm depend.", "I", false],
  [767, "T1 General", "30800", "Pension contrib. from emp.", "I", false],
  [768, "T1 General", "31000", "Pens. cont. from self-emp.", "I", false],
  [769, "T1 General", "31200", "Unempl. Insurance prem.", "I", false],
  [770, "T1 General", "31400", "Pension income amount", "I", false],
  [771, "T1 General", "31600", "Disability amount", "I", false],
  [772, "T1 General", "31800", "Disability amt. transfer.", "I", false],
  [795, "T1 General", "31900", "Interest on student loan", "I", false],
  [773, "T1 General", "32000", "Tuition fees", "I", false],
  [774, "T1 General", "32200", "Education amount", "I", false],
  [775, "T1 General", "32400", "Tuit./edu. tran. from child.", "I", false],
  [776, "T1 General", "32600", "Amt. transf. from spouse", "I", false],
  [777, "T1 General", "33000", "Medical expenses", "I", false],
  [778, "T1 General", "34900", "Donations and gifts", "I", false],
  [781, "T1 General", "40900", "Total fed. pol. contrib.", "I", false],
  [782, "T1 General", "41000", "Fed. pol. contr. tax cred.", "I", false],
  [783, "T1 General", "41200", "Investment tax credit", "I", false],
  [784, "T1 General", "41300", "Labour spon. fnds. tax crd.", "I", false],
  [785, "T1 General", "44800", "Can. Pens. Plan overpay.", "I", false],
  [786, "T1 General", "45000", "Unemploym. Ins. overpay.", "I", false],
  [787, "T1 General", "45400", "Refund of inv. tax credit", "I", false],
  [788, "T1 General", "45600", "Part XII.2 trust tax cred.", "I", false],
  [789, "T1 General", "45700", "Emp. and part. GST rebate", "I", false],
  [790, "T1 General", "47600", "Tax paid by instalments", "I", false],
  [791, "T1 General", "47800", "Forward avg. tax credit", "I", false],
  [792, "T1 General", "47900", "Provincial Tax credits", "I", false],
];

export interface MoneyTaxForm {
  /** The refnum of the form's first header row. */
  readonly refnum: number;
  readonly edition: MoneyTaxEdition;
  readonly name: string;
  /** `tax_forms.jurisdiction`. */
  readonly jurisdiction: MoneyTaxEdition;
  /** `TXF:<refnum>` for US, `MNY:<refnum>` for Canada. */
  readonly externalRef: string;
}

export interface MoneyTaxLine {
  readonly refnum: number;
  readonly edition: MoneyTaxEdition;
  readonly formName: string;
  /** Null for a detail row with no line of its own (a payer's name). */
  readonly lineNumber: string | null;
  /** Money's line text; see PROVENANCE PENDING above. */
  readonly name: string;
  readonly sign: MoneyTaxSign;
  /** The `Cpy` column: the form can be filed more than once (one W-2 per employer). */
  readonly allowsCopies: boolean;
  /** `TXF:<refnum>` for US, `MNY:<refnum>` for Canada. */
  readonly externalRef: string;
}

/** One or more editions' lines and forms, looked up by refnum. */
export interface MoneyTaxCatalogue {
  readonly editions: readonly MoneyTaxEdition[];
  line(refnum: number): MoneyTaxLine | undefined;
  /** A form header's refnum, which a file can name instead of a line. */
  formByRefnum(refnum: number): MoneyTaxForm | undefined;
  formNamed(name: string): MoneyTaxForm | undefined;
}

const REF_PREFIX: Readonly<Record<MoneyTaxEdition, string>> = {
  US: "TXF",
  CA: "MNY",
};

interface EditionTables {
  readonly lines: ReadonlyMap<number, MoneyTaxLine>;
  readonly formsByRefnum: ReadonlyMap<number, MoneyTaxForm>;
  readonly formsByName: ReadonlyMap<string, MoneyTaxForm>;
}

function buildEdition(
  edition: MoneyTaxEdition,
  formRows: readonly FormRow[],
  lineRows: readonly LineRow[],
): EditionTables {
  const prefix = REF_PREFIX[edition];
  const formsByName = new Map<string, MoneyTaxForm>();
  const formsByRefnum = new Map<number, MoneyTaxForm>();
  for (const [refnum, name] of formRows) {
    const form = formsByName.get(name) ?? {
      refnum,
      edition,
      name,
      jurisdiction: edition,
      externalRef: `${prefix}:${refnum}`,
    };
    formsByName.set(name, form);
    if (!formsByRefnum.has(refnum)) {
      formsByRefnum.set(refnum, form);
    }
  }
  const lines = new Map<number, MoneyTaxLine>(
    lineRows.map(([refnum, formName, lineNumber, name, sign, allowsCopies]) => [
      refnum,
      {
        refnum,
        edition,
        formName,
        lineNumber,
        name,
        sign,
        allowsCopies,
        externalRef: `${prefix}:${refnum}`,
      },
    ]),
  );
  return { lines, formsByRefnum, formsByName };
}

const EDITIONS: Readonly<Record<MoneyTaxEdition, EditionTables>> = {
  US: buildEdition("US", US_FORMS, US_LINES),
  CA: buildEdition("CA", CA_FORMS, CA_LINES),
};

/**
 * `DHD.lcid` -> the editions whose refnums the file uses (section 10.3). Money
 * Plus en-CA ships both tables, and a Canadian file uses both (Ken's has W-2
 * lines beside T1 ones).
 */
const EDITIONS_BY_LCID: ReadonlyMap<number, readonly MoneyTaxEdition[]> =
  new Map([
    [1033, ["US"]],
    [4105, ["US", "CA"]],
  ]);

/** Every line of one edition, in table order. For tests and the inspect harness. */
export function moneyTaxLines(edition: MoneyTaxEdition): MoneyTaxLine[] {
  return [...EDITIONS[edition].lines.values()];
}

/** Every form of one edition, in table order. */
export function moneyTaxForms(edition: MoneyTaxEdition): MoneyTaxForm[] {
  return [...EDITIONS[edition].formsByName.values()];
}

/**
 * The catalogue for a file's locale, or null when Money's tables for that
 * edition are unknown: the import then creates neutral lines (section 10.4).
 * The editions' refnum ranges do not overlap, so a combined catalogue answers
 * each refnum from whichever edition has it.
 */
export function moneyTaxCatalogueFor(
  lcid: number | null,
): MoneyTaxCatalogue | null {
  const editions = lcid === null ? undefined : EDITIONS_BY_LCID.get(lcid);
  if (!editions) {
    return null;
  }
  const tables = editions.map((edition) => EDITIONS[edition]);
  const first = <T>(
    pick: (table: EditionTables) => T | undefined,
  ): T | undefined => {
    for (const table of tables) {
      const found = pick(table);
      if (found !== undefined) {
        return found;
      }
    }
    return undefined;
  };
  return {
    editions,
    line: (refnum) => first((table) => table.lines.get(refnum)),
    formByRefnum: (refnum) => first((table) => table.formsByRefnum.get(refnum)),
    formNamed: (name) => first((table) => table.formsByName.get(name)),
  };
}

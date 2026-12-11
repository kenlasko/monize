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
 * Provenance. The refnum, form, line number, sign and copies columns were
 * measured once from the Money Plus install's `WebCache/tax.tbl` (US, TXF
 * refnums 256-685) and `WebCache/taxCDN.tbl` (Canada, refnums 701-795); they
 * are facts other code and tests rely on, so do not edit them by hand. The
 * `name` column is not Money's text: each name was written for Monize from the
 * public form line it denotes (IRS forms and schedules for the US, the CRA's
 * T1 return for Canada), so it may differ from Money's caption and from the
 * line's wording in a later tax year. Where a form's own caption is already a
 * plain phrase ("Advertising", "Taxable capital gains") the name is that
 * caption. Source rows are `L RNum "Name" Cpy Srt Sgn Frm Line`:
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
 * The Canadian names follow the CRA's current wording for each line's meaning
 * ("Employment insurance benefits" for 1998's unemployment insurance line).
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
 * section has only one header of its own (W-2P). Both line tables keep one row
 * per line (`prettier-ignore`), so a refnum greps to its whole row.
 */
// prettier-ignore
const US_LINES: readonly LineRow[] = [
  [460, "W-2", "1", "Wages, tips and other compensation", "I", true],
  [461, "W-2", "2", "Federal income tax withheld", "E", true],
  [462, "W-2", "4", "Social Security tax withheld", "E", true],
  [463, "W-2", "19", "Local income tax withheld", "E", true],
  [480, "W-2", "6", "Medicare tax withheld", "E", true],
  [464, "W-2", "17", "State income tax withheld", "E", true],
  [465, "W-2", "10", "Dependent care benefits", "I", true],
  [267, "W-2", "12", "Excludable moving expense reimbursements", "I", true],
  [466, "W-2", "c", "Employer name and address", "S", true],
  [506, "W-2 (Spouse)", "1", "Wages, tips and other compensation, spouse", "I", true],
  [507, "W-2 (Spouse)", "2", "Federal income tax withheld, spouse", "E", true],
  [508, "W-2 (Spouse)", "4", "Social Security tax withheld, spouse", "E", true],
  [509, "W-2 (Spouse)", "19", "Local income tax withheld, spouse", "E", true],
  [510, "W-2 (Spouse)", "6", "Medicare tax withheld, spouse", "E", true],
  [511, "W-2 (Spouse)", "17", "State income tax withheld, spouse", "E", true],
  [512, "W-2 (Spouse)", "10", "Dependent care benefits, spouse", "I", true],
  [546, "W-2 (Spouse)", "12", "Excludable moving expense reimbursements, spouse", "I", true],
  [513, "W-2 (Spouse)", "c", "Employer name and address, spouse", "S", true],
  [257, "Form 1040", "21", "Other income", "I", false],
  [258, "Form 1040", "7", "Sick pay and disability pay", "I", false],
  [259, "Form 1040", "21", "Prize and award income", "I", false],
  [261, "Form 1040", "11", "Alimony and separate maintenance received", "I", false],
  [262, "Form 1040", "24", "IRA deduction", "E", false],
  [481, "Form 1040", "24", "IRA deduction, spouse", "E", false],
  [607, "Form 1040", "33", "Medical savings account deduction", "E", false],
  [608, "Form 1040", "33", "Medical savings account deduction, spouse", "E", false],
  [609, "Form 1040", "30", "SIMPLE plan deduction", "E", false],
  [610, "Form 1040", "30", "SIMPLE plan deduction, spouse", "E", false],
  [263, "Form 1040", "30", "Keogh plan deduction", "E", false],
  [516, "Form 1040", "30", "Keogh plan deduction, spouse", "E", false],
  [517, "Form 1040", "30", "SEP plan deduction", "E", false],
  [518, "Form 1040", "30", "SEP plan deduction, spouse", "E", false],
  [264, "Form 1040", "32a", "Alimony and separate maintenance paid", "E", false],
  [265, "Form 1040", "31", "Penalty on early withdrawal of savings", "E", false],
  [266, "Form 1040", "20a", "Social Security benefits", "I", false],
  [611, "Form 1040", "61", "Federal income tax withheld from Social Security benefits", "E", false],
  [483, "Form 1040", "20a", "Social Security benefits, spouse", "I", false],
  [612, "Form 1040", "61", "Federal income tax withheld from Social Security benefits, spouse", "E", false],
  [519, "Form 1040", "20a", "Railroad retirement benefits", "I", false],
  [613, "Form 1040", "61", "Federal income tax withheld from railroad retirement benefits", "E", false],
  [520, "Form 1040", "20a", "Railroad retirement benefits, spouse", "I", false],
  [614, "Form 1040", "61", "Federal income tax withheld from railroad retirement benefits, spouse", "E", false],
  [268, "Form 1040", "62", "Federal estimated tax payments", "E", false],
  [521, "Form 1040", "62", "Federal estimated tax payments, by quarter", "E", false],
  [269, "Form 1040", "7", "Fringe benefits reported as wages", "I", false],
  [636, "Form 1040", "25", "Student loan interest deduction", "E", false],
  [680, "Form 1040", "23", "Educator expenses", "E", false],
  [681, "Form 1040", "23", "Educator expenses, spouse", "E", false],
  [271, "Schedule A", "20", "Job-related and investment subscriptions", "E", false],
  [272, "Schedule A", "27", "Gambling losses, up to gambling winnings", "E", false],
  [273, "Schedule A", "1", "Prescription medicines and drugs", "E", false],
  [274, "Schedule A", "1", "Medical travel and lodging", "E", false],
  [484, "Schedule A", "1", "Medical and dental expenses", "E", false],
  [275, "Schedule A", "5", "State income taxes", "E", false],
  [544, "Schedule A", "5", "Local income taxes", "E", false],
  [522, "Schedule A", "5", "State estimated tax payments, by quarter", "E", false],
  [276, "Schedule A", "6", "Real estate taxes", "E", false],
  [535, "Schedule A", "7", "Personal property taxes", "E", false],
  [277, "Schedule A", "8", "Other deductible taxes", "E", false],
  [280, "Schedule A", "15", "Gifts to charity by cash or check", "E", false],
  [485, "Schedule A", "16", "Gifts to charity other than by cash or check", "E", false],
  [281, "Schedule A", "21", "Tax preparation fees", "E", false],
  [282, "Schedule A", "22", "Investment advisory and management fees", "E", false],
  [283, "Schedule A", "10", "Home mortgage interest and points reported on Form 1098", "E", false],
  [545, "Schedule A", "11", "Home mortgage interest not reported on Form 1098", "E", false],
  [284, "Schedule A", "12", "Points not reported on Form 1098", "E", false],
  [486, "Schedule A", "22", "Other miscellaneous deductions subject to the 2% limit", "E", false],
  [523, "Schedule A", "27", "Other miscellaneous deductions not subject to the 2% limit", "E", false],
  [286, "Schedule B", "9a", "Ordinary dividends", "I", true],
  [683, "Schedule B", "9b", "Qualified dividends", "I", true],
  [487, "Schedule B", "8b", "Nontaxable dividends", "I", true],
  [488, "Schedule B", "13", "Capital gain distributions", "I", true],
  [684, "Schedule B", "13", "Capital gain distributions after May 5, 2003", "I", true],
  [615, "Schedule B", "61", "Federal income tax withheld from dividends", "E", true],
  [287, "Schedule B", "1", "Taxable interest", "I", true],
  [288, "Schedule B", "1", "Interest on US government obligations", "I", true],
  [289, "Schedule B", "1", "Interest on state and municipal bonds", "I", true],
  [290, "Schedule B", "1", "Tax-exempt private activity bond interest", "I", true],
  [489, "Schedule B", "1", "Nontaxable interest", "I", true],
  [490, "Schedule B", "1", "Interest taxable federally but not by the state", "I", true],
  [491, "Schedule B", "1", "Interest taxable by the state but not federally", "I", true],
  [492, "Schedule B", "1", "Original issue discount interest", "I", true],
  [616, "Schedule B", "61", "Federal income tax withheld from interest", "E", true],
  [524, "Schedule B", "1", "Interest on a seller-financed mortgage", "I", true],
  [292, "Schedule C", null, "Spouse's copy", "S", true],
  [293, "Schedule C", "1", "Gross receipts or sales", "I", true],
  [294, "Schedule C", "24b", "Deductible meals and entertainment", "E", true],
  [493, "Schedule C", "36", "Purchases for cost of goods sold", "E", true],
  [494, "Schedule C", "37", "Cost of labor for cost of goods sold", "E", true],
  [495, "Schedule C", "38", "Materials and supplies for cost of goods sold", "E", true],
  [496, "Schedule C", "39", "Other costs for cost of goods sold", "E", true],
  [296, "Schedule C", "2", "Returns and allowances", "E", true],
  [297, "Schedule C", "26", "Wages paid to employees", "E", true],
  [298, "Schedule C", "17", "Legal and professional services", "E", true],
  [299, "Schedule C", "20a", "Rent or lease of vehicles, machinery and equipment", "E", true],
  [300, "Schedule C", "20b", "Rent or lease of other business property", "E", true],
  [301, "Schedule C", "22", "Supplies not included in cost of goods sold", "E", true],
  [302, "Schedule C", "27", "Other business expenses", "E", true],
  [303, "Schedule C", "6", "Other business income, including fuel tax credits", "I", true],
  [304, "Schedule C", "8", "Advertising", "E", true],
  [305, "Schedule C", "27", "Bad debts from sales or services", "E", true],
  [306, "Schedule C", "9", "Car and truck expenses", "E", true],
  [307, "Schedule C", "10", "Commissions and fees", "E", true],
  [685, "Schedule C", "11", "Contract labor", "E", true],
  [308, "Schedule C", "14", "Employee benefit programs", "E", true],
  [309, "Schedule C", "12", "Depletion", "E", true],
  [310, "Schedule C", "15", "Insurance other than health", "E", true],
  [311, "Schedule C", "16a", "Mortgage interest paid to banks and others", "E", true],
  [312, "Schedule C", "16b", "Other business interest", "E", true],
  [313, "Schedule C", "18", "Office expense", "E", true],
  [314, "Schedule C", "19", "Pension and profit-sharing plans", "E", true],
  [315, "Schedule C", "21", "Repairs and maintenance", "E", true],
  [316, "Schedule C", "23", "Taxes and licenses", "E", true],
  [317, "Schedule C", "24a", "Business travel", "E", true],
  [318, "Schedule C", "25", "Business utilities", "E", true],
  [319, "Schedule C", "A", "Principal business or profession", "S", true],
  [498, "Schedule C-EZ", null, "Spouse's copy", "S", true],
  [499, "Schedule C-EZ", "1", "Gross receipts", "I", true],
  [500, "Schedule C-EZ", "2", "Total business expenses", "E", true],
  [501, "Schedule C-EZ", "A", "Principal business or profession", "S", true],
  [321, "Schedule D", "1", "Short-term gain or loss on securities", "I", true],
  [323, "Schedule D", "8", "Long-term gain or loss on securities", "I", true],
  [673, "Schedule D", null, "Gain or loss on securities, term not yet known", "I", true],
  [682, "Schedule D", null, "Wash sale on securities", "I", true],
  [644, "Schedule D", "20", "Gain taxed at the 28% rate", "I", true],
  [645, "Schedule D", "19", "Unrecaptured section 1250 gain", "I", true],
  [646, "Schedule D", "20", "Section 1202 qualified small business stock gain", "I", true],
  [677, "Schedule D", "35", "Qualified five-year gain", "I", true],
  [326, "Schedule E", "3", "Rents received", "I", true],
  [327, "Schedule E", "4", "Royalties received", "I", true],
  [328, "Schedule E", "5", "Advertising", "E", true],
  [329, "Schedule E", "6", "Auto and travel", "E", true],
  [330, "Schedule E", "7", "Cleaning and maintenance", "E", true],
  [331, "Schedule E", "8", "Commissions", "E", true],
  [332, "Schedule E", "9", "Insurance", "E", true],
  [333, "Schedule E", "10", "Legal and other professional fees", "E", true],
  [502, "Schedule E", "11", "Management fees", "E", true],
  [334, "Schedule E", "12", "Mortgage interest paid to banks and others", "E", true],
  [335, "Schedule E", "13", "Other interest", "E", true],
  [336, "Schedule E", "14", "Repairs", "E", true],
  [337, "Schedule E", "15", "Supplies", "E", true],
  [338, "Schedule E", "16", "Taxes", "E", true],
  [339, "Schedule E", "17", "Utilities", "E", true],
  [341, "Schedule E", "18", "Other rental expenses", "E", true],
  [342, "Schedule E", "1", "Kind and location of rental property", "S", true],
  [514, "Schedule F", null, "Spouse's copy", "S", true],
  [543, "Schedule F", "12", "Car and truck expenses", "E", true],
  [344, "Schedule F", "24", "Labor hired", "E", true],
  [345, "Schedule F", "27", "Repairs and maintenance", "E", true],
  [346, "Schedule F", "23a", "Mortgage interest paid to banks and others", "E", true],
  [347, "Schedule F", "23b", "Other interest", "E", true],
  [348, "Schedule F", "26b", "Rent or lease of land and animals", "E", true],
  [349, "Schedule F", "26a", "Rent or lease of vehicles, machinery and equipment", "E", true],
  [350, "Schedule F", "18", "Feed", "E", true],
  [351, "Schedule F", "28", "Seeds and plants", "E", true],
  [352, "Schedule F", "19", "Fertilizers and lime", "E", true],
  [353, "Schedule F", "30", "Supplies", "E", true],
  [355, "Schedule F", "33", "Veterinary, breeding and medicine", "E", true],
  [356, "Schedule F", "21", "Gasoline, fuel and oil", "E", true],
  [357, "Schedule F", "29", "Storage and warehousing", "E", true],
  [358, "Schedule F", "31", "Taxes", "E", true],
  [359, "Schedule F", "22", "Insurance other than health", "E", true],
  [360, "Schedule F", "32", "Utilities", "E", true],
  [361, "Schedule F", "20", "Freight and trucking", "E", true],
  [362, "Schedule F", "14", "Conservation expenses", "E", true],
  [363, "Schedule F", "25", "Pension and profit-sharing plans", "E", true],
  [364, "Schedule F", "17", "Employee benefit programs", "E", true],
  [365, "Schedule F", "34", "Other expenses", "E", true],
  [366, "Schedule F", "13", "Chemicals", "E", true],
  [367, "Schedule F", "15", "Custom hire paid (machine work)", "E", true],
  [368, "Schedule F", "4", "Sales of livestock, produce and grains you raised", "I", true],
  [369, "Schedule F", "1", "Sales of livestock and other items bought for resale", "I", true],
  [370, "Schedule F", "9", "Custom hire income (machine work)", "I", true],
  [371, "Schedule F", "5a", "Cooperative distributions", "I", true],
  [372, "Schedule F", "6a", "Agricultural program payments", "I", true],
  [373, "Schedule F", "7a", "Commodity Credit Corporation loans reported under election", "I", true],
  [374, "Schedule F", "7b", "Commodity Credit Corporation loans forfeited", "I", true],
  [375, "Schedule F", "8a", "Crop insurance proceeds received", "I", true],
  [376, "Schedule F", "8d", "Crop insurance proceeds deferred to the following year", "I", true],
  [377, "Schedule F", "10", "Other income", "I", true],
  [378, "Schedule F", "2", "Cost of livestock and other items bought for resale", "E", true],
  [379, "Schedule F", "A", "Principal crop or activity", "S", true],
  [567, "Schedule H", "1", "Cash wages paid to household employees", "E", true],
  [568, "Schedule H", "5", "Federal income tax withheld from household employees", "E", true],
  [447, "Schedule K-1 Worksheet", null, "Spouse's copy", "S", true],
  [448, "Schedule K-1 Worksheet", "1", "Ordinary business income or loss", "B", true],
  [449, "Schedule K-1 Worksheet", "2", "Net rental real estate income or loss", "B", true],
  [450, "Schedule K-1 Worksheet", "3", "Other net rental income or loss", "B", true],
  [451, "Schedule K-1 Worksheet", "4a", "Portfolio interest income", "I", true],
  [452, "Schedule K-1 Worksheet", "4b", "Portfolio dividends", "I", true],
  [527, "Schedule K-1 Worksheet", "4c", "Portfolio royalties", "I", true],
  [453, "Schedule K-1 Worksheet", "4d", "Net short-term capital gain or loss", "B", true],
  [454, "Schedule K-1 Worksheet", "4e1", "Net long-term capital gain or loss", "B", true],
  [674, "Schedule K-1 Worksheet", "4e2", "28% rate gain or loss", "B", true],
  [675, "Schedule K-1 Worksheet", "4e3", "Qualified five-year gain", "B", true],
  [455, "Schedule K-1 Worksheet", "5", "Guaranteed payments to partner", "I", true],
  [456, "Schedule K-1 Worksheet", "6", "Net section 1231 gain or loss", "B", true],
  [676, "Schedule K-1 Worksheet", "7", "Other income or loss", "B", true],
  [528, "Schedule K-1 Worksheet", "19", "Tax-exempt interest income", "I", true],
  [679, "Schedule K-1 Worksheet", "17g", "Total foreign taxes paid or accrued", "E", true],
  [457, "Schedule K-1 Worksheet", "A", "Partnership or S corporation name", "S", true],
  [647, "1099 DIV", "3", "Nondividend distributions", "I", true],
  [648, "1099 DIV", "5", "Investment expenses on dividends", "E", true],
  [649, "1099 DIV", "6", "Foreign tax paid on dividends", "E", true],
  [650, "1099 DIV", "7", "Foreign country or US possession, dividends", "S", true],
  [651, "1099 DIV", "8", "Cash liquidation distributions", "I", true],
  [652, "1099 DIV", "9", "Noncash liquidation distributions", "I", true],
  [641, "1099 INT", "6", "Foreign tax paid on interest", "E", true],
  [642, "1099 INT", "7", "Foreign country or US possession, interest", "S", true],
  [653, "1099 INT", "5", "Investment expenses on interest", "E", true],
  [635, "1099-G", null, "Spouse's copy", "S", true],
  [479, "1099-G", "1", "Unemployment compensation", "I", true],
  [605, "1099-G", "1a", "Unemployment compensation repaid", "E", true],
  [260, "1099-G", "2", "State or local income tax refunds", "I", true],
  [606, "1099-G", "4", "Federal income tax withheld from unemployment compensation", "E", true],
  [554, "1099-MISC", null, "Spouse's copy", "S", true],
  [555, "1099-MISC", "1", "Rents", "I", true],
  [556, "1099-MISC", "2", "Royalties", "I", true],
  [557, "1099-MISC", "3", "Other income", "I", true],
  [558, "1099-MISC", "4", "Federal income tax withheld", "E", true],
  [559, "1099-MISC", "5", "Fishing boat proceeds", "I", true],
  [560, "1099-MISC", "6", "Medical and health care payments", "I", true],
  [561, "1099-MISC", "7", "Nonemployee compensation", "I", true],
  [562, "1099-MISC", "10", "Crop insurance proceeds", "I", true],
  [563, "1099-MISC", "16", "State income tax withheld", "E", true],
  [564, "1099-MISC", null, "Payer's name", "S", true],
  [654, "1099-MISC", "17", "Payer's state identification number", "S", true],
  [630, "1099-MSA", null, "Spouse's copy", "S", true],
  [631, "1099-MSA", "1", "Gross distribution from a medical savings account", "I", true],
  [632, "1099-MSA", "2", "Earnings on excess contributions", "I", true],
  [633, "1099-MSA", null, "Payer's name", "S", true],
  [658, "1099 OID", "2", "Other periodic interest", "I", true],
  [659, "1099 OID", "3", "Early withdrawal penalty", "E", true],
  [660, "1099 OID", "4", "Federal income tax withheld", "E", true],
  [661, "1099 OID", "5", "Description of the obligation", "S", true],
  [662, "1099 OID", "6", "Original issue discount on US Treasury obligations", "I", true],
  [663, "1099 OID", "7", "Investment expenses on original issue discount", "E", true],
  [672, "1099 Q", "1", "Gross distribution from a qualified tuition program", "I", true],
  [474, "1099R", null, "Spouse's copy", "S", true],
  [475, "1099R", "1", "Pension distributions, gross", "I", true],
  [476, "1099R", "2a", "Pension distributions, taxable", "I", true],
  [529, "1099R", "4", "Pension distributions, federal income tax withheld", "E", true],
  [530, "1099R", "10", "Pension distributions, state income tax withheld", "E", true],
  [531, "1099R", "13", "Pension distributions, local income tax withheld", "E", true],
  [667, "1099R", "7a", "Pension distribution code, box 7a", "S", true],
  [668, "1099R", "7b", "Pension distribution code, box 7b", "S", true],
  [669, "1099R", "11", "Pension payer's state identification number", "S", true],
  [670, "1099R", "2b", "Pension taxable amount not determined", "S", true],
  [671, "1099R", "2b", "Pension total distribution", "S", true],
  [603, "1099R", null, "Pension payer's name", "S", true],
  [477, "1099R", "1", "IRA distributions, gross", "I", true],
  [478, "1099R", "2a", "IRA distributions, taxable", "I", true],
  [532, "1099R", "4", "IRA distributions, federal income tax withheld", "E", true],
  [533, "1099R", "10", "IRA distributions, state income tax withheld", "E", true],
  [534, "1099R", "13", "IRA distributions, local income tax withheld", "E", true],
  [655, "1099R", "7a", "IRA distribution code, box 7a", "S", true],
  [656, "1099R", "7b", "IRA distribution code, box 7b", "S", true],
  [664, "1099R", "11", "IRA payer's state identification number", "S", true],
  [665, "1099R", "2b", "IRA taxable amount not determined", "S", true],
  [666, "1099R", "2b", "IRA total distribution", "S", true],
  [604, "1099R", null, "IRA payer's name", "S", true],
  [623, "1099R", "1", "SIMPLE plan distributions, gross", "I", true],
  [624, "1099R", "2a", "SIMPLE plan distributions, taxable", "I", true],
  [625, "1099R", "4", "SIMPLE plan distributions, federal income tax withheld", "E", true],
  [626, "1099R", "10", "SIMPLE plan distributions, state income tax withheld", "E", true],
  [627, "1099R", "13", "SIMPLE plan distributions, local income tax withheld", "E", true],
  [628, "1099R", null, "SIMPLE plan payer's name", "S", true],
  [381, "Form 2106", "4", "Work-related education expenses", "E", true],
  [382, "Form 2106", "1", "Vehicle expenses", "E", true],
  [383, "Form 2106", "3", "Travel away from home overnight", "E", true],
  [384, "Form 2106", "2", "Parking, tolls and local transportation", "E", true],
  [385, "Form 2106", "4", "Other employee business expenses", "E", true],
  [386, "Form 2106", "5", "Business meals and entertainment", "E", true],
  [387, "Form 2106", "7,A", "Employer reimbursements not reported on Form W-2", "I", true],
  [388, "Form 2106", "7,B", "Employer meal reimbursements not reported on Form W-2", "I", true],
  [389, "Form 2106", "4", "Job search expenses", "E", true],
  [390, "Form 2106", "4", "Required work clothing and uniforms", "E", true],
  [391, "Form 2106", "4", "Employee home office expenses", "E", true],
  [401, "Form 2441", "1", "Care provider costs paid", "E", false],
  [402, "Form 2441", "1", "Household services for a qualifying person", "E", false],
  [526, "Form 3903", null, "Spouse's copy", "S", true],
  [406, "Form 3903", "1", "Transporting and storing household goods", "E", true],
  [407, "Form 3903", "2", "Travel and lodging while moving", "E", true],
  [504, "Form 4137", null, "Spouse's copy", "S", true],
  [505, "Form 4137", "1", "Total cash and charge tips received", "I", true],
  [413, "Form 4684", "2", "Cost or other basis of the property", "E", true],
  [414, "Form 4684", "3", "Insurance or other reimbursement", "I", true],
  [415, "Form 4684", "5", "Fair market value before the casualty or theft", "I", true],
  [416, "Form 4684", "6", "Fair market value after the casualty or theft", "I", true],
  [417, "Form 4684", "1", "Description of damaged or stolen property", "S", true],
  [419, "Form 4797", "2", "Long-term loss on depreciable business property", "E", false],
  [420, "Form 4797", "2", "Long-term gain on depreciable business property", "I", false],
  [421, "Form 4797", "10", "Short-term gain or loss on depreciable business property", "B", false],
  [422, "Form 4797", "2", "Long-term loss on depreciable residential rental property", "E", false],
  [423, "Form 4797", "2", "Long-term gain on depreciable residential rental property", "I", false],
  [424, "Form 4797", "10", "Short-term gain or loss on depreciable residential rental property", "B", false],
  [570, "Form 4835", null, "Spouse's copy", "S", true],
  [571, "Form 4835", "1", "Sales of livestock and produce", "I", true],
  [572, "Form 4835", "2a", "Total cooperative distributions", "I", true],
  [573, "Form 4835", "3a", "Agricultural program payments", "I", true],
  [574, "Form 4835", "4a", "Commodity Credit Corporation loans reported under election", "I", true],
  [575, "Form 4835", "4b", "Commodity Credit Corporation loans forfeited or repaid", "I", true],
  [576, "Form 4835", "5a", "Crop insurance proceeds received", "I", true],
  [577, "Form 4835", "5d", "Crop insurance proceeds deferred to the following year", "I", true],
  [578, "Form 4835", "6", "Other income", "I", true],
  [579, "Form 4835", "8", "Car and truck expenses", "E", true],
  [580, "Form 4835", "9", "Chemicals", "E", true],
  [581, "Form 4835", "10", "Conservation expenses", "E", true],
  [582, "Form 4835", "11", "Custom hire paid (machine work)", "E", true],
  [583, "Form 4835", "13", "Employee benefit programs", "E", true],
  [584, "Form 4835", "14", "Feed", "E", true],
  [585, "Form 4835", "15", "Fertilizers and lime", "E", true],
  [586, "Form 4835", "16", "Freight and trucking", "E", true],
  [587, "Form 4835", "17", "Gasoline, fuel and oil", "E", true],
  [588, "Form 4835", "18", "Insurance other than health", "E", true],
  [589, "Form 4835", "19a", "Mortgage interest paid to banks and others", "E", true],
  [590, "Form 4835", "19b", "Other interest", "E", true],
  [591, "Form 4835", "20", "Labor hired", "E", true],
  [592, "Form 4835", "21", "Pension and profit-sharing plans", "E", true],
  [593, "Form 4835", "22a", "Rent or lease of vehicles, machinery and equipment", "E", true],
  [594, "Form 4835", "22b", "Rent or lease of land and animals", "E", true],
  [595, "Form 4835", "23", "Repairs and maintenance", "E", true],
  [596, "Form 4835", "24", "Seeds and plants", "E", true],
  [597, "Form 4835", "25", "Storage and warehousing", "E", true],
  [598, "Form 4835", "26", "Supplies", "E", true],
  [599, "Form 4835", "27", "Taxes", "E", true],
  [600, "Form 4835", "28", "Utilities", "E", true],
  [601, "Form 4835", "29", "Veterinary, breeding and medicine", "E", true],
  [602, "Form 4835", "30", "Other expenses", "E", true],
  [426, "Form 4952", "1", "Investment interest expense paid or accrued", "E", false],
  [428, "Form 6252", "5", "Selling price, including mortgages and other debts", "I", true],
  [429, "Form 6252", "6", "Mortgages and debts the buyer assumed", "I", true],
  [430, "Form 6252", "8", "Cost or other basis of the property sold", "E", true],
  [431, "Form 6252", "9", "Depreciation allowed or allowable", "I", true],
  [432, "Form 6252", "11", "Commissions and other expenses of sale", "E", true],
  [433, "Form 6252", "19", "Gross profit percentage", "I", true],
  [434, "Form 6252", "21", "Payments received this year", "I", true],
  [435, "Form 6252", "23", "Payments received in prior years", "I", true],
  [436, "Form 6252", "1", "Description of the property sold", "S", true],
  [515, "Form 8606", null, "Spouse's copy", "S", true],
  [438, "Form 8606", "6", "Value of all traditional IRAs at year end", "E", true],
  [439, "Form 8606", "1", "Nondeductible contributions to traditional IRAs", "E", true],
  [440, "Form 8606", "2", "Total IRA basis from prior years", "E", true],
  [442, "Form 8815", "2", "Qualified higher education expenses", "E", false],
  [443, "Form 8815", "3", "Nontaxable educational benefits", "I", false],
  [444, "Form 8815", "5", "Proceeds from Series EE and I savings bonds issued after 1989", "I", false],
  [445, "Form 8815", "6", "Face value of Series EE bonds issued after 1989", "I", false],
  [537, "Form 8829", "10b", "Mortgage interest deductible as an itemized deduction", "E", true],
  [538, "Form 8829", "11b", "Real estate taxes, indirect", "E", true],
  [539, "Form 8829", "17b", "Home insurance, indirect", "E", true],
  [540, "Form 8829", "18b", "Repairs and maintenance, indirect", "E", true],
  [541, "Form 8829", "19b", "Utilities, indirect", "E", true],
  [542, "Form 8829", "20b", "Other home expenses, indirect", "E", true],
  [618, "Form 8839", "5", "Adoption fees", "E", false],
  [619, "Form 8839", "5", "Adoption court costs", "E", false],
  [620, "Form 8839", "5", "Adoption attorney fees", "E", false],
  [621, "Form 8839", "5", "Adoption travel expenses", "E", false],
  [622, "Form 8839", "5", "Other qualified adoption expenses", "E", false],
  [637, "Form 8863", "1c", "Qualified expenses for the Hope credit", "E", false],
  [638, "Form 8863", "4c", "Qualified expenses for the lifetime learning credit", "E", false],
  [393, "Home Sale Worksheets", "1", "Sale price of the home sold", "I", true],
  [394, "Home Sale Worksheets", "2", "Selling expenses", "E", true],
  [395, "Home Sale Worksheets", "4", "Adjusted basis of the home sold", "E", true],
  [398, "Home Sale Worksheets", null, "Date the home was sold", "S", true],
  [548, "W-2G", null, "Spouse's copy", "S", true],
  [549, "W-2G", "1", "Gross gambling winnings", "I", true],
  [550, "W-2G", "2", "Federal income tax withheld", "E", true],
  [551, "W-2G", "14", "State income tax withheld", "E", true],
  [552, "W-2G", null, "Payer's name", "S", true],
  [468, "W-2P", null, "Spouse's copy", "I", true],
  [469, "W-2P", "9", "Pensions and annuities, gross", "I", true],
  [470, "W-2P", "10", "Pensions and annuities, taxable", "I", true],
  [471, "W-2P", "9", "IRA distributions, gross", "I", true],
  [472, "W-2P", "10", "IRA distributions, taxable", "I", true],
  [354, "Schedule F", "33", "Animal breeding fees", "E", true],
  [340, "Schedule E", "17", "Wages paid for rental property", "E", true],
  [295, "Schedule C", "37", "Total cost of goods sold", "E", true],
  [322, "Schedule D", "1d", "Short-term gain or loss on other property", "I", true],
  [324, "Schedule D", "9d", "Long-term gain or loss on other property", "I", true],
  [404, "Form 3903", "6", "Meals while moving", "E", true],
  [405, "Form 3903", "11", "Meals while house-hunting and in temporary quarters", "E", true],
  [408, "Form 3903", "9", "House-hunting trips before the move", "E", true],
  [409, "Form 3903", "10", "Temporary living expenses", "E", true],
  [410, "Form 3903", "14", "Costs of selling the old home", "E", true],
  [411, "Form 3903", "15", "Costs of buying the new home", "E", true],
  [459, "W-2", null, "Spouse's copy", "S", true],
  [566, "Schedule H", null, "Spouse's copy", "S", false],
  [482, "Form 1040", "23", "IRA deduction for a non-working spouse", "E", false],
  [525, "Home Sale Worksheets", null, "Spouse's copy", "S", true],
  [396, "Home Sale Worksheets", "8", "Fix-up expenses before the sale", "E", true],
  [397, "Home Sale Worksheets", "11b", "Cost of the replacement home", "I", true],
  [399, "Home Sale Worksheets", "11a", "Date moved into the replacement home", "S", true],
];

const CA_FORMS: readonly FormRow[] = [
  [701, "T1 General"],
  [735, "T1 General"],
  [751, "T1 General"],
  [761, "T1 General"],
  [780, "T1 General"],
];

// prettier-ignore
const CA_LINES: readonly LineRow[] = [
  [702, "T1 General", "10100", "Employment income from T4 slips", "I", false],
  [703, "T1 General", "10200", "Commissions included in employment income", "I", false],
  [704, "T1 General", "10400", "Other employment income", "I", false],
  [705, "T1 General", "11300", "Old Age Security (OAS) pension", "I", false],
  [706, "T1 General", "11400", "CPP or QPP benefits", "I", false],
  [707, "T1 General", "15200", "CPP or QPP disability benefits included in line 11400", "I", false],
  [708, "T1 General", "11500", "Other pensions and superannuation", "I", false],
  [709, "T1 General", "11900", "Employment insurance benefits", "I", false],
  [710, "T1 General", "12000", "Taxable dividends from taxable Canadian corporations", "I", false],
  [711, "T1 General", "12100", "Interest and other investment income", "I", false],
  [712, "T1 General", "12200", "Net partnership income (limited or non-active partners)", "I", false],
  [713, "T1 General", "16000", "Rental income, gross", "I", false],
  [714, "T1 General", "12600", "Rental income, net", "I", false],
  [715, "T1 General", "12700", "Taxable capital gains", "I", false],
  [716, "T1 General", "12800", "Support payments received", "I", false],
  [717, "T1 General", "12900", "RRSP income from T4RSP slips", "I", false],
  [718, "T1 General", "13000", "Other income", "I", false],
  [719, "T1 General", "16200", "Business income, gross", "I", false],
  [720, "T1 General", "13500", "Business income, net", "I", false],
  [721, "T1 General", "16400", "Professional income, gross", "I", false],
  [722, "T1 General", "13700", "Professional income, net", "I", false],
  [723, "T1 General", "16600", "Commission income, gross", "I", false],
  [724, "T1 General", "13900", "Commission income, net", "I", false],
  [725, "T1 General", "16800", "Farming income, gross", "I", false],
  [726, "T1 General", "14100", "Farming income, net", "I", false],
  [727, "T1 General", "17000", "Fishing income, gross", "I", false],
  [728, "T1 General", "14300", "Fishing income, net", "I", false],
  [729, "T1 General", "14400", "Workers' compensation benefits", "I", false],
  [733, "T1 General", "14500", "Social assistance payments", "I", false],
  [734, "T1 General", "14600", "Net federal supplements paid", "I", false],
  [736, "T1 General", "20600", "Pension adjustment", "I", false],
  [737, "T1 General", "20700", "Registered pension plan deduction", "I", false],
  [738, "T1 General", "20800", "RRSP deduction", "I", false],
  [739, "T1 General", "21200", "Annual union, professional or like dues", "I", false],
  [740, "T1 General", "21400", "Child care expenses", "I", false],
  [741, "T1 General", "21500", "Disability supports deduction (attendant care)", "I", false],
  [742, "T1 General", "22800", "Business investment loss, gross", "I", false],
  [743, "T1 General", "21700", "Allowable business investment loss deduction", "I", false],
  [744, "T1 General", "21900", "Moving expenses", "I", false],
  [745, "T1 General", "22000", "Support payments made", "I", false],
  [746, "T1 General", "22100", "Carrying charges and interest expenses", "I", false],
  [747, "T1 General", "22400", "Exploration and development expenses", "I", false],
  [748, "T1 General", "22900", "Other employment expenses", "I", false],
  [749, "T1 General", "23200", "Other deductions", "I", false],
  [750, "T1 General", "23500", "Social benefits repayment", "I", false],
  [752, "T1 General", "24800", "Employee home relocation loan deduction", "I", false],
  [753, "T1 General", "24900", "Security options deductions", "I", false],
  [754, "T1 General", "25000", "Other payments deduction", "I", false],
  [755, "T1 General", "25100", "Limited partnership losses of other years", "I", false],
  [756, "T1 General", "25200", "Non-capital losses of other years", "I", false],
  [757, "T1 General", "25300", "Net capital losses of other years", "I", false],
  [758, "T1 General", "25400", "Capital gains deduction", "I", false],
  [759, "T1 General", "25500", "Northern residents deductions", "I", false],
  [760, "T1 General", "25600", "Additional deductions", "I", false],
  [762, "T1 General", "30000", "Basic personal amount", "I", false],
  [763, "T1 General", "30100", "Age amount", "I", false],
  [764, "T1 General", "30300", "Spouse or common-law partner amount", "I", false],
  [765, "T1 General", "30500", "Amount for an eligible dependant", "I", false],
  [766, "T1 General", "30600", "Amount for infirm dependants age 18 or older", "I", false],
  [767, "T1 General", "30800", "CPP or QPP contributions through employment", "I", false],
  [768, "T1 General", "31000", "CPP or QPP contributions on self-employment income", "I", false],
  [769, "T1 General", "31200", "Employment insurance premiums through employment", "I", false],
  [770, "T1 General", "31400", "Pension income amount", "I", false],
  [771, "T1 General", "31600", "Disability amount for self", "I", false],
  [772, "T1 General", "31800", "Disability amount transferred from a dependant", "I", false],
  [795, "T1 General", "31900", "Interest paid on student loans", "I", false],
  [773, "T1 General", "32000", "Tuition fees for self", "I", false],
  [774, "T1 General", "32200", "Education amount for self", "I", false],
  [775, "T1 General", "32400", "Tuition and education amounts transferred from a child", "I", false],
  [776, "T1 General", "32600", "Amounts transferred from spouse or common-law partner", "I", false],
  [777, "T1 General", "33000", "Eligible medical expenses", "I", false],
  [778, "T1 General", "34900", "Donations and gifts", "I", false],
  [781, "T1 General", "40900", "Total federal political contributions", "I", false],
  [782, "T1 General", "41000", "Federal political contribution tax credit", "I", false],
  [783, "T1 General", "41200", "Investment tax credit", "I", false],
  [784, "T1 General", "41300", "Labour-sponsored funds tax credit", "I", false],
  [785, "T1 General", "44800", "CPP overpayment", "I", false],
  [786, "T1 General", "45000", "Employment insurance overpayment", "I", false],
  [787, "T1 General", "45400", "Refund of investment tax credit", "I", false],
  [788, "T1 General", "45600", "Part XII.2 trust tax credit", "I", false],
  [789, "T1 General", "45700", "Employee and partner GST/HST rebate", "I", false],
  [790, "T1 General", "47600", "Tax paid by instalments", "I", false],
  [791, "T1 General", "47800", "Forward averaging tax credit", "I", false],
  [792, "T1 General", "47900", "Provincial or territorial tax credits", "I", false],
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

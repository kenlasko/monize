import { parseQif, QifTransaction, validateQifContent } from "./qif-parser";

// The three records of discussion #2184, as Microsoft Money exports them.
const MONEY_INVESTMENT_ACTIVITIES = `!Type:Invst
^
D02-11-1994
MRs. 126.08
T130.00
LInvestment Income:Dividends|[Cash Rs]
$130.00
NDivX
YxStocks - Welspun India
I
Q
^
D03-03'2005
T3.00
LInvestment Income:Interest|[ICICI - Sharmi 3675]
$3.00
NMiscInc
YStocks - TCS
I
Q
^
D21-10'2010
T91,111.51
LInvestment Income:Capital Gains|[ICICI - Sharmi 3675]
$91,111.51
NSellX
YStocks - TCS
I1,000
Q92
O888.49
^`;

describe("QIF Parser", () => {
  describe("validateQifContent", () => {
    it("returns invalid for empty content", () => {
      expect(validateQifContent("")).toEqual({
        valid: false,
        error: "File is empty",
      });
    });

    it("returns invalid for whitespace-only content", () => {
      expect(validateQifContent("   \n  ")).toEqual({
        valid: false,
        error: "File is empty",
      });
    });

    it("returns invalid for content without QIF markers", () => {
      expect(validateQifContent("random text without markers")).toEqual({
        valid: false,
        error: "Invalid QIF format: no transaction markers found",
      });
    });

    it("returns valid for content with !Type: header", () => {
      expect(validateQifContent("!Type:Bank\nD01/15/2026\n^")).toEqual({
        valid: true,
      });
    });

    it("returns valid for content with !Account header", () => {
      expect(validateQifContent("!Account\nNChecking\n^")).toEqual({
        valid: true,
      });
    });

    it("returns valid for content with ^ markers but no headers", () => {
      expect(validateQifContent("D01/15/2026\nT-50.00\n^")).toEqual({
        valid: true,
      });
    });
  });

  describe("parseQif - account type detection", () => {
    it("detects Bank type as CHEQUING", () => {
      const result = parseQif("!Type:Bank\nD01/15/2026\nT-50.00\n^");
      expect(result.accountType).toBe("CHEQUING");
    });

    it("detects CCard type as CREDIT_CARD", () => {
      const result = parseQif("!Type:CCard\nD01/15/2026\nT-50.00\n^");
      expect(result.accountType).toBe("CREDIT_CARD");
    });

    it("detects Cash type as CASH", () => {
      const result = parseQif("!Type:Cash\nD01/15/2026\nT-50.00\n^");
      expect(result.accountType).toBe("CASH");
    });

    it("detects Invst type as INVESTMENT", () => {
      const result = parseQif(
        "!Type:Invst\nD01/15/2026\nNBuy\nYAAPL\nI150.00\nQ10\nT-1500.00\n^",
      );
      expect(result.accountType).toBe("INVESTMENT");
    });

    it("detects Oth A type as ASSET", () => {
      const result = parseQif("!Type:Oth A\nD01/15/2026\nT1000.00\n^");
      expect(result.accountType).toBe("ASSET");
    });

    it("detects Oth L type as LINE_OF_CREDIT", () => {
      const result = parseQif("!Type:Oth L\nD01/15/2026\nT-1000.00\n^");
      expect(result.accountType).toBe("LINE_OF_CREDIT");
    });

    it("defaults unknown types to OTHER", () => {
      const result = parseQif("!Type:Unknown\nD01/15/2026\nT-50.00\n^");
      expect(result.accountType).toBe("OTHER");
    });
  });

  describe("parseQif - basic bank transactions", () => {
    it("parses a simple transaction", () => {
      const qif = `!Type:Bank
D01/15/2026
T-50.00
PGrocery Store
MGrocery shopping
LFood:Groceries
^`;
      const result = parseQif(qif);

      expect(result.transactions).toHaveLength(1);
      const tx = result.transactions[0];
      expect(tx.amount).toBe(-50.0);
      expect(tx.payee).toBe("Grocery Store");
      expect(tx.memo).toBe("Grocery shopping");
      expect(tx.category).toBe("Food:Groceries");
      expect(tx.isTransfer).toBe(false);
    });

    it("parses multiple transactions", () => {
      const qif = `!Type:Bank
D01/15/2026
T-50.00
PGrocery Store
^
D01/16/2026
T2500.00
PEmployer
^`;
      const result = parseQif(qif);
      expect(result.transactions).toHaveLength(2);
      expect(result.transactions[0].amount).toBe(-50.0);
      expect(result.transactions[1].amount).toBe(2500.0);
    });

    it("extracts unique categories sorted", () => {
      const qif = `!Type:Bank
D01/15/2026
T-50.00
LFood:Groceries
^
D01/16/2026
T-30.00
LTransport
^
D01/17/2026
T-20.00
LFood:Groceries
^`;
      const result = parseQif(qif);
      expect(result.categories).toEqual(["Food:Groceries", "Transport"]);
    });

    it("parses cleared and reconciled status", () => {
      const qif = `!Type:Bank
D01/15/2026
T-50.00
C*
^
D01/16/2026
T-30.00
CX
^`;
      const result = parseQif(qif);
      expect(result.transactions[0].cleared).toBe(true);
      expect(result.transactions[0].reconciled).toBe(false);
      expect(result.transactions[1].cleared).toBe(false);
      expect(result.transactions[1].reconciled).toBe(true);
    });

    it("parses cheque number", () => {
      const qif = `!Type:Bank
D01/15/2026
T-50.00
N1234
^`;
      const result = parseQif(qif);
      expect(result.transactions[0].number).toBe("1234");
    });
  });

  describe("parseQif - transfers", () => {
    it("detects transfer category pattern", () => {
      const qif = `!Type:Bank
D01/15/2026
T-500.00
L[Savings Account]
^`;
      const result = parseQif(qif);
      const tx = result.transactions[0];
      expect(tx.isTransfer).toBe(true);
      expect(tx.transferAccount).toBe("Savings Account");
      expect(tx.category).toBe("");
    });

    it("collects unique transfer accounts", () => {
      const qif = `!Type:Bank
D01/15/2026
T-500.00
L[Savings]
^
D01/16/2026
T-200.00
L[Checking]
^
D01/17/2026
T-100.00
L[Savings]
^`;
      const result = parseQif(qif);
      expect(result.transferAccounts).toEqual(["Checking", "Savings"]);
    });
  });

  describe("parseQif - split transactions", () => {
    it("parses split categories and amounts", () => {
      const qif = `!Type:Bank
D01/15/2026
T-100.00
PMulti Store
SFood:Groceries
EGrocery items
$-60.00
SHousehold
ECleaning supplies
$-40.00
^`;
      const result = parseQif(qif);
      const tx = result.transactions[0];
      expect(tx.splits).toHaveLength(2);
      expect(tx.splits[0].category).toBe("Food:Groceries");
      expect(tx.splits[0].amount).toBe(-60.0);
      expect(tx.splits[0].memo).toBe("Grocery items");
      expect(tx.splits[1].category).toBe("Household");
      expect(tx.splits[1].amount).toBe(-40.0);
    });

    it("handles transfer splits", () => {
      const qif = `!Type:Bank
D01/15/2026
T-100.00
S[Savings]
$-100.00
^`;
      const result = parseQif(qif);
      const split = result.transactions[0].splits[0];
      expect(split.isTransfer).toBe(true);
      expect(split.transferAccount).toBe("Savings");
    });
  });

  describe("parseQif - investment transactions", () => {
    it("parses Buy transaction", () => {
      const qif = `!Type:Invst
D01/15/2026
NBuy
YAAPL
I150.00
Q10
O9.99
T-1509.99
^`;
      const result = parseQif(qif);
      const tx = result.transactions[0];
      expect(tx.action).toBe("Buy");
      expect(tx.security).toBe("AAPL");
      expect(tx.price).toBe(150.0);
      expect(tx.quantity).toBe(10);
      expect(tx.commission).toBe(9.99);
    });

    it("parses StkSplit with decimal Q as the literal ratio (e.g. Q2.0)", () => {
      const qif = `!Type:Invst
D01/15/2026
NStkSplit
YAAPL
Q2.0
T0.00
^`;
      const result = parseQif(qif);
      const tx = result.transactions[0];
      expect(tx.action).toBe("StkSplit");
      expect(tx.security).toBe("AAPL");
      expect(tx.quantity).toBe(2);
    });

    // Quicken's QIF writer encodes a StkSplit's Q as (ratio * 10) with no
    // decimal point. The parser must detect bare integers and divide by 10
    // so these user-reported Q values round-trip to the correct ratio.
    it("parses Quicken integer Q=20 as ratio 2.0 (1-for-2 forward)", () => {
      const qif = `!Type:Invst
D11/07/2022
NStkSplit
YAAPL
Q20
Mfrom data feed
^`;
      const result = parseQif(qif);
      expect(result.transactions[0].quantity).toBe(2);
    });

    it("parses Quicken integer Q=30 as ratio 3.0 (1-for-3 forward)", () => {
      const qif = `!Type:Invst
D11/07/2022
NStkSplit
YAAPL
Q30
^`;
      const result = parseQif(qif);
      expect(result.transactions[0].quantity).toBe(3);
    });

    it("parses Quicken integer Q=5 as ratio 0.5 (2-to-1 reverse)", () => {
      const qif = `!Type:Invst
D11/07/2022
NStkSplit
YAAPL
Q5
^`;
      const result = parseQif(qif);
      expect(result.transactions[0].quantity).toBe(0.5);
    });

    it("parses Quicken integer Q=2 as ratio 0.2 (5-to-1 reverse)", () => {
      const qif = `!Type:Invst
D11/07/2022
NStkSplit
YAAPL
Q2
^`;
      const result = parseQif(qif);
      expect(result.transactions[0].quantity).toBe(0.2);
    });

    it("works when Q appears before N (fields in any order)", () => {
      const qif = `!Type:Invst
D11/07/2022
Q20
NStkSplit
YAAPL
^`;
      const result = parseQif(qif);
      expect(result.transactions[0].quantity).toBe(2);
    });

    it("does NOT divide Q by 10 for non-split actions like Buy", () => {
      const qif = `!Type:Invst
D01/15/2026
NBuy
YAAPL
I150.00
Q20
T-3000.00
^`;
      const result = parseQif(qif);
      expect(result.transactions[0].quantity).toBe(20);
    });

    it("parses StkSplit with N:M ratio notation in the Q field", () => {
      const qif = `!Type:Invst
D01/15/2026
NStkSplit
YAAPL
Q3:2
T0.00
^`;
      const result = parseQif(qif);
      const tx = result.transactions[0];
      expect(tx.action).toBe("StkSplit");
      expect(tx.quantity).toBeCloseTo(1.5, 6);
    });

    it("parses reverse StkSplit with N:M ratio (1:2 = 0.5)", () => {
      const qif = `!Type:Invst
D01/15/2026
NStkSplit
YAAPL
Q1:2
T0.00
^`;
      const result = parseQif(qif);
      const tx = result.transactions[0];
      expect(tx.quantity).toBe(0.5);
    });

    it("parses StkSplit with N/M ratio notation in the Q field", () => {
      const qif = `!Type:Invst
D01/15/2026
NStkSplit
YAAPL
Q3/1
T0.00
^`;
      const result = parseQif(qif);
      const tx = result.transactions[0];
      expect(tx.quantity).toBe(3);
    });

    it("collects unique securities sorted", () => {
      const qif = `!Type:Invst
D01/15/2026
NBuy
YMSFT
I300.00
Q5
T-1500.00
^
D01/16/2026
NBuy
YAAPL
I150.00
Q10
T-1500.00
^
D01/17/2026
NDiv
YMSFT
T50.00
^`;
      const result = parseQif(qif);
      expect(result.securities).toEqual(["AAPL", "MSFT"]);
    });
  });

  describe("parseQif - opening balance", () => {
    it("extracts opening balance and excludes it from transactions", () => {
      const qif = `!Type:Bank
D01/01/2026
T1000.00
POpening Balance
L[Checking]
^
D01/15/2026
T-50.00
PGrocery Store
^`;
      const result = parseQif(qif);
      expect(result.openingBalance).toBe(1000.0);
      expect(result.openingBalanceDate).toBeDefined();
      expect(result.transactions).toHaveLength(1);
      expect(result.transactions[0].payee).toBe("Grocery Store");
    });

    // Issue #3387: the opening balance is posted as cash, so a record that
    // opens a share position must stay a row.
    const openingShares = `D01/01/2026
NShrsIn
POpening Balance
YAcme
I10.00
Q50
T500.00
^`;

    it("keeps an opening balance record naming a security as a row", () => {
      const result = parseQif(`!Type:Invst\n${openingShares}`);
      expect(result.openingBalance).toBeNull();
      expect(result.transactions).toEqual([
        expect.objectContaining({
          action: "ShrsIn",
          security: "Acme",
          quantity: 50,
        }),
      ]);
    });

    it.each([
      ["terminated", openingShares],
      ["unterminated", openingShares.replace("\n^", "\n")],
    ])("keeps a %s one as a row in a multi-account file", (_label, record) => {
      const { accountBlocks } = parseQifFull(
        `!Account\nNBroker\nTInvst\n^\n!Type:Invst\n${record}`,
        "MM/DD/YYYY",
      );
      expect(accountBlocks[0].openingBalance).toBeNull();
      expect(accountBlocks[0].transactions).toHaveLength(1);
    });
  });

  describe("parseQif - date format detection", () => {
    it("detects MM/DD/YYYY when day > 12", () => {
      const qif = `!Type:Bank
D01/15/2026
T-50.00
^`;
      const result = parseQif(qif);
      expect(result.detectedDateFormat).toBe("MM/DD/YYYY");
    });

    it("detects DD/MM/YYYY when first part > 12", () => {
      const qif = `!Type:Bank
D15/01/2026
T-50.00
^`;
      const result = parseQif(qif);
      expect(result.detectedDateFormat).toBe("DD/MM/YYYY");
    });

    it("detects YYYY-MM-DD format", () => {
      const qif = `!Type:Bank
D2026-01-15
T-50.00
^`;
      const result = parseQif(qif);
      expect(result.detectedDateFormat).toBe("YYYY-MM-DD");
    });

    it("returns sample dates", () => {
      const qif = `!Type:Bank
D01/15/2026
T-50.00
^
D01/16/2026
T-30.00
^`;
      const result = parseQif(qif);
      expect(result.sampleDates.length).toBeGreaterThan(0);
      expect(result.sampleDates.length).toBeLessThanOrEqual(3);
    });
  });

  describe("parseQif - date parsing with explicit format", () => {
    it("parses MM/DD/YYYY format", () => {
      const qif = `!Type:Bank
D01/15/2026
T-50.00
^`;
      const result = parseQif(qif, "MM/DD/YYYY");
      expect(result.transactions[0].date).toBe("2026-01-15");
    });

    it("parses DD/MM/YYYY format", () => {
      const qif = `!Type:Bank
D15/01/2026
T-50.00
^`;
      const result = parseQif(qif, "DD/MM/YYYY");
      expect(result.transactions[0].date).toBe("2026-01-15");
    });

    it("parses YYYY-MM-DD format", () => {
      const qif = `!Type:Bank
D2026-01-15
T-50.00
^`;
      const result = parseQif(qif, "YYYY-MM-DD");
      expect(result.transactions[0].date).toBe("2026-01-15");
    });

    it("handles 2-digit year (>50 = 19xx)", () => {
      const qif = `!Type:Bank
D01/15/99
T-50.00
^`;
      const result = parseQif(qif, "MM/DD/YYYY");
      expect(result.transactions[0].date).toBe("1999-01-15");
    });

    it("handles 2-digit year (<=50 = 20xx)", () => {
      const qif = `!Type:Bank
D01/15/26
T-50.00
^`;
      const result = parseQif(qif, "MM/DD/YYYY");
      expect(result.transactions[0].date).toBe("2026-01-15");
    });
  });

  describe("parseQif - amount parsing", () => {
    it("handles negative amounts", () => {
      const qif = `!Type:Bank
D01/15/2026
T-1,234.56
^`;
      const result = parseQif(qif);
      expect(result.transactions[0].amount).toBe(-1234.56);
    });

    it("keeps a coin ledger's 8-place amount whole", () => {
      const qif = `!Type:Bank
D01/15/2026
T-0.00002500
^`;
      const result = parseQif(qif);
      expect(result.transactions[0].amount).toBe(-0.000025);
    });

    it("handles amounts with currency symbols", () => {
      const qif = `!Type:Bank
D01/15/2026
T$1,234.56
^`;
      const result = parseQif(qif);
      expect(result.transactions[0].amount).toBe(1234.56);
    });

    it("handles zero amounts", () => {
      const qif = `!Type:Bank
D01/15/2026
T0.00
^`;
      const result = parseQif(qif);
      expect(result.transactions[0].amount).toBe(0);
    });

    it("handles a European decimal comma (-18,36 -> -18.36)", () => {
      const qif = `!Type:Bank
D01/15/2026
T-18,36
^`;
      const result = parseQif(qif);
      expect(result.transactions[0].amount).toBe(-18.36);
    });

    it("handles European thousands-dot with decimal comma (1.234,56 -> 1234.56)", () => {
      const qif = `!Type:Bank
D01/15/2026
T1.234,56
^`;
      const result = parseQif(qif);
      expect(result.transactions[0].amount).toBe(1234.56);
    });
  });

  describe("parseQif - edge cases", () => {
    it("handles file without trailing ^", () => {
      const qif = `!Type:Bank
D01/15/2026
T-50.00
PGrocery Store`;
      const result = parseQif(qif);
      expect(result.transactions).toHaveLength(1);
    });

    it("handles Windows-style line endings (CRLF)", () => {
      const qif = "!Type:Bank\r\nD01/15/2026\r\nT-50.00\r\n^\r\n";
      const result = parseQif(qif);
      expect(result.transactions).toHaveLength(1);
    });

    it("handles classic Mac line endings (bare CR), as a .qmtf can carry", () => {
      const qif =
        "!Type:Bank\rD01/15/26\rT-50.00\rPGrocery\rLHousing:Mortgage:Interest\r^\r";
      const result = parseQif(qif);
      expect(result.transactions).toHaveLength(1);
      expect(result.transactions[0]).toMatchObject({
        date: "2026-01-15",
        amount: -50,
        payee: "Grocery",
        category: "Housing:Mortgage:Interest",
      });
      expect(result.categories).toEqual(["Housing:Mortgage:Interest"]);
    });

    it("skips empty lines", () => {
      const qif = `!Type:Bank

D01/15/2026

T-50.00

^`;
      const result = parseQif(qif);
      expect(result.transactions).toHaveLength(1);
    });

    it("handles U field as alternative amount", () => {
      const qif = `!Type:Bank
D01/15/2026
U-75.00
^`;
      const result = parseQif(qif);
      expect(result.transactions[0].amount).toBe(-75.0);
    });
  });

  describe("parseQif - ambiguous date format (all parts <= 12)", () => {
    it("defaults to MM/DD/YYYY when both parts are <= 12 and no format specified", () => {
      const qif = `!Type:Bank
D01/02/2026
T-50.00
^
D03/04/2026
T-30.00
^`;
      const result = parseQif(qif);
      // Both 01 and 02 are <= 12, so detection cannot disambiguate
      // Default should be MM/DD/YYYY
      expect(result.detectedDateFormat).toBe("MM/DD/YYYY");
      expect(result.transactions[0].date).toBe("2026-01-02");
      expect(result.transactions[1].date).toBe("2026-03-04");
    });

    it("parses ambiguous dates as DD/MM/YYYY when explicit format provided", () => {
      const qif = `!Type:Bank
D01/02/2026
T-50.00
^`;
      const result = parseQif(qif, "DD/MM/YYYY");
      // With DD/MM/YYYY, 01 is day and 02 is month
      expect(result.transactions[0].date).toBe("2026-02-01");
    });

    it("defaults to YYYY-MM-DD for ISO format when both parts are <= 12", () => {
      const qif = `!Type:Bank
D2026-03-05
T-50.00
^
D2026-06-07
T-20.00
^`;
      const result = parseQif(qif);
      // Both month and day <= 12, defaults to YYYY-MM-DD
      expect(result.detectedDateFormat).toBe("YYYY-MM-DD");
      expect(result.transactions[0].date).toBe("2026-03-05");
    });

    it("detects YYYY-DD-MM when second part > 12 in ISO format", () => {
      const qif = `!Type:Bank
D2026-15-01
T-50.00
^`;
      const result = parseQif(qif);
      expect(result.detectedDateFormat).toBe("YYYY-DD-MM");
    });

    it("disambiguates using later dates when first date is ambiguous", () => {
      const qif = `!Type:Bank
D01/02/2026
T-50.00
^
D01/15/2026
T-30.00
^`;
      const result = parseQif(qif);
      // Second date has 15 in the day position, so it must be MM/DD/YYYY
      expect(result.detectedDateFormat).toBe("MM/DD/YYYY");
    });
  });

  describe("parseQif - M/D'YY format with apostrophe separator", () => {
    it("parses date with apostrophe before 2-digit year (M/D'YY)", () => {
      const qif = `!Type:Bank
D1/15'26
T-50.00
^`;
      const result = parseQif(qif, "MM/DD/YYYY");
      expect(result.transactions[0].date).toBe("2026-01-15");
    });

    it("parses date with apostrophe and year > 50 as 19xx", () => {
      const qif = `!Type:Bank
D3/20'97
T-100.00
^`;
      const result = parseQif(qif, "MM/DD/YYYY");
      expect(result.transactions[0].date).toBe("1997-03-20");
    });

    it("parses apostrophe format with DD/MM/YYYY format", () => {
      const qif = `!Type:Bank
D15/3'26
T-50.00
^`;
      const result = parseQif(qif, "DD/MM/YYYY");
      expect(result.transactions[0].date).toBe("2026-03-15");
    });

    it("parses date with space after apostrophe before single-digit year (M/D' Y)", () => {
      const qif = `!Type:Bank
D3/12' 0
T-50.00
^
D4/14' 0
T-100.00
^
D3/11' 1
T-75.00
^
D4/21' 1
T-200.00
^
D3/11' 2
T-150.00
^`;
      const result = parseQif(qif, "MM/DD/YYYY");
      expect(result.transactions[0].date).toBe("2000-03-12");
      expect(result.transactions[1].date).toBe("2000-04-14");
      expect(result.transactions[2].date).toBe("2001-03-11");
      expect(result.transactions[3].date).toBe("2001-04-21");
      expect(result.transactions[4].date).toBe("2002-03-11");
    });
  });

  describe("parseQif - DD/MM'YYYY format with apostrophe before 4-digit year", () => {
    it("parses date with apostrophe before 4-digit year as DD/MM/YYYY", () => {
      const qif = `!Type:Bank
D08/03'2010
T0.00
^`;
      const result = parseQif(qif, "DD/MM/YYYY");
      expect(result.transactions[0].date).toBe("2010-03-08");
    });

    it("parses multiple transactions with apostrophe 4-digit year format", () => {
      const qif = `!Type:Bank
D08/03'2010
T150.00
PCash Deposit
^
D11/03'2010
T521.48
PNFT Distribution LTD
^
D12/03'2010
T-20.00
PCash Withdrawal
^`;
      const result = parseQif(qif, "DD/MM/YYYY");
      expect(result.transactions[0].date).toBe("2010-03-08");
      expect(result.transactions[1].date).toBe("2010-03-11");
      expect(result.transactions[2].date).toBe("2010-03-12");
    });

    it("auto-detects DD/MM/YYYY from apostrophe format when day > 12", () => {
      const qif = `!Type:Bank
D15/03'2010
T-50.00
^`;
      const result = parseQif(qif);
      expect(result.detectedDateFormat).toBe("DD/MM/YYYY");
    });

    it("parses apostrophe 4-digit year with MM/DD/YYYY format", () => {
      const qif = `!Type:Bank
D03/15'2010
T-50.00
^`;
      const result = parseQif(qif, "MM/DD/YYYY");
      expect(result.transactions[0].date).toBe("2010-03-15");
    });
  });

  describe("parseQif - 2-digit year boundary (year 49 vs 50)", () => {
    it("treats year 50 as 2050", () => {
      const qif = `!Type:Bank
D01/15/50
T-50.00
^`;
      const result = parseQif(qif, "MM/DD/YYYY");
      expect(result.transactions[0].date).toBe("2050-01-15");
    });

    it("treats year 51 as 1951", () => {
      const qif = `!Type:Bank
D01/15/51
T-50.00
^`;
      const result = parseQif(qif, "MM/DD/YYYY");
      expect(result.transactions[0].date).toBe("1951-01-15");
    });

    it("treats year 49 as 2049", () => {
      const qif = `!Type:Bank
D01/15/49
T-50.00
^`;
      const result = parseQif(qif, "MM/DD/YYYY");
      expect(result.transactions[0].date).toBe("2049-01-15");
    });

    it("treats year 00 as 2000", () => {
      const qif = `!Type:Bank
D06/15/00
T-25.00
^`;
      const result = parseQif(qif, "MM/DD/YYYY");
      expect(result.transactions[0].date).toBe("2000-06-15");
    });

    it("treats year 99 as 1999", () => {
      const qif = `!Type:Bank
D12/31/99
T-75.00
^`;
      const result = parseQif(qif, "MM/DD/YYYY");
      expect(result.transactions[0].date).toBe("1999-12-31");
    });
  });

  describe("parseQif - EOF handling without ^ terminator", () => {
    it("captures transaction data when file ends without ^", () => {
      const qif = `!Type:Bank
D01/15/2026
T-50.00
PGrocery Store
MGroceries
LFood`;
      const result = parseQif(qif);
      expect(result.transactions).toHaveLength(1);
      expect(result.transactions[0].payee).toBe("Grocery Store");
      expect(result.transactions[0].memo).toBe("Groceries");
      expect(result.transactions[0].category).toBe("Food");
      expect(result.transactions[0].amount).toBe(-50);
    });

    it("captures splits when file ends without ^", () => {
      const qif = `!Type:Bank
D01/15/2026
T-100.00
SFood
EGroceries
$-60.00
STransport
EBus fare
$-40.00`;
      const result = parseQif(qif);
      expect(result.transactions).toHaveLength(1);
      expect(result.transactions[0].splits).toHaveLength(2);
      expect(result.transactions[0].splits[0].category).toBe("Food");
      expect(result.transactions[0].splits[0].amount).toBe(-60);
      expect(result.transactions[0].splits[1].category).toBe("Transport");
      expect(result.transactions[0].splits[1].amount).toBe(-40);
    });

    it("handles multiple transactions where only the last lacks ^", () => {
      const qif = `!Type:Bank
D01/15/2026
T-50.00
PStore A
^
D01/16/2026
T-30.00
PStore B`;
      const result = parseQif(qif);
      expect(result.transactions).toHaveLength(2);
      expect(result.transactions[0].payee).toBe("Store A");
      expect(result.transactions[1].payee).toBe("Store B");
    });

    it("does not create transaction for incomplete record without date at EOF", () => {
      const qif = `!Type:Bank
D01/15/2026
T-50.00
^
T-30.00
PNo Date`;
      const result = parseQif(qif);
      // The second record has no date (T comes before D), so currentTransaction
      // is null when T is encountered. Only the first transaction should be captured.
      expect(result.transactions).toHaveLength(1);
    });
  });

  describe("parseQif - account name extraction from !Account headers", () => {
    it("handles !Account header without crashing", () => {
      const qif = `!Account
NChecking Account
TBank
^
!Type:Bank
D01/15/2026
T-50.00
^`;
      const result = parseQif(qif);
      // The parser skips !Account and N lines within account header
      // but still parses the subsequent transactions
      expect(result.transactions).toHaveLength(1);
      expect(result.accountType).toBe("CHEQUING");
    });

    it("continues parsing after !Account section", () => {
      const qif = `!Account
NMy Savings
TCash
^
!Type:Cash
D03/01/2026
T100.00
PDeposit
^
D03/02/2026
T-20.00
PWithdrawal
^`;
      const result = parseQif(qif);
      expect(result.transactions).toHaveLength(2);
      expect(result.accountType).toBe("CASH");
    });
  });

  describe("parseQif - YYYY-DD-MM with explicit format", () => {
    it("parses YYYY-DD-MM format when specified", () => {
      const qif = `!Type:Bank
D2026-15-01
T-50.00
^`;
      const result = parseQif(qif, "YYYY-DD-MM");
      expect(result.transactions[0].date).toBe("2026-01-15");
    });
  });

  describe("parseQif - lowercase reconciled status", () => {
    it("handles lowercase x as reconciled", () => {
      const qif = `!Type:Bank
D01/15/2026
T-50.00
Cx
^`;
      const result = parseQif(qif);
      expect(result.transactions[0].reconciled).toBe(true);
      expect(result.transactions[0].cleared).toBe(false);
    });
  });

  describe("parseQif - Quicken's own c/R cleared markers", () => {
    // Quicken writes `c` (cleared) and `R` (reconciled) as well as `*`/`X`.
    // The parser accepted only `*`/`X`/`x`, so these two silently imported as
    // unreconciled -- the regression these cases pin.
    it("parses Cc as cleared", () => {
      const qif = `!Type:Bank
D01/15/2026
T-50.00
Cc
^`;
      const tx = parseQif(qif).transactions[0];
      expect(tx.cleared).toBe(true);
      expect(tx.reconciled).toBe(false);
    });

    it("parses CR as reconciled", () => {
      const qif = `!Type:Bank
D01/15/2026
T-50.00
CR
^`;
      const tx = parseQif(qif).transactions[0];
      expect(tx.reconciled).toBe(true);
      expect(tx.cleared).toBe(false);
    });
  });

  describe("parseQif - unparseable date", () => {
    it("reports an unparseable date instead of importing it", () => {
      const qif = `!Type:Bank
DSmarch 15, 2026
T-50.00
^`;
      const result = parseQif(qif);
      expect(result.transactions).toHaveLength(0);
      expect(result.unreadableDateRows?.[0].rawDate).toBe("Smarch 15, 2026");
    });
  });

  describe("parseQif - date detection with multiple ambiguous ISO dates", () => {
    it("checks later ISO dates to disambiguate format", () => {
      const qif = `!Type:Bank
D2026-01-02
T-50.00
^
D2026-01-03
T-30.00
^
D2026-01-15
T-20.00
^`;
      const result = parseQif(qif);
      // Third date has 15 as the third part, which > 12, confirming YYYY-MM-DD
      expect(result.detectedDateFormat).toBe("YYYY-MM-DD");
    });
  });

  describe("parseQif - deep date disambiguation beyond first 10 dates", () => {
    function buildQifWithDates(dates: string[]): string {
      const lines = ["!Type:Bank"];
      for (const date of dates) {
        lines.push(`D${date}`, "T-10.00", "^");
      }
      return lines.join("\n");
    }

    it("detects YYYY-MM-DD when unambiguous ISO date appears after 10th entry", () => {
      // 12 ambiguous dates (both parts <= 12), then one with day=25
      const dates = [
        "2025-01-02",
        "2025-02-03",
        "2025-03-04",
        "2025-04-05",
        "2025-05-06",
        "2025-06-07",
        "2025-07-08",
        "2025-08-09",
        "2025-09-10",
        "2025-10-11",
        "2025-11-12",
        "2025-12-01",
        "2025-01-25",
      ];
      const result = parseQif(buildQifWithDates(dates));
      expect(result.detectedDateFormat).toBe("YYYY-MM-DD");
    });

    it("detects YYYY-DD-MM when unambiguous ISO date appears after 10th entry", () => {
      // 12 ambiguous dates, then one with second part=18 (must be day)
      const dates = [
        "2025-01-02",
        "2025-02-03",
        "2025-03-04",
        "2025-04-05",
        "2025-05-06",
        "2025-06-07",
        "2025-07-08",
        "2025-08-09",
        "2025-09-10",
        "2025-10-11",
        "2025-11-12",
        "2025-12-01",
        "2025-18-03",
      ];
      const result = parseQif(buildQifWithDates(dates));
      expect(result.detectedDateFormat).toBe("YYYY-DD-MM");
    });

    it("detects MM/DD/YYYY when unambiguous slash date appears after 10th entry", () => {
      const dates = [
        "01/02/2025",
        "02/03/2025",
        "03/04/2025",
        "04/05/2025",
        "05/06/2025",
        "06/07/2025",
        "07/08/2025",
        "08/09/2025",
        "09/10/2025",
        "10/11/2025",
        "11/12/2025",
        "12/01/2025",
        "01/25/2025",
      ];
      const result = parseQif(buildQifWithDates(dates));
      expect(result.detectedDateFormat).toBe("MM/DD/YYYY");
    });

    it("detects DD/MM/YYYY when unambiguous slash date appears after 10th entry", () => {
      const dates = [
        "01/02/2025",
        "02/03/2025",
        "03/04/2025",
        "04/05/2025",
        "05/06/2025",
        "06/07/2025",
        "07/08/2025",
        "08/09/2025",
        "09/10/2025",
        "10/11/2025",
        "11/12/2025",
        "12/01/2025",
        "25/01/2025",
      ];
      const result = parseQif(buildQifWithDates(dates));
      expect(result.detectedDateFormat).toBe("DD/MM/YYYY");
    });

    it("re-parses transaction dates correctly after auto-detecting YYYY-DD-MM", () => {
      // First dates are ambiguous, last one disambiguates as YYYY-DD-MM
      const dates = ["2025-03-05", "2025-06-01", "2025-18-03"];
      const result = parseQif(buildQifWithDates(dates));
      expect(result.detectedDateFormat).toBe("YYYY-DD-MM");
      // With YYYY-DD-MM: 2025-03-05 -> day=03, month=05 -> 2025-05-03
      expect(result.transactions[0].date).toBe("2025-05-03");
      // 2025-06-01 -> day=06, month=01 -> 2025-01-06
      expect(result.transactions[1].date).toBe("2025-01-06");
      // 2025-18-03 -> day=18, month=03 -> 2025-03-18
      expect(result.transactions[2].date).toBe("2025-03-18");
    });

    it("re-parses transaction dates correctly after auto-detecting DD/MM/YYYY", () => {
      // First dates ambiguous, later one disambiguates as DD/MM/YYYY
      const qif = `!Type:Bank
D05/03/2025
T-10.00
^
D01/06/2025
T-20.00
^
D25/01/2025
T-30.00
^`;
      const result = parseQif(qif);
      expect(result.detectedDateFormat).toBe("DD/MM/YYYY");
      // DD/MM/YYYY: 05/03/2025 -> day=05, month=03
      expect(result.transactions[0].date).toBe("2025-03-05");
      // 01/06/2025 -> day=01, month=06
      expect(result.transactions[1].date).toBe("2025-06-01");
      // 25/01/2025 -> day=25, month=01
      expect(result.transactions[2].date).toBe("2025-01-25");
    });

    it("detects DD/MM/YYYY when unambiguous apostrophe date appears after 10th entry", () => {
      const dates = [
        "01/02'2025",
        "02/03'2025",
        "03/04'2025",
        "04/05'2025",
        "05/06'2025",
        "06/07'2025",
        "07/08'2025",
        "08/09'2025",
        "09/10'2025",
        "10/11'2025",
        "11/12'2025",
        "12/01'2025",
        "25/01'2025",
      ];
      const result = parseQif(buildQifWithDates(dates));
      expect(result.detectedDateFormat).toBe("DD/MM/YYYY");
    });

    it("re-parses opening balance date after auto-detecting YYYY-DD-MM", () => {
      const qif = `!Type:Bank
D2025-05-01
T1000.00
POpening Balance
L[Checking]
^
D2025-03-02
T-50.00
PStore
^
D2025-18-03
T-30.00
PShop
^`;
      const result = parseQif(qif);
      expect(result.detectedDateFormat).toBe("YYYY-DD-MM");
      // Opening balance date re-parsed: 2025-05-01 with YYYY-DD-MM -> day=05, month=01
      expect(result.openingBalanceDate).toBe("2025-01-05");
      // Transaction dates also re-parsed
      expect(result.transactions[0].date).toBe("2025-02-03");
      expect(result.transactions[1].date).toBe("2025-03-18");
    });
  });

  describe("HTML sanitization", () => {
    it("strips HTML angle brackets from payee", () => {
      const qif = `!Type:Bank
D01/15/2026
T-50.00
P<script>alert(1)</script>
^`;
      const result = parseQif(qif);
      expect(result.transactions[0].payee).toBe("scriptalert(1)/script");
    });

    it("strips HTML angle brackets from memo", () => {
      const qif = `!Type:Bank
D01/15/2026
T-50.00
PGrocery
M<img src=x onerror=alert(1)>
^`;
      const result = parseQif(qif);
      expect(result.transactions[0].memo).toBe("img src=x onerror=alert(1)");
    });

    it("strips HTML angle brackets from category", () => {
      const qif = `!Type:Bank
D01/15/2026
T-50.00
PStore
L<b>Food</b>
^`;
      const result = parseQif(qif);
      expect(result.transactions[0].category).toBe("bFood");
      expect(result.transactions[0].tagNames).toEqual(["b"]);
    });

    it("strips HTML angle brackets from split memo", () => {
      const qif = `!Type:Bank
D01/15/2026
T-100.00
PStore
SFood
E<script>xss</script>
$-60.00
SClothing
E<b>memo</b>
$-40.00
^`;
      const result = parseQif(qif);
      expect(result.transactions[0].splits[0].memo).toBe("scriptxss/script");
      expect(result.transactions[0].splits[1].memo).toBe("bmemo/b");
    });
  });

  describe("Quicken QIF compatibility", () => {
    it("parses space-padded dates from Quicken exports", () => {
      const qif = `!Type:Bank
D2/ 4'19
T0.08
PEQ Bank
^
D10/ 1'19
T-251.00
PCity Of Calgary
^`;
      const result = parseQif(qif);
      expect(result.transactions).toHaveLength(2);
      expect(result.transactions[0].date).toBe("2019-02-04");
      expect(result.transactions[1].date).toBe("2019-10-01");
    });

    it("handles space-padded dates in DD/MM format", () => {
      const qif = `!Type:Bank
D 4/ 2/2019
T100.00
PTest
^
D25/12/2019
T200.00
PTest2
^`;
      const result = parseQif(qif, "DD/MM/YYYY");
      expect(result.transactions[0].date).toBe("2019-02-04");
      expect(result.transactions[1].date).toBe("2019-12-25");
    });

    it("skips !Type:Cat section without creating garbage transactions", () => {
      const qif = `!Type:Cat
NFood:Groceries
DExpenses for food
E
^
NTransportation
DGetting around
I
^
!Type:Bank
D01/15/2026
T-50.00
PGrocery Store
^`;
      const result = parseQif(qif);
      expect(result.transactions).toHaveLength(1);
      expect(result.transactions[0].payee).toBe("Grocery Store");
      expect(result.accountType).toBe("CHEQUING");
    });

    it("skips !Type:Memorized section", () => {
      const qif = `!Type:Memorized
D01/01/2026
T-100.00
PMonthly Payment
KC
^
!Type:Bank
D02/15/2026
T200.00
PPaycheck
^`;
      const result = parseQif(qif);
      expect(result.transactions).toHaveLength(1);
      expect(result.transactions[0].payee).toBe("Paycheck");
    });

    it("skips !Type:Security section", () => {
      const qif = `!Type:Security
NAAPL
DApple Inc
TStock
^
NMSFT
DMicrosoft Corp
TStock
^
!Type:Invst
D03/01/2026
NBuy
YAAPL
I150.00
Q10
T1500.00
^`;
      const result = parseQif(qif);
      expect(result.transactions).toHaveLength(1);
      expect(result.transactions[0].security).toBe("AAPL");
      expect(result.accountType).toBe("INVESTMENT");
    });

    it("skips !Type:Prices section", () => {
      const qif = `!Type:Prices
"AAPL",150.00,"03/01/2026"
"MSFT",300.00,"03/01/2026"
^
!Type:Bank
D03/01/2026
T-50.00
PTest
^`;
      const result = parseQif(qif);
      expect(result.transactions).toHaveLength(1);
      expect(result.transactions[0].payee).toBe("Test");
    });

    it("skips !Type:Class and !Type:Tag sections", () => {
      const qif = `!Type:Class
NBusiness
DFor business use
^
!Type:Tag
NDeductible
DDeductible expenses
^
!Type:Bank
D01/15/2026
T-30.00
PStore
^`;
      const result = parseQif(qif);
      expect(result.transactions).toHaveLength(1);
      expect(result.transactions[0].payee).toBe("Store");
    });

    it("handles mixed skippable and transaction sections", () => {
      const qif = `!Type:Cat
NFood
DFood expenses
^
!Type:Bank
D01/15/2026
T-50.00
PGrocery
^
D01/16/2026
T100.00
PPaycheck
^
!Type:Security
NAAPL
DApple
^
!Type:Bank
D01/17/2026
T-25.00
PCoffee
^`;
      const result = parseQif(qif);
      expect(result.transactions).toHaveLength(3);
      expect(result.transactions[0].payee).toBe("Grocery");
      expect(result.transactions[1].payee).toBe("Paycheck");
      expect(result.transactions[2].payee).toBe("Coffee");
    });

    it("treats --Split-- category as empty", () => {
      const qif = `!Type:Bank
D01/15/2026
T-100.00
PEnmax
L--Split--
SElectricity
$-60.00
SWater
$-40.00
^`;
      const result = parseQif(qif);
      expect(result.transactions[0].category).toBe("");
      expect(result.transactions[0].isTransfer).toBe(false);
      expect(result.transactions[0].splits).toHaveLength(2);
      // --Split-- should not appear in collected categories
      expect(result.categories).not.toContain("--Split--");
    });

    it("extracts account name from !Account section", () => {
      const qif = `!Account
NMy Checking
TBank
^
!Type:Bank
D01/15/2026
T-50.00
PStore
^`;
      const result = parseQif(qif);
      expect(result.accountName).toBe("My Checking");
      expect(result.accountType).toBe("CHEQUING");
      expect(result.transactions).toHaveLength(1);
    });

    it("uses account type from !Account when no !Type: follows", () => {
      const qif = `!Account
NSavings Account
TCash
^
D01/15/2026
T100.00
PDeposit
^`;
      const result = parseQif(qif);
      expect(result.accountName).toBe("Savings Account");
      expect(result.accountType).toBe("CASH");
    });

    it("!Type: overrides account type from !Account section", () => {
      const qif = `!Account
NMy Card
TBank
^
!Type:CCard
D01/15/2026
T-50.00
PStore
^`;
      const result = parseQif(qif);
      expect(result.accountName).toBe("My Card");
      expect(result.accountType).toBe("CREDIT_CARD");
    });

    it("ignores !Option:AutoSwitch and !Clear:AutoSwitch lines", () => {
      const qif = `!Option:AutoSwitch
!Account
NChecking
TBank
^
!Type:Bank
D01/15/2026
T-50.00
PStore
^
!Clear:AutoSwitch`;
      const result = parseQif(qif);
      expect(result.transactions).toHaveLength(1);
      expect(result.accountName).toBe("Checking");
    });

    it("parses real Quicken export with split transactions", () => {
      const qif = `!Type:Bank
D2/15'19
U1,526.88
T1,526.88
CX
NDEP
PCity Wide Towing
MFrom CITY WIDE TOWIN
L--Split--
SSandi Income
ESalary
$2,100.00
STaxes:Sandi:Income Tax
EIncome Tax Deducted
$-318.05
STaxes:Sandi:CPP Contrib
ECPP Contribution
$-102.21
SPersonal Care:Health Insurance
EExtended Health Care
$-59.05
SFinancial:Life Insurance
EDisability Insurance
$-8.98
^`;
      const result = parseQif(qif);
      expect(result.transactions).toHaveLength(1);
      const tx = result.transactions[0];
      expect(tx.date).toBe("2019-02-15");
      expect(tx.amount).toBe(1526.88);
      expect(tx.payee).toBe("City Wide Towing");
      expect(tx.category).toBe("");
      expect(tx.reconciled).toBe(true);
      expect(tx.number).toBe("DEP");
      expect(tx.splits).toHaveLength(5);
      expect(tx.splits[0].category).toBe("Sandi Income");
      expect(tx.splits[0].amount).toBe(2100.0);
      expect(tx.splits[1].category).toBe("Taxes:Sandi:Income Tax");
      expect(tx.splits[1].amount).toBe(-318.05);
    });
  });

  describe("parseQif - Quicken tags", () => {
    it("extracts a single tag from category field", () => {
      const qif = `!Type:Bank
D01/15/2026
T-50.00
LFood:Groceries/Weekly
^`;
      const result = parseQif(qif);
      const tx = result.transactions[0];
      expect(tx.category).toBe("Food:Groceries");
      expect(tx.tagNames).toEqual(["Weekly"]);
    });

    it("extracts multiple tags from category field", () => {
      const qif = `!Type:Bank
D01/15/2026
T-50.00
LFood:Groceries/Weekly/Essential
^`;
      const result = parseQif(qif);
      const tx = result.transactions[0];
      expect(tx.category).toBe("Food:Groceries");
      expect(tx.tagNames).toEqual(["Weekly", "Essential"]);
    });

    it("extracts colon-separated multiple tags from category field", () => {
      const qif = `!Type:Bank
D01/15/2026
T-50.00
LFood:Groceries/Weekly:Essential
^`;
      const result = parseQif(qif);
      const tx = result.transactions[0];
      expect(tx.category).toBe("Food:Groceries");
      expect(tx.tagNames).toEqual(["Weekly", "Essential"]);
    });

    it("extracts mixed slash and colon separated tags", () => {
      const qif = `!Type:Bank
D01/15/2026
T-50.00
LFood:Groceries/Weekly:Essential/Organic
^`;
      const result = parseQif(qif);
      const tx = result.transactions[0];
      expect(tx.category).toBe("Food:Groceries");
      expect(tx.tagNames).toEqual(["Weekly", "Essential", "Organic"]);
    });

    it("extracts colon-separated tags from transfer category", () => {
      const qif = `!Type:Bank
D01/15/2026
T-500.00
L[Savings Account]/Monthly:Recurring
^`;
      const result = parseQif(qif);
      const tx = result.transactions[0];
      expect(tx.isTransfer).toBe(true);
      expect(tx.transferAccount).toBe("Savings Account");
      expect(tx.tagNames).toEqual(["Monthly", "Recurring"]);
    });

    it("extracts tags from top-level category (no subcategory)", () => {
      const qif = `!Type:Bank
D01/15/2026
T-50.00
LGroceries/Weekly
^`;
      const result = parseQif(qif);
      const tx = result.transactions[0];
      expect(tx.category).toBe("Groceries");
      expect(tx.tagNames).toEqual(["Weekly"]);
    });

    it("returns empty tagNames when no tag present", () => {
      const qif = `!Type:Bank
D01/15/2026
T-50.00
LFood:Groceries
^`;
      const result = parseQif(qif);
      const tx = result.transactions[0];
      expect(tx.category).toBe("Food:Groceries");
      expect(tx.tagNames).toEqual([]);
    });

    it("extracts tags from transfer category", () => {
      const qif = `!Type:Bank
D01/15/2026
T-500.00
L[Savings Account]/Monthly
^`;
      const result = parseQif(qif);
      const tx = result.transactions[0];
      expect(tx.isTransfer).toBe(true);
      expect(tx.transferAccount).toBe("Savings Account");
      expect(tx.tagNames).toEqual(["Monthly"]);
    });

    it("extracts tags from split categories", () => {
      const qif = `!Type:Bank
D01/15/2026
T-100.00
SFood:Groceries/Weekly
$-60.00
SHousehold/Monthly
$-40.00
^`;
      const result = parseQif(qif);
      const tx = result.transactions[0];
      expect(tx.splits[0].category).toBe("Food:Groceries");
      expect(tx.splits[0].tagNames).toEqual(["Weekly"]);
      expect(tx.splits[1].category).toBe("Household");
      expect(tx.splits[1].tagNames).toEqual(["Monthly"]);
    });

    it("extracts colon-separated tags from split categories", () => {
      const qif = `!Type:Bank
D01/15/2026
T-100.00
SFood:Groceries/Weekly:Essential
$-60.00
SHousehold/Monthly:Recurring
$-40.00
^`;
      const result = parseQif(qif);
      const tx = result.transactions[0];
      expect(tx.splits[0].category).toBe("Food:Groceries");
      expect(tx.splits[0].tagNames).toEqual(["Weekly", "Essential"]);
      expect(tx.splits[1].category).toBe("Household");
      expect(tx.splits[1].tagNames).toEqual(["Monthly", "Recurring"]);
    });

    it("does not include tag portion in extracted categories list", () => {
      const qif = `!Type:Bank
D01/15/2026
T-50.00
LFood:Groceries/Weekly
^
D01/16/2026
T-30.00
LTransport/Monthly
^`;
      const result = parseQif(qif);
      expect(result.categories).toEqual(["Food:Groceries", "Transport"]);
    });

    it("handles empty tag name (trailing slash)", () => {
      const qif = `!Type:Bank
D01/15/2026
T-50.00
LFood/
^`;
      const result = parseQif(qif);
      const tx = result.transactions[0];
      expect(tx.category).toBe("Food");
      expect(tx.tagNames).toEqual([]);
    });
  });

  describe("parseQif - voided (Microsoft Money) transactions", () => {
    it("strips a VOID payee prefix, marks the row void, and flags it", () => {
      const qif = `!Type:Bank
D01/15/2026
T0.00
PVOID Grocery Store
MWeekly shop
^`;
      const result = parseQif(qif);
      expect(result.transactions).toHaveLength(1);
      const tx = result.transactions[0];
      expect(tx.payee).toBe("Grocery Store");
      expect(tx.void).toBe(true);
      expect(tx.voidedByExport).toBe(true);
      // The memo is left untouched; the importer appends the void note.
      expect(tx.memo).toBe("Weekly shop");
    });

    it("collapses extra whitespace after the VOID prefix", () => {
      const qif = `!Type:Bank
D01/15/2026
T0.00
PVOID   Coffee Shop
^`;
      const tx = parseQif(qif).transactions[0];
      expect(tx.payee).toBe("Coffee Shop");
      expect(tx.void).toBe(true);
      expect(tx.voidedByExport).toBe(true);
    });

    it("leaves a normal payee unvoided", () => {
      const qif = `!Type:Bank
D01/15/2026
T-50.00
PGrocery Store
^`;
      const tx = parseQif(qif).transactions[0];
      expect(tx.payee).toBe("Grocery Store");
      expect(tx.void).toBeFalsy();
      expect(tx.voidedByExport).toBeFalsy();
    });

    it("does not void a payee where VOID is only the start of a longer word", () => {
      const qif = `!Type:Bank
D01/15/2026
T-50.00
PVOIDANCE Systems
^`;
      const tx = parseQif(qif).transactions[0];
      expect(tx.payee).toBe("VOIDANCE Systems");
      expect(tx.void).toBeFalsy();
      expect(tx.voidedByExport).toBeFalsy();
    });

    it("does not void a payee that is exactly VOID with no following text", () => {
      const qif = `!Type:Bank
D01/15/2026
T-50.00
PVOID
^`;
      const tx = parseQif(qif).transactions[0];
      expect(tx.payee).toBe("VOID");
      expect(tx.void).toBeFalsy();
      expect(tx.voidedByExport).toBeFalsy();
    });

    it("matches VOID case-sensitively so lowercase 'void ' payees are kept", () => {
      const qif = `!Type:Bank
D01/15/2026
T-50.00
Pvoid where prohibited
^`;
      const tx = parseQif(qif).transactions[0];
      expect(tx.payee).toBe("void where prohibited");
      expect(tx.void).toBeFalsy();
      expect(tx.voidedByExport).toBeFalsy();
    });
  });
  // Microsoft Money writes an investment activity's category and the account
  // its cash moved through as one field (discussion #2184, issue #2209).
  describe("parseQif - Microsoft Money Category|[Account] field", () => {
    it("offers the piped category a row uses, and no account no row will use", () => {
      const result = parseQif(MONEY_INVESTMENT_ACTIVITIES);
      expect(result.accountType).toBe("INVESTMENT");
      // DivX's is its income category and MiscInc's its cash row's category
      // (#2932); SellX takes none, so its category is not offered.
      expect(result.categories).toEqual([
        "Investment Income:Dividends",
        "Investment Income:Interest",
      ]);
      // DivX, MiscInc and SellX keep their cash in the investment account, so
      // listing Cash Rs or the ICICI account would only have the wizard
      // create an account nothing books to.
      expect(result.transferAccounts).toEqual([]);
      expect(result.securities).toEqual([
        "Stocks - TCS",
        "xStocks - Welspun India",
      ]);
      expect(result.detectedDateFormat).toBe("DD/MM/YYYY");

      const [div, misc, sell] = result.transactions;
      expect(div).toMatchObject({
        date: "1994-11-02",
        amount: 130,
        action: "DivX",
        security: "xStocks - Welspun India",
        category: "Investment Income:Dividends",
        isTransfer: false,
        transferAccount: "",
        splits: [],
      });
      expect(misc).toMatchObject({
        date: "2005-03-03",
        amount: 3,
        action: "MiscInc",
        security: "Stocks - TCS",
        category: "Investment Income:Interest",
        isTransfer: false,
        transferAccount: "",
      });
      expect(sell).toMatchObject({
        date: "2010-10-21",
        amount: 91111.51,
        action: "SellX",
        security: "Stocks - TCS",
        price: 1000,
        quantity: 92,
        commission: 888.49,
        category: "",
        isTransfer: false,
        transferAccount: "",
      });
    });

    it.each([
      "XOut",
      "XIn",
      "Cash",
      "Withdrw",
      "Contrib",
      "WithdrwX",
      "ContribX",
    ])(
      "keeps the account as the transfer of a %s row, whose cash the import moves",
      (action) => {
        // The L line precedes N, as Money writes it: the account is settled
        // only once the record's action is known.
        const qif = `!Type:Invst
D01/15/2026
T500.00
LTransfers:Out|[ICICI Bank]
N${action}
^`;
        const result = parseQif(qif);
        expect(result.categories).toEqual([]);
        expect(result.transferAccounts).toEqual(["ICICI Bank"]);
        expect(result.transactions[0]).toMatchObject({
          category: "",
          isTransfer: true,
          transferAccount: "ICICI Bank",
        });
      },
    );

    it("settles the account of a last record that has no terminator", () => {
      const qif = `!Type:Invst
D01/15/2026
T500.00
NXOut
LTransfers:Out|[ICICI Bank]`;
      const result = parseQif(qif);
      expect(result.transferAccounts).toEqual(["ICICI Bank"]);
      expect(result.transactions[0].transferAccount).toBe("ICICI Bank");
    });

    it("keeps tags written on either side of the account", () => {
      const qif = `!Type:Invst
D01/15/2026
NMiscExp
T12.00
LTaxes:TDS/Withheld|[ICICI Bank]/FY2026
^`;
      const result = parseQif(qif);
      const tx = result.transactions[0];
      expect(tx.category).toBe("Taxes:TDS");
      expect(tx.isTransfer).toBe(false);
      expect(tx.tagNames).toEqual(["Withheld", "FY2026"]);
      expect(result.categories).toEqual(["Taxes:TDS"]);
      expect(result.transferAccounts).toEqual([]);
    });

    it.each([
      "Div",
      "DivX",
      "IntIncX",
      "CGLongX",
      "CGShortX",
      "CGMidX",
      "ReinvDiv",
      "ReinvInt",
      "ReinvLg",
      "ReinvSh",
      "MiscIncX",
      "MiscExpX",
      "MargIntX",
    ])(
      "keeps the piped category of a %s row, which the import uses",
      (action) => {
        // The L line precedes N, as Money writes it (#2932).
        const qif = `!Type:Invst
D01/15/2026
T50.00
LInvestment Income:Dividends|[ICICI Bank]
N${action}
^`;
        const result = parseQif(qif);
        expect(result.transactions[0]).toMatchObject({
          category: "Investment Income:Dividends",
          isTransfer: false,
          transferAccount: "",
        });
        expect(result.categories).toEqual(["Investment Income:Dividends"]);
        expect(result.transferAccounts).toEqual([]);
      },
    );

    it.each(["BuyX", "SellX", "RtrnCapX", "ShrsIn", "StkSplit", ""])(
      "drops the piped category of a %s row, which takes none",
      (action) => {
        const qif = `!Type:Invst
D01/15/2026
T50.00
LInvestment Income:Dividends|[ICICI Bank]
${action ? `N${action}\n` : ""}^`;
        const result = parseQif(qif);
        expect(result.transactions[0].category).toBe("");
        expect(result.categories).toEqual([]);
      },
    );

    it("does not carry a piped account into the next record", () => {
      const qif = `!Type:Invst
D01/15/2026
T12.00
LInvestment Income:Dividends|[ICICI Bank]
NDivX
^
D01/16/2026
T50.00
NXOut
^`;
      const result = parseQif(qif);
      expect(result.transferAccounts).toEqual([]);
      expect(result.transactions[1].isTransfer).toBe(false);
    });

    it("reads the form only in an investment section", () => {
      // No exporter is known to write it on a bank row, where turning a
      // category into a linked transfer would move money; it stays a category.
      const qif = `!Type:Bank
D01/15/2026
T-12.00
LFood|[Checking]
^`;
      const result = parseQif(qif);
      expect(result.transactions[0].category).toBe("Food|[Checking]");
      expect(result.transactions[0].isTransfer).toBe(false);
      expect(result.categories).toEqual(["Food|[Checking]"]);
      expect(result.transferAccounts).toEqual([]);
    });

    it("leaves a pipe that is not followed by a bracketed account alone", () => {
      const qif = `!Type:Invst
D01/15/2026
T12.00
NMiscExp
LFees|Broker
^`;
      const result = parseQif(qif);
      expect(result.transactions[0].category).toBe("Fees|Broker");
      expect(result.categories).toEqual(["Fees|Broker"]);
    });
  });
});

// eslint-disable-next-line @typescript-eslint/no-require-imports
const { parseQifFull, isMultiAccountQif } = require("./qif-parser");

describe("parseQifFull - Multi-account QIF", () => {
  describe("isMultiAccountQif", () => {
    it("detects multiple !Account sections", () => {
      const content = `!Account\nNChecking\nTBank\n^\n!Type:Bank\n^\n!Account\nNSavings\nTBank\n^\n!Type:Bank\n^`;
      expect(isMultiAccountQif(content)).toBe(true);
    });

    it("detects !Type:Cat section", () => {
      const content = `!Type:Cat\nNFood\nE\n^\n!Account\nNChecking\nTBank\n^\n!Type:Bank\n^`;
      expect(isMultiAccountQif(content)).toBe(true);
    });

    it("returns false for single-account QIF", () => {
      const content = `!Type:Bank\nD01/15/2026\nT-50.00\nPGrocery\n^`;
      expect(isMultiAccountQif(content)).toBe(false);
    });
  });

  describe("category definitions", () => {
    it("parses !Type:Cat section with income and expense categories", () => {
      const qif = `!Type:Cat
NFood
DGroceries and dining
E
^
NIncome:Salary
DSalary payments
I
^
NUtilities
DUtility bills
E
^
`;
      const result = parseQifFull(qif, "MM/DD/YYYY");
      expect(result.categoryDefs).toHaveLength(3);

      expect(result.categoryDefs[0]).toEqual({
        name: "Food",
        description: "Groceries and dining",
        isIncome: false,
        taxRelated: false,
        taxSchedule: "",
      });

      expect(result.categoryDefs[1]).toEqual({
        name: "Income:Salary",
        description: "Salary payments",
        isIncome: true,
        taxRelated: false,
        taxSchedule: "",
      });
    });

    it("reads T and an R refnum on a category, and leaves both off when absent", () => {
      const qif = `!Type:Cat
NSalary
I
T
R101
^
NGroceries
E
^
`;
      const result = parseQifFull(qif, "MM/DD/YYYY");
      expect(result.categoryDefs[0]).toMatchObject({
        name: "Salary",
        isIncome: true,
        taxRelated: true,
        taxSchedule: "101",
      });
      expect(result.categoryDefs[1]).toMatchObject({
        name: "Groceries",
        taxRelated: false,
        taxSchedule: "",
      });
    });

    it("parses tax-related categories", () => {
      const qif = `!Type:Cat
NCharitable Donations
DDonations to charity
E
T
RSchedule A
^
`;
      const result = parseQifFull(qif, "MM/DD/YYYY");
      expect(result.categoryDefs[0].taxRelated).toBe(true);
      expect(result.categoryDefs[0].taxSchedule).toBe("Schedule A");
    });

    it("defaults to expense when neither I nor E is specified", () => {
      const qif = `!Type:Cat
NMiscellaneous
^
`;
      const result = parseQifFull(qif, "MM/DD/YYYY");
      expect(result.categoryDefs[0].isIncome).toBe(false);
    });
  });

  describe("account blocks", () => {
    it("groups transactions by account", () => {
      const qif = `!Account
NChecking
TBank
^
!Type:Bank
D01/15/2026
T-50.00
PGrocery Store
LFood
^
D01/16/2026
T-25.00
PGas Station
^
!Account
NCredit Card
TCCard
^
!Type:CCard
D01/17/2026
T-100.00
PAmazon
^
`;
      const result = parseQifFull(qif, "MM/DD/YYYY");
      expect(result.accountBlocks).toHaveLength(2);

      expect(result.accountBlocks[0].accountName).toBe("Checking");
      expect(result.accountBlocks[0].accountType).toBe("CHEQUING");
      expect(result.accountBlocks[0].transactions).toHaveLength(2);

      expect(result.accountBlocks[1].accountName).toBe("Credit Card");
      expect(result.accountBlocks[1].accountType).toBe("CREDIT_CARD");
      expect(result.accountBlocks[1].transactions).toHaveLength(1);
    });

    it("extracts categories per account block", () => {
      const qif = `!Account
NChecking
TBank
^
!Type:Bank
D01/15/2026
T-50.00
LFood
^
!Account
NCredit Card
TCCard
^
!Type:CCard
D01/15/2026
T-100.00
LClothing
^
`;
      const result = parseQifFull(qif, "MM/DD/YYYY");
      expect(result.accountBlocks[0].categories).toEqual(["Food"]);
      expect(result.accountBlocks[1].categories).toEqual(["Clothing"]);
    });

    it("extracts transfer accounts per block", () => {
      const qif = `!Account
NChecking
TBank
^
!Type:Bank
D01/15/2026
T-500.00
L[Savings]
^
`;
      const result = parseQifFull(qif, "MM/DD/YYYY");
      expect(result.accountBlocks[0].transferAccounts).toEqual(["Savings"]);
      expect(result.accountBlocks[0].transactions[0].isTransfer).toBe(true);
    });

    it("handles opening balance per account", () => {
      const qif = `!Account
NChecking
TBank
^
!Type:Bank
D01/01/2020
T1000.00
POpening Balance
L[Checking]
^
D01/15/2026
T-50.00
PGrocery
^
`;
      const result = parseQifFull(qif, "MM/DD/YYYY");
      expect(result.accountBlocks[0].openingBalance).toBe(1000);
      expect(result.accountBlocks[0].transactions).toHaveLength(1);
    });

    it("handles investment account type", () => {
      const qif = `!Account
NMy Portfolio
TInvst
^
!Type:Invst
D01/15/2026
NBuy
YAAPL
I150.00
Q10
T1500.00
^
`;
      const result = parseQifFull(qif, "MM/DD/YYYY");
      expect(result.accountBlocks[0].accountType).toBe("INVESTMENT");
      expect(result.accountBlocks[0].securities).toEqual(["AAPL"]);
    });
  });

  describe("cleared markers", () => {
    // Same regression as the single-account parser: the multi-account switch
    // arm was a byte-identical copy that also dropped Quicken's own `c`/`R`,
    // so both go through the shared helper now and both are pinned here.
    it("parses Cc as cleared and CR as reconciled", () => {
      const qif = `!Account
NChecking
TBank
^
!Type:Bank
D01/15/2026
T-50.00
Cc
^
D01/16/2026
T-30.00
CR
^
`;
      const result = parseQifFull(qif, "MM/DD/YYYY");
      const [clearedTx, reconciledTx] = result.accountBlocks[0].transactions;
      expect(clearedTx.cleared).toBe(true);
      expect(clearedTx.reconciled).toBe(false);
      expect(reconciledTx.reconciled).toBe(true);
      expect(reconciledTx.cleared).toBe(false);
    });
  });

  describe("full multi-account file", () => {
    it("parses categories then accounts with transactions", () => {
      const qif = `!Type:Cat
NFood
E
^
NIncome:Salary
I
^
!Account
NChecking
TBank
^
!Type:Bank
D01/15/2026
T-50.00
PGrocery Store
LFood
^
D01/31/2026
T3000.00
PEmployer
LIncome:Salary
^
!Account
NVisa
TCCard
^
!Type:CCard
D01/20/2026
T-200.00
PAmazon
LFood
^
`;
      const result = parseQifFull(qif, "MM/DD/YYYY");

      // Categories parsed
      expect(result.categoryDefs).toHaveLength(2);
      expect(result.categoryDefs[0].name).toBe("Food");
      expect(result.categoryDefs[0].isIncome).toBe(false);
      expect(result.categoryDefs[1].name).toBe("Income:Salary");
      expect(result.categoryDefs[1].isIncome).toBe(true);

      // Account blocks
      expect(result.accountBlocks).toHaveLength(2);
      expect(result.accountBlocks[0].accountName).toBe("Checking");
      expect(result.accountBlocks[0].transactions).toHaveLength(2);
      expect(result.accountBlocks[1].accountName).toBe("Visa");
      expect(result.accountBlocks[1].transactions).toHaveLength(1);

      expect(result.isMultiAccount).toBe(true);
    });

    it("ignores !Type:Class and !Type:Memorized sections", () => {
      const qif = `!Type:Cat
NFood
E
^
!Type:Class
NPersonal
^
!Type:Memorized
D01/01/2026
T-50.00
PMonthly Sub
^
!Account
NChecking
TBank
^
!Type:Bank
D01/15/2026
T-50.00
PGrocery
LFood
^
`;
      const result = parseQifFull(qif, "MM/DD/YYYY");
      expect(result.categoryDefs).toHaveLength(1);
      expect(result.accountBlocks).toHaveLength(1);
      expect(result.accountBlocks[0].transactions).toHaveLength(1);
    });

    it("ignores AutoSwitch directives", () => {
      const qif = `!Option:AutoSwitch
!Type:Cat
NFood
E
^
!Clear:AutoSwitch
!Account
NChecking
TBank
^
!Type:Bank
D01/15/2026
T-50.00
^
`;
      const result = parseQifFull(qif, "MM/DD/YYYY");
      expect(result.categoryDefs).toHaveLength(1);
      expect(result.accountBlocks).toHaveLength(1);
    });

    it("handles tags in multi-account transactions", () => {
      const qif = `!Account
NChecking
TBank
^
!Type:Bank
D01/15/2026
T-50.00
LFood/Weekly
^
`;
      const result = parseQifFull(qif, "MM/DD/YYYY");
      const tx = result.accountBlocks[0].transactions[0];
      expect(tx.category).toBe("Food");
      expect(tx.tagNames).toEqual(["Weekly"]);
    });

    it("handles colon-separated tags in multi-account transactions", () => {
      const qif = `!Account
NChecking
TBank
^
!Type:Bank
D01/15/2026
T-50.00
LFood:Groceries/Weekly:Essential
^
`;
      const result = parseQifFull(qif, "MM/DD/YYYY");
      const tx = result.accountBlocks[0].transactions[0];
      expect(tx.category).toBe("Food:Groceries");
      expect(tx.tagNames).toEqual(["Weekly", "Essential"]);
    });

    it("handles split transactions in multi-account", () => {
      const qif = `!Account
NChecking
TBank
^
!Type:Bank
D01/15/2026
T-100.00
PStore
SFood
$-60.00
SClothing
$-40.00
^
`;
      const result = parseQifFull(qif, "MM/DD/YYYY");
      const tx = result.accountBlocks[0].transactions[0];
      expect(tx.splits).toHaveLength(2);
      expect(tx.splits[0].category).toBe("Food");
      expect(tx.splits[0].amount).toBe(-60);
      expect(tx.splits[1].category).toBe("Clothing");
      expect(tx.splits[1].amount).toBe(-40);
    });

    it("detects date format across all account blocks", () => {
      const qif = `!Account
NChecking
TBank
^
!Type:Bank
D15/01/2026
T-50.00
^
!Account
NSavings
TBank
^
!Type:Bank
D20/01/2026
T100.00
^
`;
      const result = parseQifFull(qif);
      expect(result.detectedDateFormat).toBe("DD/MM/YYYY");
      expect(result.accountBlocks[0].transactions[0].date).toBe("2026-01-15");
    });

    it("returns isMultiAccount false for single account without categories", () => {
      const qif = `!Account
NChecking
TBank
^
!Type:Bank
D01/15/2026
T-50.00
^
`;
      const result = parseQifFull(qif, "MM/DD/YYYY");
      expect(result.isMultiAccount).toBe(false);
      expect(result.accountBlocks).toHaveLength(1);
    });
  });

  describe("transaction field parsing", () => {
    it("parses memo, cleared, and reconciled fields", () => {
      const qif = `!Account\nNChecking\nTBank\n^\n!Type:Bank\nD01/15/2026\nT-50.00\nPGrocery\nMWeekly groceries\nC*\n^\nD01/16/2026\nT-25.00\nPPharmacy\nCX\n^\n`;
      const result = parseQifFull(qif, "MM/DD/YYYY");
      const txs = result.accountBlocks[0].transactions;
      expect(txs).toHaveLength(2);
      expect(txs[0].memo).toBe("Weekly groceries");
      expect(txs[0].cleared).toBe(true);
      expect(txs[0].reconciled).toBe(false);
      expect(txs[1].cleared).toBe(false);
      expect(txs[1].reconciled).toBe(true);
    });

    it("parses investment fields (Y, I, Q, O)", () => {
      const qif = `!Account\nNBrokerage\nTInvst\n^\n!Type:Invst\nD01/15/2026\nNBuy\nYAAPL\nI150.50\nQ10\nO9.99\nT-1514.99\n^\n`;
      const result = parseQifFull(qif, "MM/DD/YYYY");
      const block = result.accountBlocks[0];
      expect(block.securities).toContain("AAPL");
      const tx = block.transactions[0];
      expect(tx.security).toBe("AAPL");
      expect(tx.price).toBe(150.5);
      expect(tx.quantity).toBe(10);
      expect(tx.commission).toBe(9.99);
      expect(tx.action).toBe("Buy");
    });

    it("parses split memo (E) and split transfer accounts", () => {
      const qif = `!Account\nNChecking\nTBank\n^\n!Type:Bank\nD01/15/2026\nT-100.00\nPVarious\nSFood\nEGroceries\n$-60.00\nS[Savings]\nESavings transfer\n$-40.00\n^\n`;
      const result = parseQifFull(qif, "MM/DD/YYYY");
      const tx = result.accountBlocks[0].transactions[0];
      expect(tx.splits).toHaveLength(2);
      expect(tx.splits[0].memo).toBe("Groceries");
      expect(tx.splits[0].category).toBe("Food");
      expect(tx.splits[1].memo).toBe("Savings transfer");
      expect(tx.splits[1].isTransfer).toBe(true);
      expect(tx.splits[1].transferAccount).toBe("Savings");
      expect(result.accountBlocks[0].transferAccounts).toContain("Savings");
    });

    it("finalizes last transaction without record separator when block ends", () => {
      // Transaction without trailing ^ before next !Account
      const qif = `!Account\nNChecking\nTBank\n^\n!Type:Bank\nD01/15/2026\nT-50.00\nPStore\n!Account\nNSavings\nTBank\n^\n!Type:Bank\nD02/01/2026\nT100.00\nPDeposit\n^\n`;
      const result = parseQifFull(qif, "MM/DD/YYYY");
      expect(result.accountBlocks).toHaveLength(2);
      // First block should have the transaction finalized even without ^
      expect(result.accountBlocks[0].transactions).toHaveLength(1);
      expect(result.accountBlocks[0].transactions[0].payee).toBe("Store");
    });

    it("detects opening balance via transfer payee in finalizeBlock", () => {
      // Opening balance as last transaction (finalized via finalizeBlock, not ^)
      const qif = `!Account\nNChecking\nTBank\n^\n!Type:Bank\nD01/01/2026\nT1000.00\nPOpening Balance\nL[Checking]\n`;
      const result = parseQifFull(qif, "MM/DD/YYYY");
      const block = result.accountBlocks[0];
      expect(block.openingBalance).toBe(1000);
      expect(block.transactions).toHaveLength(0);
    });

    it("flushes pending category def when section transitions", () => {
      // Last category in !Type:Cat doesn't have ^ before !Account
      const qif = `!Type:Cat\nNFood\nDFood expenses\nE\n^\nNUtilities\nDUtility bills\nE\n!Account\nNChecking\nTBank\n^\n!Type:Bank\nD01/15/2026\nT-50.00\n^\n`;
      const result = parseQifFull(qif, "MM/DD/YYYY");
      expect(result.categoryDefs).toHaveLength(2);
      expect(result.categoryDefs[0].name).toBe("Food");
      expect(result.categoryDefs[1].name).toBe("Utilities");
    });
    it("reads a Microsoft Money Category|[Account] field by the row's action", () => {
      const qif = `!Account\nNShares\nTInvst\n^\n${MONEY_INVESTMENT_ACTIVITIES}\nD01/11/2010\nT500.00\nLTransfers:Out|[ICICI Bank]\nNXOut\n^\n!Account\nNICICI Bank\nTBank\n^\n!Type:Bank\nD01/11/2010\nT-12.00\nLFood|[Checking]\n^\n`;
      const result = parseQifFull(qif);
      const [shares, bank] = result.accountBlocks;
      expect(shares.categories).toEqual([
        "Investment Income:Dividends",
        "Investment Income:Interest",
      ]);
      expect(shares.transferAccounts).toEqual(["ICICI Bank"]);
      expect(
        shares.transactions.map((tx: QifTransaction) => [
          tx.date,
          tx.action,
          tx.category,
          tx.isTransfer,
          tx.transferAccount,
        ]),
      ).toEqual([
        ["1994-11-02", "DivX", "Investment Income:Dividends", false, ""],
        ["2005-03-03", "MiscInc", "Investment Income:Interest", false, ""],
        ["2010-10-21", "SellX", "", false, ""],
        ["2010-11-01", "XOut", "", true, "ICICI Bank"],
      ]);
      // A bank section keeps the field as a category.
      expect(bank.categories).toEqual(["Food|[Checking]"]);
      expect(bank.transferAccounts).toEqual([]);
    });

    it("settles a piped account on a block's last record without a terminator", () => {
      const qif = `!Account\nNShares\nTInvst\n^\n!Type:Invst\nD01/15/2026\nT500.00\nNXOut\nLTransfers:Out|[ICICI Bank]\n!Account\nNICICI Bank\nTBank\n^\n!Type:Bank\nD01/16/2026\nT-5.00\n^\n`;
      const result = parseQifFull(qif, "MM/DD/YYYY");
      expect(result.accountBlocks[0].transferAccounts).toEqual(["ICICI Bank"]);
      expect(result.accountBlocks[0].transactions[0].transferAccount).toBe(
        "ICICI Bank",
      );
    });
  });

  describe("tag definitions", () => {
    it("parses !Type:Tag sections into tagDefs", () => {
      const qif = `!Type:Tag\nNVacation\nDTrips and travel\n^\nNBusiness\nDWork expenses\n^\n!Account\nNChecking\nTBank\n^\n!Type:Bank\nD01/15/2026\nT-50.00\n^\n`;
      const result = parseQifFull(qif, "MM/DD/YYYY");
      expect(result.tagDefs).toHaveLength(2);
      expect(result.tagDefs[0]).toEqual({
        name: "Vacation",
        description: "Trips and travel",
      });
      expect(result.tagDefs[1]).toEqual({
        name: "Business",
        description: "Work expenses",
      });
    });

    it("handles tags without descriptions", () => {
      const qif = `!Type:Tag\nNPersonal\n^\nNWork\n^\n!Account\nNChecking\nTBank\n^\n!Type:Bank\nD01/15/2026\nT-50.00\n^\n`;
      const result = parseQifFull(qif, "MM/DD/YYYY");
      expect(result.tagDefs).toHaveLength(2);
      expect(result.tagDefs[0]).toEqual({ name: "Personal", description: "" });
      expect(result.tagDefs[1]).toEqual({ name: "Work", description: "" });
    });

    it("flushes pending tag def on section transition", () => {
      const qif = `!Type:Tag\nNVacation\nDTravel\n^\nNBusiness\n!Account\nNChecking\nTBank\n^\n!Type:Bank\nD01/15/2026\nT-50.00\n^\n`;
      const result = parseQifFull(qif, "MM/DD/YYYY");
      expect(result.tagDefs).toHaveLength(2);
      expect(result.tagDefs[1].name).toBe("Business");
    });

    it("returns empty tagDefs when no !Type:Tag section present", () => {
      const qif = `!Account\nNChecking\nTBank\n^\n!Type:Bank\nD01/15/2026\nT-50.00\n^\n`;
      const result = parseQifFull(qif, "MM/DD/YYYY");
      expect(result.tagDefs).toHaveLength(0);
    });
  });

  describe("voided (Microsoft Money) transactions", () => {
    it("strips a VOID payee prefix and flags the row in an account block", () => {
      const qif = `!Account\nNChecking\nTBank\n^\n!Type:Bank\nD01/15/2026\nT0.00\nPVOID Grocery Store\n^\n`;
      const result = parseQifFull(qif, "MM/DD/YYYY");
      const tx = result.accountBlocks[0].transactions[0];
      expect(tx.payee).toBe("Grocery Store");
      expect(tx.void).toBe(true);
      expect(tx.voidedByExport).toBe(true);
    });
  });
});

describe("parseQif - field edge cases", () => {
  it("truncates over-long field values to the column limit", () => {
    const longPayee = "A".repeat(300);
    const qif = `!Type:Bank\nD01/15/2026\nT-50.00\nP${longPayee}\n^\n`;
    const result = parseQif(qif, "MM/DD/YYYY");
    // PAYEE limit is 255
    expect(result.transactions[0].payee).toHaveLength(255);
  });

  it("keeps the !Type account type when the !Account T type is unknown", () => {
    const qif = `!Account\nNMy Account\nTWeirdType\n^\n!Type:Bank\nD01/15/2026\nT-50.00\nPStore\n^\n`;
    const result = parseQif(qif, "MM/DD/YYYY");
    expect(result.accountType).toBe("CHEQUING");
  });

  it("reports an unparseable amount instead of importing it as zero", () => {
    const qif = `!Type:Bank\nD01/15/2026\nTnot-a-number\nPStore\n^\n`;
    const result = parseQif(qif, "MM/DD/YYYY");
    expect(result.transactions).toHaveLength(0);
    expect(result.unreadableAmountRows).toHaveLength(1);
  });

  it("leaves cleared and reconciled false for an unrecognised C value", () => {
    const qif = `!Type:Bank\nD01/15/2026\nT-50.00\nPStore\nC?\n^\n`;
    const result = parseQif(qif, "MM/DD/YYYY");
    expect(result.transactions[0].cleared).toBe(false);
    expect(result.transactions[0].reconciled).toBe(false);
  });

  it("ignores split memo (E) and split amount ($) with no active split", () => {
    const qif = `!Type:Bank\nD01/15/2026\nT-50.00\nPStore\nEorphan memo\n$-10.00\n^\n`;
    const result = parseQif(qif, "MM/DD/YYYY");
    const tx = result.transactions[0];
    expect(tx.splits).toHaveLength(0);
    expect(tx.amount).toBe(-50);
  });

  it("does not register an empty security symbol", () => {
    const qif = `!Type:Invst\nD01/15/2026\nNBuy\nY\nI10.00\nQ5\nT-50.00\n^\n`;
    const result = parseQif(qif, "MM/DD/YYYY");
    expect(result.transactions[0].security).toBe("");
    expect(result.securities).toHaveLength(0);
  });

  it("reports a StkSplit ratio with a zero denominator", () => {
    const qif = `!Type:Invst\nD01/15/2026\nNStkSplit\nQ2:0\n^\n`;
    const result = parseQif(qif, "MM/DD/YYYY");
    expect(result.transactions).toHaveLength(0);
    expect(result.unreadableAmountRows).toHaveLength(1);
  });

  it("reports a non-numeric StkSplit quantity", () => {
    const qif = `!Type:Invst\nD01/15/2026\nNStkSplit\nQabc\n^\n`;
    const result = parseQif(qif, "MM/DD/YYYY");
    expect(result.transactions).toHaveLength(0);
    expect(result.unreadableAmountRows).toHaveLength(1);
  });

  it("disambiguates an ISO date format using a later unambiguous day-first date", () => {
    // First date is ambiguous; a later YYYY-DD-MM date (day 15 > 12) resolves it.
    const qif = `!Type:Bank\nD2026-05-06\nT-10.00\n^\nD2026-15-03\nT-20.00\n^\n`;
    const result = parseQif(qif);
    expect(result.detectedDateFormat).toBe("YYYY-DD-MM");
  });

  it("disambiguates an ISO date format using a later unambiguous month-first date", () => {
    const qif = `!Type:Bank\nD2026-05-06\nT-10.00\n^\nD2026-03-15\nT-20.00\n^\n`;
    const result = parseQif(qif);
    expect(result.detectedDateFormat).toBe("YYYY-MM-DD");
  });

  it("decodes a StkSplit quantity when the file ends without a separator", () => {
    const qif = `!Type:Invst\nD01/15/2026\nNStkSplit\nYAAPL\nQ20\n`;
    const result = parseQif(qif, "MM/DD/YYYY");
    expect(result.transactions[0].quantity).toBe(2);
  });
});

describe("parseQifFull - field edge cases", () => {
  it("parses account description, credit limit, and an unknown account type", () => {
    const qif = `!Account
NMy Asset Account
Toth a
DAsset description
L5000.00
^
!Type:Foo
D01/15/2026
T-50.00
PStore
^
`;
    const result = parseQifFull(qif, "MM/DD/YYYY");
    const block = result.accountBlocks[0];
    // Unknown !Type falls back to the pending account type from the !Account section
    expect(block.accountType).toBe("ASSET");
    expect(block.description).toBe("Asset description");
    expect(block.creditLimit).toBe(5000);
  });

  it("leaves the type unknown when neither header nor !Account names a QIF type", () => {
    // "GIZMO" is no Monize account type; creating an account under it, or
    // under an assumed CHEQUING, would be a guess the user never made.
    const qif = `!Account
NMystery
TGizmo
^
!Type:Foo
D01/15/2026
T-50.00
^
`;
    const result = parseQifFull(qif, "MM/DD/YYYY");
    expect(result.accountBlocks[0].accountType).toBeNull();
  });

  it("skips !Type:Security/Prices/Budget sections", () => {
    const qif = `!Type:Security
NApple Inc
SAAPL
^
!Type:Prices
"AAPL",150.00,"01/15/2026"
^
!Type:Budget
NMonthly
^
!Account
NChecking
TBank
^
!Type:Bank
D01/15/2026
T-50.00
PStore
^
`;
    const result = parseQifFull(qif, "MM/DD/YYYY");
    expect(result.accountBlocks).toHaveLength(1);
    expect(result.accountBlocks[0].transactions).toHaveLength(1);
  });

  it("records lowercase reconciled status (Cx)", () => {
    const qif = `!Account\nNChecking\nTBank\n^\n!Type:Bank\nD01/15/2026\nT-50.00\nPStore\nCx\n^\n`;
    const result = parseQifFull(qif, "MM/DD/YYYY");
    expect(result.accountBlocks[0].transactions[0].reconciled).toBe(true);
  });

  it("ignores split memo (E) and amount ($) with no active split", () => {
    const qif = `!Account\nNChecking\nTBank\n^\n!Type:Bank\nD01/15/2026\nT-50.00\nPStore\nEorphan\n$-10.00\n^\n`;
    const result = parseQifFull(qif, "MM/DD/YYYY");
    expect(result.accountBlocks[0].transactions[0].splits).toHaveLength(0);
  });

  it("does not register an empty security symbol", () => {
    const qif = `!Account\nNBrokerage\nTInvst\n^\n!Type:Invst\nD01/15/2026\nNBuy\nY\nI10.00\nQ5\nT-50.00\n^\n`;
    const result = parseQifFull(qif, "MM/DD/YYYY");
    expect(result.accountBlocks[0].securities).toHaveLength(0);
  });

  it("decodes a StkSplit quantity at the record separator", () => {
    // Q20 with StkSplit action decodes to ratio 2.0
    const qif = `!Account\nNBrokerage\nTInvst\n^\n!Type:Invst\nD01/15/2026\nNStkSplit\nYAAPL\nQ20\n^\n`;
    const result = parseQifFull(qif, "MM/DD/YYYY");
    expect(result.accountBlocks[0].transactions[0].quantity).toBe(2);
  });

  it("decodes a StkSplit quantity when the block ends without a separator", () => {
    // No trailing ^ -- finalizeBlock must re-interpret the StkSplit Q field
    const qif = `!Account\nNBrokerage\nTInvst\n^\n!Type:Invst\nD01/15/2026\nNStkSplit\nYAAPL\nQ20\n`;
    const result = parseQifFull(qif, "MM/DD/YYYY");
    expect(result.accountBlocks[0].transactions[0].quantity).toBe(2);
  });

  it("pushes a pending split when the block ends without a separator", () => {
    const qif = `!Account\nNChecking\nTBank\n^\n!Type:Bank\nD01/15/2026\nT-100.00\nPStore\nSFood\n$-100.00\n`;
    const result = parseQifFull(qif, "MM/DD/YYYY");
    const tx = result.accountBlocks[0].transactions[0];
    expect(tx.splits).toHaveLength(1);
    expect(tx.splits[0].category).toBe("Food");
  });

  it("saves the previous category when a new N arrives without a separator", () => {
    const qif = `!Type:Cat\nNFood\nE\nNUtilities\nE\n^\n!Account\nNChecking\nTBank\n^\n!Type:Bank\nD01/15/2026\nT-50.00\n^\n`;
    const result = parseQifFull(qif, "MM/DD/YYYY");
    expect(result.categoryDefs.map((c) => c.name)).toEqual([
      "Food",
      "Utilities",
    ]);
  });

  it("saves the previous tag when a new N arrives without a separator", () => {
    const qif = `!Type:Tag\nNVacation\nDTravel\nNBusiness\n^\n!Account\nNChecking\nTBank\n^\n!Type:Bank\nD01/15/2026\nT-50.00\n^\n`;
    const result = parseQifFull(qif, "MM/DD/YYYY");
    expect(result.tagDefs.map((t) => t.name)).toEqual(["Vacation", "Business"]);
  });
});

describe("parseQifFull - Quicken for Mac transfer files (.qmtf)", () => {
  it("reads a bare-CR multi-account export and keeps every category level", () => {
    const qif = [
      "!Type:Cat",
      "NHousing:Mortgage:Interest",
      "E",
      "^",
      "!Account",
      "NChecking",
      "TBank",
      "^",
      "!Type:Bank",
      "D3/ 1'26",
      "T-812.40",
      "PFirst Bank",
      "LHousing:Mortgage:Interest",
      "^",
      "",
    ].join("\r");

    expect(isMultiAccountQif(qif)).toBe(true);
    const result = parseQifFull(qif);
    expect(result.categoryDefs.map((d: { name: string }) => d.name)).toEqual([
      "Housing:Mortgage:Interest",
    ]);
    expect(result.accountBlocks).toHaveLength(1);
    expect(result.accountBlocks[0].accountName).toBe("Checking");
    expect(result.accountBlocks[0].categories).toEqual([
      "Housing:Mortgage:Interest",
    ]);
    expect(result.accountBlocks[0].transactions[0]).toMatchObject({
      date: "2026-03-01",
      amount: -812.4,
    });
  });
});

describe("unreadable amounts", () => {
  const record = (...fields: string[]) => [...fields, "^"].join("\n");
  const bank = (...records: string[]) => ["!Type:Bank", ...records].join("\n");

  it.each([
    ["Tabc", "abc"],
    ["T", ""],
    ["T1,2,3.4.5", "1,2,3.4.5"],
  ])("reports %s by its line and does not import it", (tLine, raw) => {
    const result = parseQif(
      bank(
        record("D01/02/2026", "T10.00", "PGood"),
        record("D01/03/2026", tLine, "PBad"),
      ),
    );
    expect(result.transactions).toHaveLength(1);
    expect(result.unreadableAmountRows).toEqual([
      { rowNumber: 6, rawAmount: raw, date: "2026-01-03", payee: "Bad" },
    ]);
  });

  it("reports a bad U amount and a bad split amount", () => {
    const result = parseQif(
      bank(
        record("D01/02/2026", "Uxyz"),
        record("D01/03/2026", "T-5.00", "SFood", "$oops", "SFuel", "$-5.00"),
      ),
    );
    expect(result.transactions).toHaveLength(0);
    expect(result.unreadableAmountRows?.map((r) => r.rowNumber)).toEqual([
      2, 5,
    ]);
  });

  it("reports a bad price and a bad commission in an investment record", () => {
    const result = parseQif(
      [
        "!Type:Invst",
        record("D01/02/2026", "NBuy", "YACME", "Ixyz", "Q1", "T10.00"),
        record("D01/03/2026", "NBuy", "YACME", "I10", "Q1", "Oabc", "T10.00"),
      ].join("\n"),
    );
    expect(result.transactions).toHaveLength(0);
    expect(result.unreadableAmountRows).toHaveLength(2);
  });

  it("reports an unreadable amount in the multi-account parser", () => {
    const result = parseQifFull(
      [
        "!Account",
        "NChecking",
        "TBank",
        "^",
        bank(
          record("D01/02/2026", "T10.00"),
          record("D01/03/2026", "T1,2,3.4.5"),
        ),
      ].join("\n"),
    );
    const block = result.accountBlocks[0];
    expect(block.transactions).toHaveLength(1);
    expect(block.unreadableAmountRows).toMatchObject([
      { rowNumber: 9, rawAmount: "1,2,3.4.5", date: "2026-01-03" },
    ]);
  });

  describe("names of a dropped record, T and U, account limit", () => {
    const rec = (...f: string[]) => [...f, "^"].join("\n");

    it("keeps the category, transfer and security of a dropped record out of the lists", () => {
      const dropped = rec(
        "D01/02/2026",
        "Tabc",
        "NBuy",
        "YGHOST",
        "LFood:Snacks",
      );
      const droppedTransfer = rec("D01/02/2026", "Tabc", "L[Ghost Acct]");
      const kept = rec("D01/03/2026", "T5", "LFood:Meals");
      const single = parseQif(
        ["!Type:Bank", dropped, droppedTransfer, kept].join("\n"),
      );
      expect(single.categories).toEqual(["Food:Meals"]);
      expect(single.transferAccounts).toEqual([]);
      expect(single.securities).toEqual([]);
      const full = parseQifFull(
        [
          "!Account",
          "NAcct",
          "TBank",
          "^",
          "!Type:Bank",
          dropped,
          droppedTransfer,
          kept,
        ].join("\n"),
      );
      expect(full.accountBlocks[0].categories).toEqual(["Food:Meals"]);
      expect(full.accountBlocks[0].transferAccounts).toEqual([]);
      expect(full.accountBlocks[0].securities).toEqual([]);
    });

    it.each([
      [["T-45.00", "U"]],
      [["T-45.00", "Uxyz"]],
      [["Tabc", "U-45.00"]],
      [["U", "T-45.00"]],
    ])("treats T and U as one amount: %j reads -45", (lines) => {
      const body = ["D01/02/2026", ...lines];
      const single = parseQif(["!Type:Bank", rec(...body)].join("\n"));
      expect(single.unreadableAmountRows).toBeUndefined();
      expect(single.transactions[0].amount).toBe(-45);
      const full = parseQifFull(
        ["!Account", "NAcct", "TBank", "^", "!Type:Bank", rec(...body)].join(
          "\n",
        ),
      );
      expect(full.accountBlocks[0].unreadableAmountRows).toBeUndefined();
      expect(full.accountBlocks[0].transactions[0].amount).toBe(-45);
    });

    it("still reports a record whose T and U both fail", () => {
      const result = parseQif(
        ["!Type:Bank", rec("D01/02/2026", "Tabc", "Uxyz")].join("\n"),
      );
      expect(result.unreadableAmountRows).toHaveLength(1);
    });

    it.each([
      ["5000.00 CAD", 5000],
      ["1,000,000 CAD", 1000000],
      ["1.000.000 EUR", 1000000],
      ["Fr. 5000", 5000],
      ["Rs. 5000", 5000],
      ["S/. 5000", 5000],
      ["5000 (2 cards)", 5000],
      ["1,000,000 (CAD)", 1000000],
      ["1,000,000 kr.", 1000000],
      ["1,000,000 Canadian", 1000000],
      ["1.000.000 Euros", 1000000],
    ])(
      "reads an account credit limit with a currency code after it: %s",
      (limit, expected) => {
        const full = parseQifFull(
          [
            "!Account",
            "NCard",
            "TCCard",
            `L${limit}`,
            "^",
            "!Type:CCard",
            rec("D01/02/2026", "T-5"),
          ].join("\n"),
        );
        expect(full.accountBlocks[0].creditLimit).toBe(expected);
      },
    );
  });

  describe("blank T and unreadable Q", () => {
    const invst = (...fields: string[]) =>
      ["!Type:Invst", ...fields, "^"].join("\n");
    const multi = (type: string, ...fields: string[]) =>
      [
        "!Account",
        "NAcct",
        `T${type}`,
        "^",
        `!Type:${type}`,
        ...fields,
        "^",
      ].join("\n");

    it("reads a blank T on an investment record as 0, in both parsers", () => {
      const fields = ["D01/02/2026", "NStkSplit", "YACME", "Q20", "T"];
      const single = parseQif(invst(...fields));
      expect(single.unreadableAmountRows).toBeUndefined();
      expect(single.transactions[0].amount).toBe(0);
      const full = parseQifFull(multi("Invst", ...fields));
      expect(full.accountBlocks[0].unreadableAmountRows).toBeUndefined();
      expect(full.accountBlocks[0].transactions[0].amount).toBe(0);
    });

    it("still reports a blank T on a cash record, in both parsers", () => {
      const fields = ["D01/02/2026", "N1001", "T"];
      expect(
        parseQif(["!Type:Bank", ...fields, "^"].join("\n"))
          .unreadableAmountRows,
      ).toHaveLength(1);
      expect(
        parseQifFull(multi("Bank", ...fields)).accountBlocks[0]
          .unreadableAmountRows,
      ).toHaveLength(1);
    });

    it("reports a Q that is not a quantity, in both parsers", () => {
      const fields = ["D01/02/2026", "NBuy", "YACME", "Qlots", "T10.00"];
      const single = parseQif(invst(...fields));
      expect(single.transactions).toHaveLength(0);
      expect(single.unreadableAmountRows?.[0].rawAmount).toBe("lots");
      const full = parseQifFull(multi("Invst", ...fields));
      expect(full.accountBlocks[0].transactions).toHaveLength(0);
      expect(full.accountBlocks[0].unreadableAmountRows).toHaveLength(1);
    });

    it("reports a StkSplit ratio that is no number and keeps a blank Q", () => {
      const bad = parseQif(invst("D01/02/2026", "NStkSplit", "Qabc"));
      expect(bad.unreadableAmountRows).toHaveLength(1);
      const blank = parseQif(invst("D01/02/2026", "NBuy", "YACME", "Q", "T5"));
      expect(blank.unreadableAmountRows).toBeUndefined();
      expect(blank.transactions[0].quantity).toBe(0);
    });
  });

  it.each([
    ["T-1 000,00 zł", -1000],
    ["T-500₽", -500],
    ["T100 kr", 100],
    ["T12.34 CAD", 12.34],
    ["T1 250,00 Kč", 1250],
    ["T₹500", 500],
    ["T¥1,000", 1000],
    ["TPLN -5.5", -5.5],
  ])("reads a currency marker beside the number: %s", (tLine, amount) => {
    const result = parseQif(
      ["!Type:Bank", "D01/02/2026", tLine, "^"].join("\n"),
    );
    expect(result.unreadableAmountRows).toBeUndefined();
    expect(result.transactions[0].amount).toBe(amount);
  });

  it.each(["Tabc", "T1,2,3.4.5", "T12abc34", "T12.34-", "T(12.34)"])(
    "still reports %s",
    (tLine) => {
      const result = parseQif(
        ["!Type:Bank", "D01/02/2026", tLine, "^"].join("\n"),
      );
      expect(result.transactions).toHaveLength(0);
      expect(result.unreadableAmountRows).toHaveLength(1);
    },
  );

  it("flags a dropped transfer record for the importer", () => {
    const result = parseQif(
      [
        "!Type:Bank",
        "D01/02/2026",
        "Tabc",
        "L[Savings]",
        "^",
        "D01/03/2026",
        "Txyz",
        "LFood",
        "^",
      ].join("\n"),
    );
    expect(result.unreadableAmountRows?.map((r) => r.isTransfer)).toEqual([
      true,
      undefined,
    ]);
  });

  it.each([
    ["T1,234.56", 1234.56],
    ["T-1234.5", -1234.5],
    ["T0.00", 0],
    ["T1.234,56", 1234.56],
    ["T-18,36", -18.36],
    ["T$ 12.50", 12.5],
  ])("still reads %s", (tLine, amount) => {
    const result = parseQif(bank(record("D01/02/2026", tLine)));
    expect(result.unreadableAmountRows).toBeUndefined();
    expect(result.transactions[0].amount).toBe(amount);
  });
});

describe("unreadable dates", () => {
  const record = (...fields: string[]) => [...fields, "^"].join("\n");
  const bank = (...records: string[]) => ["!Type:Bank", ...records].join("\n");

  it.each([
    ["D13/45/2026", "13/45/2026"],
    ["D02/30/2026", "02/30/2026"],
    ["Dgarbage", "garbage"],
    ["D", ""],
  ])("reports %s by its line and does not import it", (dLine, raw) => {
    const result = parseQif(
      bank(
        record("D01/02/2026", "T10.00", "PGood"),
        record(dLine, "T-5.00", "PBad"),
      ),
    );
    expect(result.transactions).toHaveLength(1);
    expect(result.transactions[0].date).toBe("2026-01-02");
    expect(result.unreadableDateRows).toEqual([
      { rowNumber: 6, rawDate: raw, amount: -5, payee: "Bad" },
    ]);
  });

  it("reports a record at the end of the file with no closing caret", () => {
    const result = parseQif(
      [bank(record("D01/02/2026", "T1.00")), "D31/02/2026", "T2.00"].join("\n"),
    );
    expect(result.transactions).toHaveLength(1);
    expect(result.unreadableDateRows).toHaveLength(1);
  });

  it("reads a day above 12 under the format the file's other dates show", () => {
    const result = parseQif(
      bank(record("D25/12/2026", "T1.00"), record("D01/02/2026", "T1.00")),
    );
    expect(result.unreadableDateRows).toBeUndefined();
    expect(result.transactions.map((t) => t.date)).toEqual([
      "2026-12-25",
      "2026-02-01",
    ]);
  });

  it("reads a dotted DD.MM.YYYY date once the file's order is DD/MM", () => {
    const result = parseQif(
      bank(record("D25.12.2023", "T1.00"), record("D05.01.2024", "T2.00")),
    );
    expect(result.unreadableDateRows).toBeUndefined();
    expect(result.detectedDateFormat).toBe("DD/MM/YYYY");
    expect(result.transactions.map((t) => t.date)).toEqual([
      "2023-12-25",
      "2024-01-05",
    ]);
  });

  it("reads a compact YYYYMMDD date", () => {
    const result = parseQif(bank(record("D20240105", "T1.00")));
    expect(result.unreadableDateRows).toBeUndefined();
    expect(result.transactions[0].date).toBe("2024-01-05");
  });

  it("reports a three-digit year instead of building a malformed date", () => {
    const result = parseQif(bank(record("D1/5/024", "T1.00")));
    expect(result.transactions).toHaveLength(0);
    expect(result.unreadableDateRows?.[0].rawDate).toBe("1/5/024");
  });

  it("does not let a date no order can read set the file's order", () => {
    const result = parseQif(
      bank(record("D13/45/2026", "T1.00"), record("D01/02/2026", "T1.00")),
    );
    expect(result.detectedDateFormat).toBe("MM/DD/YYYY");
    expect(result.transactions[0].date).toBe("2026-01-02");
    expect(result.unreadableDateRows).toHaveLength(1);
  });

  it.each([
    ["January 15, 2026", "2026-01-15"],
    ["15 Jan 2026", "2026-01-15"],
    ["Jan 15 2026", "2026-01-15"],
    ["SEPTEMBER 3, 2026", "2026-09-03"],
  ])("reads the English month name in %s", (raw, expected) => {
    const result = parseQif(bank(record(`D${raw}`, "T1.00")));
    expect(result.unreadableDateRows).toBeUndefined();
    expect(result.transactions[0].date).toBe(expected);
  });

  it.each([
    ["15-Jan-2026", "2026-01-15"],
    ["15-JAN-26", "2026-01-15"],
    ["Jan-15-2026", "2026-01-15"],
    ["2026-Jan-15", "2026-01-15"],
    ["Jan 15, 26", "2026-01-15"],
    ["Jan 15, 99", "1999-01-15"],
    ["Sept 15, 2026", "2026-09-15"],
  ])("reads %s as PostgreSQL did", (raw, expected) => {
    const result = parseQif(bank(record(`D${raw}`, "T1.00")));
    expect(result.unreadableDateRows).toBeUndefined();
    expect(result.transactions[0].date).toBe(expected);
  });

  it("flags a transfer record with an unreadable date", () => {
    const result = parseQif(
      bank(record("Dgarbage", "T-5.00", "L[Savings]", "PMove")),
    );
    expect(result.unreadableDateRows?.[0].isTransfer).toBe(true);
    const plain = parseQif(bank(record("Dgarbage", "T-5.00", "LFood")));
    expect(plain.unreadableDateRows?.[0].isTransfer).toBeUndefined();
  });

  it("takes sample dates only from dates that were read", () => {
    const result = parseQif(
      bank(record("Dgarbage", "T1.00"), record("D01/02/2026", "T1.00")),
    );
    expect(result.sampleDates).toEqual(["01/02/2026"]);
  });

  it("says whether the dates prove the format", () => {
    const conclusive = (...d: string[]) =>
      parseQif(bank(...d.map((x) => record(`D${x}`, "T1.00"))))
        .dateFormatConclusive;
    expect(conclusive("25/12/2026")).toBe(true);
    expect(conclusive("2026-01-02")).toBe(true);
    expect(conclusive("01/02/2026", "03/04/2026")).toBe(false);
    expect(conclusive("13/45/2026", "01/02/2026")).toBe(false);
  });

  it.each(["Janu 15, 2026", "Foo 15, 2026", "February 30, 2026"])(
    "reports %s",
    (raw) => {
      const result = parseQif(bank(record(`D${raw}`, "T1.00")));
      expect(result.transactions).toHaveLength(0);
      expect(result.unreadableDateRows).toHaveLength(1);
    },
  );

  it("reports year 0000", () => {
    const result = parseQif(bank(record("D01/01/0000", "T1.00")));
    expect(result.unreadableDateRows).toHaveLength(1);
  });

  it("carries the amount text when the amount cannot be read either", () => {
    const result = parseQif(bank(record("Dgarbage", "Tabc", "PBad")));
    expect(result.unreadableAmountRows).toBeUndefined();
    expect(result.unreadableDateRows).toEqual([
      {
        rowNumber: 2,
        rawDate: "garbage",
        amount: 0,
        rawAmount: "abc",
        payee: "Bad",
      },
    ]);
  });

  it("reports a bad date in a multi-account block", () => {
    const full = parseQifFull(
      [
        "!Account",
        "NChecking",
        "TBank",
        "^",
        "!Type:Bank",
        record("D01/02/2026", "T1.00"),
        record("D13/45/2026", "T2.00", "PBad"),
      ].join("\n"),
      "MM/DD/YYYY",
    );
    expect(full.accountBlocks[0].transactions).toHaveLength(1);
    expect(full.accountBlocks[0].unreadableDateRows).toMatchObject([
      { rawDate: "13/45/2026", payee: "Bad" },
    ]);
  });
});

import { parseOfxStatements, summarizeOfxFile } from "./ofx-parser";
import { maskAccountNumber, splitOfxStatements } from "./ofx-statements";

interface Statement {
  account?: string;
  bank?: string;
  type?: string;
  currency?: string;
  rows?: string[];
  close?: boolean;
}

const row = (fitId: string, amount = "-1.00", extra = "") =>
  `<STMTTRN><TRNTYPE>DEBIT<DTPOSTED>20260105<TRNAMT>${amount}<FITID>${fitId}<NAME>Shop${extra}</STMTTRN>`;
const bank = ({
  account = "111222333",
  bank: bankId = "021000021",
  type = "CHECKING",
  currency = "CAD",
  rows = [row("1")],
  close = true,
}: Statement = {}) =>
  `<STMTTRNRS><STMTRS>${currency && `<CURDEF>${currency}`}<BANKACCTFROM>${bankId && `<BANKID>${bankId}`}${account && `<ACCTID>${account}`}${type && `<ACCTTYPE>${type}`}</BANKACCTFROM><BANKTRANLIST>${rows.join("")}</BANKTRANLIST>${close ? "</STMTRS></STMTTRNRS>" : ""}`;
const card = (account: string, rows = [row("1")]) =>
  `<CCSTMTTRNRS><CCSTMTRS><CURDEF>CAD<CCACCTFROM><ACCTID>${account}</CCACCTFROM><BANKTRANLIST>${rows.join("")}</BANKTRANLIST></CCSTMTRS></CCSTMTTRNRS>`;
const signOn = (org = "First Bank", fid = "42") =>
  `<SIGNONMSGSRSV1><SONRS><FI><ORG>${org}<FID>${fid}</FI></SONRS></SIGNONMSGSRSV1>`;
const file = (body: string, header = signOn()) =>
  `OFXHEADER:100\n<OFX>${header}<BANKMSGSRSV1>${body}</BANKMSGSRSV1></OFX>`;

const identityOf = (content: string) =>
  splitOfxStatements(content).statements[0].source.identity;

describe("OFX statements", () => {
  it("reads each account's statement on its own, with its currency and type", () => {
    const { statements } = parseOfxStatements(
      file(
        bank({ rows: [row("1", "-1.00"), row("2", "-2.00")] }) +
          bank({ account: "999", type: "SAVINGS", currency: "usd" }) +
          card("4111111111111111", [row("9", "-9.00")]),
      ),
    );

    expect(
      statements.map(({ source, result }) => [
        source.accountNumber,
        source.currencyCode,
        result.accountType,
        result.transactions.map((tx) => tx.amount),
      ]),
    ).toEqual([
      ["111222333", "CAD", "CHEQUING", [-1, -2]],
      ["999", "USD", "SAVINGS", [-1]],
      ["4111111111111111", "CAD", "CREDIT_CARD", [-9]],
    ]);
    expect(statements[0].source.institution).toBe("First Bank");
  });

  it("keeps a FITID two accounts both use, since it is unique per account", () => {
    const { statements } = parseOfxStatements(
      file(bank({ account: "1234" }) + bank({ account: "5678" })),
    );
    expect(
      statements.map(({ result }) => result.transactions[0].fitId),
    ).toEqual(["1", "1"]);
  });

  it("does not let a missing closing tag put one account's rows in another's, or drop one", () => {
    const { statements } = parseOfxStatements(
      file(
        bank({ account: "1234", rows: [row("1")], close: false }) +
          bank({ account: "5678", rows: [row("2"), row("3")] }),
      ),
    );
    expect(
      statements.map(({ result }) => result.transactions.map((tx) => tx.fitId)),
    ).toEqual([["1"], ["2", "3"]]);
  });

  it("reads the source from the statement, never from a row naming its counterpart", () => {
    const counterpart =
      "<BANKACCTTO><BANKID>7<ACCTID>777<ACCTTYPE>SAVINGS</BANKACCTTO>";
    const [{ source, result }] = parseOfxStatements(
      file(
        bank({
          account: "",
          bank: "",
          type: "",
          currency: "",
          rows: [row("1", "-1.00", counterpart)],
        }),
      ),
    ).statements;
    expect(source).toMatchObject({
      accountNumber: null,
      currencyCode: null,
      identity: null,
    });
    expect(result.accountType).toBe("CHEQUING");
  });

  it.each(["0000", "XXXX", "****-****", " "])(
    "takes %p for no account number",
    (account) => {
      expect(identityOf(file(bank({ account })))).toBeNull();
    },
  );

  it.each(["", "12", "DOLLARS"])("takes %p for no currency", (currency) => {
    expect(
      splitOfxStatements(file(bank({ currency }))).statements[0].source
        .currencyCode,
    ).toBeNull();
  });

  describe("the identity of an account", () => {
    it("is the same however two downloads space or case it", () => {
      expect(
        identityOf(file(bank({ account: "ab 12 34", type: "Checking" }))),
      ).toEqual(identityOf(file(bank({ account: "AB1234" }))));
    });

    it.each([
      ["the bank", { bank: "7" }],
      ["the account number", { account: "111222334" }],
      [
        "the account type, which one member number may span",
        { type: "SAVINGS" },
      ],
      ["the currency, which one account number may span", { currency: "USD" }],
    ])("differs by %s", (_what, change) => {
      expect(identityOf(file(bank(change)))).not.toEqual(
        identityOf(file(bank())),
      );
    });

    it("tells two issuers' cards masked to the same digits apart", () => {
      const one = identityOf(file(card("XXXX1234"), signOn("One", "1")));
      expect(one).not.toBeNull();
      expect(one).not.toEqual(
        identityOf(file(card("XXXX1234"), signOn("Two", "2"))),
      );
    });

    it("does not follow the bank's name where the file has a bank number", () => {
      expect(identityOf(file(bank(), signOn("Renamed", "43")))).toEqual(
        identityOf(file(bank())),
      );
    });
  });

  it("reads an investment statement's cash rows as a statement of their own", () => {
    const investment = (account: string, rows: string) =>
      `<INVSTMTRS><CURDEF>USD<INVACCTFROM><BROKERID>broker.example<ACCTID>${account}</INVACCTFROM><INVTRANLIST><BUYSTOCK><UNITS>5</BUYSTOCK>${rows}</INVTRANLIST></INVSTMTRS>`;
    const cash = `<INVBANKTRAN>${row("i1", "50.00")}</INVBANKTRAN>`;
    const parsed = parseOfxStatements(
      file(bank() + investment("77001234", cash) + investment("77005678", "")),
    );

    // The one with trades alone is left out, and counted.
    expect(parsed.investmentStatements).toBe(1);
    expect(parsed.statements).toHaveLength(2);
    expect(parsed.statements[1].source).toMatchObject({
      kind: "investment",
      accountNumber: "77001234",
      currencyCode: "USD",
    });
    expect(parsed.statements[1].source.identity).toContain("BROKER.EXAMPLE");
    expect(
      parsed.statements[1].result.transactions.map((tx) => tx.amount),
    ).toEqual([50]);

    const alone = parseOfxStatements(file(investment("77005678", "")));
    expect(alone.investmentStatements).toBe(1);
    expect(alone.statements[0].result.transactions).toHaveLength(0);
  });

  it.each(["XXXXXXXXXXXX1234", "************1234", "4111xxxxxxxx1234"])(
    "does not identify the masked number %s without a bank, and still shows its end",
    (masked) => {
      const read = (header: string) =>
        splitOfxStatements(file(card(masked), header)).statements[0].source;
      expect(read("").identity).toBeNull();
      expect(maskAccountNumber(read("").accountNumber)).toBe("**** 1234");
      // The bank's id or its name tells one issuer's 1234 from another's.
      expect(read("<FI><FID>42</FI>").identity).not.toBeNull();
      expect(read("<FI><ORG>First Bank</FI>").identity).not.toEqual(
        read("<FI><ORG>Second Bank</FI>").identity,
      );
    },
  );

  it("identifies a whole number without a bank", () => {
    const [{ source }] = splitOfxStatements(
      file(card("4111111111111234"), ""),
    ).statements;
    expect(source.identity).not.toBeNull();
  });

  it("shows the end of an account number, and never more than half of it", () => {
    expect(maskAccountNumber("000111222333")).toBe("**** 2333");
    expect(maskAccountNumber("1234 567")).toBe("**** 567");
    expect(maskAccountNumber("7654")).toBe("**** 54");
    expect(maskAccountNumber("7")).toBe("****");
    expect(maskAccountNumber(null)).toBeNull();
  });

  it("reads the bank of a file once, however many statements it has", () => {
    // Scanned per statement, a long header times many statements is hours.
    const content = `<OFX>${"<A>".repeat(200_000)}${"<STMTRS>".repeat(50_000)}`;
    const match = jest.spyOn(String.prototype, "match");
    try {
      expect(splitOfxStatements(content).statements).toHaveLength(50_000);
      const headerScans = match.mock.contexts.filter(
        (text) => String(text).length > 100_000,
      );
      expect(headerScans).toHaveLength(2);
    } finally {
      match.mockRestore();
    }
  });

  it("reads a file with no statement tag as one statement", () => {
    const parsed = parseOfxStatements(
      `<OFX><CREDITCARDMSGSRSV1>${row("1")}</CREDITCARDMSGSRSV1></OFX>`,
    );
    expect(parsed.statements).toHaveLength(1);
    expect(parsed.statements[0].result).toMatchObject({
      accountType: "CREDIT_CARD",
      transactions: [expect.objectContaining({ fitId: "1" })],
    });
  });

  it("numbers unreadable rows through the whole file, and sums the file up", () => {
    const parsed = parseOfxStatements(
      file(
        bank({ rows: [row("1"), row("2", "abc")] }) +
          bank({ account: "5678", rows: [row("3", "xyz"), row("4")] }),
      ),
    );
    expect(
      parsed.statements.map(({ result }) =>
        result.unreadableAmountRows?.map((r) => r.rowNumber),
      ),
    ).toEqual([[2], [3]]);
    const summary = summarizeOfxFile(parsed);
    expect(summary.transactions).toHaveLength(2);
    expect(summary.unreadableAmountRows?.map((r) => r.rowNumber)).toEqual([
      2, 3,
    ]);
    expect(summary.unreadableDateRows).toBeUndefined();
  });
});

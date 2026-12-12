import {
  moneyTaxCatalogueFor,
  moneyTaxForms,
  moneyTaxLines,
} from "./money-tax-lines";

describe("Money tax-line catalogues", () => {
  it("holds every refnum of tax.tbl and taxCDN.tbl", () => {
    const resolvable = (lcid: number): number[] => {
      const catalogue = moneyTaxCatalogueFor(lcid);
      return Array.from({ length: 1000 }, (_, refnum) => refnum).filter(
        (refnum) =>
          catalogue?.line(refnum) !== undefined ||
          catalogue?.formByRefnum(refnum) !== undefined,
      );
    };
    const us = resolvable(1033);
    const both = resolvable(4105);
    const ca = both.filter((refnum) => !us.includes(refnum));

    expect(us).toHaveLength(428);
    expect([us[0], us[us.length - 1]]).toEqual([256, 685]);
    expect(ca).toHaveLength(89);
    expect([ca[0], ca[ca.length - 1]]).toEqual([701, 795]);
    expect(moneyTaxLines("US")).toHaveLength(392);
    expect(moneyTaxLines("CA")).toHaveLength(84);
    expect(
      moneyTaxLines("CA").filter((line) =>
        moneyTaxLines("US").some((us) => us.refnum === line.refnum),
      ),
    ).toEqual([]);
  });

  it("reads a US line with its form, line number, sign and copies", () => {
    expect(moneyTaxCatalogueFor(1033)?.line(460)).toEqual({
      refnum: 460,
      edition: "US",
      formName: "W-2",
      lineNumber: "1",
      name: "Wages, tips and other compensation",
      sign: "I",
      allowsCopies: true,
      externalRef: "TXF:460",
    });
    expect(moneyTaxCatalogueFor(1033)?.line(461)?.sign).toBe("E");
  });

  it("names lines in plain words of the public form, not Money's abbreviations", () => {
    expect(moneyTaxCatalogueFor(1033)?.line(484)?.name).toBe(
      "Medical and dental expenses",
    );
    expect(moneyTaxCatalogueFor(1033)?.line(507)?.name).toBe(
      "Federal income tax withheld, spouse",
    );
    expect(moneyTaxCatalogueFor(4105)?.line(706)?.name).toBe(
      "CPP or QPP benefits",
    );
    // Two refnums on one form line stay distinguishable.
    expect(moneyTaxCatalogueFor(1033)?.line(476)?.name).toBe(
      "Pension distributions, taxable",
    );
    expect(moneyTaxCatalogueFor(1033)?.line(478)?.name).toBe(
      "IRA distributions, taxable",
    );

    // A word cut short with a period ("hosp.", "ben.") is Money's caption style.
    const abbreviated = /[A-Za-z]\.(?=[\s,/)-]|$)/;
    const offenders = [...moneyTaxLines("US"), ...moneyTaxLines("CA")]
      .filter(
        ({ name }) =>
          name.length === 0 ||
          name.length > 80 ||
          name !== name.trim() ||
          name.endsWith(".") ||
          abbreviated.test(name),
      )
      .map(({ refnum, name }) => `${refnum} ${name}`);
    expect(offenders).toEqual([]);
  });

  it("files a line under the header above it, not the form its Line column names", () => {
    // tax.tbl lists dividend income under Schedule B with line `1040:9a`.
    expect(moneyTaxCatalogueFor(1033)?.line(286)).toMatchObject({
      formName: "Schedule B",
      lineNumber: "9a",
    });
  });

  it("keeps the first form of a refnum listed twice", () => {
    expect(moneyTaxCatalogueFor(1033)?.line(674)?.formName).toBe(
      "Schedule K-1 Worksheet",
    );
    expect(moneyTaxCatalogueFor(1033)?.formByRefnum(458)?.name).toBe("W-2");
    expect(moneyTaxCatalogueFor(1033)?.formNamed("W-2 (Spouse)")).toBeDefined();
  });

  it("puts every Canadian line on T1 General with a five-digit line number", () => {
    const catalogue = moneyTaxCatalogueFor(4105);
    expect(catalogue?.line(715)).toMatchObject({
      formName: "T1 General",
      lineNumber: "12700",
      externalRef: "MNY:715",
    });
    expect(moneyTaxForms("CA").map((form) => form.name)).toEqual([
      "T1 General",
    ]);
    expect(
      moneyTaxLines("CA").every(
        (line) => line.lineNumber === null || /^\d{5}$/.test(line.lineNumber),
      ),
    ).toBe(true);
  });

  it("files an old-category refnum under the form its Line column names", () => {
    expect(moneyTaxCatalogueFor(1033)?.line(354)).toMatchObject({
      formName: "Schedule F",
      lineNumber: "33",
    });
  });

  it("chooses the catalogue by the file's locale", () => {
    expect(moneyTaxCatalogueFor(1033)?.editions).toEqual(["US"]);
    expect(moneyTaxCatalogueFor(4105)?.editions).toEqual(["US", "CA"]);
    expect(moneyTaxCatalogueFor(4105)?.line(460)?.edition).toBe("US");
    expect(moneyTaxCatalogueFor(1033)?.line(715)).toBeUndefined();
    // German Money reuses US refnums with other meanings.
    expect(moneyTaxCatalogueFor(3079)).toBeNull();
    expect(moneyTaxCatalogueFor(null)).toBeNull();
  });
});

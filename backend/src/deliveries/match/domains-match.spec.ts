import {
  brandLabel,
  domainsMatch,
  hostOfWebsite,
  normalizeHost,
} from "./domains-match";

describe("domainsMatch", () => {
  it("equal hosts match, ignoring case, a trailing dot and www.", () => {
    expect(domainsMatch("amazon.ca", "amazon.ca")).toBe(true);
    expect(domainsMatch("WWW.Amazon.CA.", "amazon.ca")).toBe(true);
  });

  it("a sub-domain matches its parent, either way round", () => {
    expect(domainsMatch("shipment-tracking.amazon.ca", "amazon.ca")).toBe(true);
    expect(domainsMatch("amazon.ca", "shipment-tracking.amazon.ca")).toBe(true);
  });

  it("equal brand labels match across TLDs", () => {
    expect(domainsMatch("email.bestbuy.com", "bestbuy.ca")).toBe(true);
    expect(domainsMatch("amazon.de", "amazon.com")).toBe(true);
  });

  it("a two-label country suffix is the public suffix (co.uk and friends)", () => {
    expect(domainsMatch("amazon.co.uk", "amazon.com")).toBe(true);
    expect(domainsMatch("orders.shop.com.au", "shop.ca")).toBe(true);
    expect(domainsMatch("rakuten.co.jp", "rakuten.ne.jp")).toBe(true);
    // `co` is not the brand of every .co.uk host.
    expect(domainsMatch("amazon.co.uk", "argos.co.uk")).toBe(false);
  });

  it("refuses a brand label shorter than 3 characters", () => {
    expect(domainsMatch("hp.com", "hp.ca")).toBe(false);
    expect(domainsMatch("x.co.uk", "x.com")).toBe(false);
    // ...but equal hosts still match.
    expect(domainsMatch("hp.com", "hp.com")).toBe(true);
  });

  it("refuses unrelated hosts and a host ending in the same letters", () => {
    expect(domainsMatch("amazon.ca", "bestbuy.ca")).toBe(false);
    expect(domainsMatch("notamazon.ca", "amazon.ca")).toBe(false);
  });

  it("a bare public suffix or nothing matches nothing", () => {
    expect(domainsMatch("com", "amazon.com")).toBe(false);
    expect(domainsMatch("amazon.co.uk", "co.uk")).toBe(false);
    expect(domainsMatch("", "amazon.com")).toBe(false);
    expect(domainsMatch("localhost", "localhost")).toBe(false);
  });
});

describe("brandLabel", () => {
  it.each<[string, string | null]>([
    ["email.bestbuy.com", "bestbuy"],
    ["amazon.co.uk", "amazon"],
    ["shop.ne.jp", "shop"],
    ["example.co", "example"],
    ["co.uk", null],
    ["com", null],
    ["", null],
  ])("%s -> %s", (host, expected) => {
    expect(brandLabel(host)).toBe(expected);
  });
});

describe("normalizeHost", () => {
  it("trims, lower-cases and drops a trailing dot and a leading www.", () => {
    expect(normalizeHost("  WWW.Shop.COM.. ")).toBe("shop.com");
  });
});

describe("hostOfWebsite", () => {
  it.each<[string | null, string | null]>([
    ["https://www.amazon.ca/", "amazon.ca"],
    ["http://shop.example.com:8080/path?q=1", "shop.example.com"],
    ["bestbuy.ca", "bestbuy.ca"],
    ["", null],
    ["   ", null],
    [null, null],
    ["https://", null],
  ])("%s -> %s", (website, expected) => {
    expect(hostOfWebsite(website)).toBe(expected);
  });
});

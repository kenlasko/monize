import { carrierForDomain, KNOWN_CARRIERS } from "./known-carriers";

describe("carrierForDomain", () => {
  it.each<[string, string]>([
    ["ups.com", "UPS"],
    ["email.ups.com", "UPS"],
    ["UPS.COM.", "UPS"],
    ["www.fedex.com", "FedEx"],
    ["dhl.co.uk", "DHL"],
    ["notification.canadapost.ca", "Canada Post"],
    ["purolator.com", "Purolator"],
    ["royalmail.com", "Royal Mail"],
    ["dpd.fr", "DPD"],
    ["gls-group.eu", "GLS"],
    ["laposte.fr", "La Poste"],
    ["colissimo.fr", "Colissimo"],
    ["deutschepost.de", "Deutsche Post"],
    ["postnl.nl", "PostNL"],
    ["post.japanpost.jp", "Japan Post"],
    ["kuronekoyamato.co.jp", "Yamato"],
    ["auspost.com.au", "Australia Post"],
    ["usps.com", "USPS"],
  ])("%s is %s", (domain, label) => {
    expect(carrierForDomain(domain)).toBe(label);
  });

  it("the domain itself decides before a brand shared by two carriers", () => {
    expect(carrierForDomain("post.ch")).toBe("Swiss Post");
    expect(carrierForDomain("news.post.at")).toBe("Austrian Post");
  });

  it.each(["amazon.ca", "bestbuy.com", "upsell.com", "com", "co.uk", ""])(
    "%s is no carrier",
    (domain) => {
      expect(carrierForDomain(domain)).toBeNull();
    },
  );

  it("lists domains in their compared form", () => {
    for (const domain of Object.keys(KNOWN_CARRIERS)) {
      expect(domain).toBe(domain.trim().toLowerCase());
      expect(domain.startsWith("www.")).toBe(false);
    }
  });
});

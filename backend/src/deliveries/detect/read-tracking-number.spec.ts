import {
  normalizeTrackingNumber,
  readTrackingNumber,
  TRACKING_BODY_CHARS,
} from "./read-tracking-number";

describe("readTrackingNumber", () => {
  describe("a labelled value", () => {
    it.each<[string, string, string]>([
      [
        "en",
        "Tracking number: 9400 1000 0000 0000 0000 00",
        "9400100000000000000000",
      ],
      [
        "en",
        "Your tracking no. 7712-3456-7890 Estimated delivery Friday",
        "771234567890",
      ],
      ["en", "Tracking ID\n4PX3001234567CN\nCarrier: 4PX", "4PX3001234567CN"],
      ["en", "Your tracking number is 1234567890.", "1234567890"],
      [
        "de",
        "Ihre Sendungsnummer lautet: 00340434161234567890",
        "00340434161234567890",
      ],
      ["es", "Número de seguimiento: PQ4ABC0123456", "PQ4ABC0123456"],
      ["fr", "Numéro de suivi : 6A12345678901", "6A12345678901"],
      ["hi", "ट्रैकिंग नंबर: 1234567890123", "1234567890123"],
      ["id", "Nomor resi: JP1234567890", "JP1234567890"],
      ["it", "Numero di tracciamento: 1234567890AB", "1234567890AB"],
      ["ja", "お問い合わせ番号：１２３４－５６７８－９０１２", "123456789012"],
      ["ko", "운송장번호 : 123456789012", "123456789012"],
      ["nl", "Track & Trace code: 3SABCD1234567", "3SABCD1234567"],
      [
        "pl",
        "Numer przesyłki: 600123456789012345678901",
        "600123456789012345678901",
      ],
      ["pt", "Código de rastreio: 1234567890BR", "1234567890BR"],
      ["ru", "Трек-номер: 80012345678901", "80012345678901"],
      ["tr", "Kargo takip numarası: 1234567890", "1234567890"],
      ["uk", "Номер ТТН: 20450123456789", "20450123456789"],
      ["vi", "Mã vận đơn: GHN12345678", "GHN12345678"],
      ["zh", "运单号：SF1234567890123", "SF1234567890123"],
    ])("%s: %s", (_language, body, expected) => {
      expect(readTrackingNumber("Your order", body)).toBe(expected);
    });

    it("reads the subject before the body", () => {
      expect(
        readTrackingNumber(
          "Tracking number 1234567890",
          "Tracking number: 9999999999",
        ),
      ).toBe("1234567890");
    });

    it("takes the first labelled value in the text", () => {
      expect(
        readTrackingNumber(
          null,
          "Tracking code: AB12345678 ... tracking number: CD87654321",
        ),
      ).toBe("AB12345678");
    });

    it("skips a label whose value is not a tracking number", () => {
      expect(
        readTrackingNumber(
          null,
          "Tracking number will follow. Tracking number: 12345678",
        ),
      ).toBe("12345678");
    });
  });

  describe("a carrier-shaped token", () => {
    it("UPS: 1Z and 16 letters or digits, in either case", () => {
      expect(
        readTrackingNumber("Your package 1z999aa10123456784 is coming", null),
      ).toBe("1Z999AA10123456784");
      expect(
        readTrackingNumber(
          null,
          "See https://ups.com/track?n=1Z999AA10123456784",
        ),
      ).toBe("1Z999AA10123456784");
    });

    it("UPU S10: two letters, nine digits, two letters, upper case", () => {
      expect(readTrackingNumber("Parcel RR123456789CN", null)).toBe(
        "RR123456789CN",
      );
      expect(readTrackingNumber("parcel rr123456789cn", null)).toBeNull();
    });

    it("a labelled value comes before a token", () => {
      expect(
        readTrackingNumber("Parcel RR123456789CN", "Tracking number: 12345678"),
      ).toBe("12345678");
    });

    it("a token in the subject comes before one in the body", () => {
      expect(
        readTrackingNumber("Parcel RR123456789CN", "1Z999AA10123456784"),
      ).toBe("RR123456789CN");
    });

    it("a token inside a longer word is not one", () => {
      expect(readTrackingNumber("X1Z999AA10123456784", null)).toBeNull();
      expect(readTrackingNumber("ARR123456789CNX", null)).toBeNull();
    });
  });

  describe("what is not a tracking number", () => {
    it.each([
      "Tracking number: 1-800-463-3339",
      "Tracking number: 800 463 3339",
      "Tracking: +1 (800) 463-3339",
      "Questions? Call 1-800-742-5877",
    ])("a phone number: %s", (body) => {
      expect(readTrackingNumber(null, body)).toBeNull();
    });

    it("a value with no digits", () => {
      expect(
        readTrackingNumber(null, "Tracking number: ABCDEFGHIJ"),
      ).toBeNull();
    });

    it("a value too short or too long", () => {
      expect(readTrackingNumber(null, "Tracking number: 1234567")).toBeNull();
      expect(
        readTrackingNumber(null, `Tracking number: ${"1".repeat(41)}`),
      ).toBeNull();
    });

    it("nothing at all", () => {
      expect(readTrackingNumber(null, null)).toBeNull();
      expect(
        readTrackingNumber("Thanks for your order", "See you soon"),
      ).toBeNull();
    });

    it(`a value past the first ${TRACKING_BODY_CHARS} characters of the body`, () => {
      const padding = "x ".repeat(TRACKING_BODY_CHARS / 2);
      expect(
        readTrackingNumber(null, `${padding}Tracking number: 12345678`),
      ).toBeNull();
    });
  });
});

describe("normalizeTrackingNumber", () => {
  it("upper-cases and drops spaces and hyphens", () => {
    expect(normalizeTrackingNumber(" 1z 999-aa1 0123456784 ")).toBe(
      "1Z999AA10123456784",
    );
  });

  it.each(["1234567", "ABCDEFGHIJ", "1234/5678", "1".repeat(41), ""])(
    "refuses %s",
    (raw) => {
      expect(normalizeTrackingNumber(raw)).toBeNull();
    },
  );

  it("accepts the bounds", () => {
    expect(normalizeTrackingNumber("12345678")).toBe("12345678");
    expect(normalizeTrackingNumber("1".repeat(40))).toBe("1".repeat(40));
  });
});

describe("readTrackingNumber: adversarial input stays fast", () => {
  const BOUND_MS = 100;
  const label = "tracking number: ";

  function timed(body: string): number {
    const start = performance.now();
    readTrackingNumber(null, body);
    return performance.now() - start;
  }

  beforeAll(() => {
    readTrackingNumber(null, "warm up the patterns");
  });

  it.each<[string, string]>([
    ["a long digit run then a letter", `${label}${"1".repeat(19_900)}é`],
    ["a long digit run then an ASCII letter", `${label}${"1".repeat(19_900)}z`],
    [
      "long alphanumeric runs split by spaces",
      `${label}${"a1 ".repeat(6_600)}é`,
    ],
    [
      "long runs split by hyphens",
      `${label}${`${"a1".repeat(30)}-`.repeat(320)}é`,
    ],
    [
      "many labels with long values",
      `${`${label}${"9".repeat(60)}é\n`}`.repeat(250),
    ],
    ["a long run of separators", `${label}${" ".repeat(19_900)}é`],
    ["a long run of brackets in a subject", "[".repeat(20_000)],
  ])("%s", (_name, body) => {
    expect(body.length).toBeLessThanOrEqual(TRACKING_BODY_CHARS + 100);
    expect(timed(body)).toBeLessThan(BOUND_MS);
  });

  it("still reads a value after a long ordinary text", () => {
    expect(
      readTrackingNumber(
        null,
        `${"hello world ".repeat(1_000)}${label}1Z 999 AA1 0123 4567 84`,
      ),
    ).toBe("1Z999AA10123456784");
  });

  it("refuses a value longer than the bound and a group without a digit", () => {
    expect(readTrackingNumber(null, `${label}${"1".repeat(41)}`)).toBeNull();
    expect(readTrackingNumber(null, `${label}abc 12345678`)).toBeNull();
    expect(readTrackingNumber(null, `${label}12345678 abc 99`)).toBe(
      "12345678",
    );
  });
});

import { ExactDecimal } from "./exact-decimal";
import { fractionalPower, integerRoot, ROOT_DECIMALS } from "./exact-root";

const dec = (text: string) => ExactDecimal.parse(text);

describe("integerRoot", () => {
  it("is the floor of the root", () => {
    expect(integerRoot(0n, 6n)).toBe(0n);
    expect(integerRoot(1n, 6n)).toBe(1n);
    expect(integerRoot(27n, 3n)).toBe(3n);
    expect(integerRoot(26n, 3n)).toBe(2n);
    expect(integerRoot(28n, 3n)).toBe(3n);
    expect(integerRoot(63n, 6n)).toBe(1n);
    expect(integerRoot(64n, 6n)).toBe(2n);
    expect(integerRoot(12345n, 1n)).toBe(12345n);
  });

  it("holds for a large value on both sides of a perfect power", () => {
    const root = 123456789012345678901234567890n;
    expect(integerRoot(root ** 6n, 6n)).toBe(root);
    expect(integerRoot(root ** 6n - 1n, 6n)).toBe(root - 1n);
    expect(integerRoot(root ** 6n + 1n, 6n)).toBe(root);
  });

  it("refuses a negative value and a degree below one", () => {
    expect(() => integerRoot(-1n, 2n)).toThrow(RangeError);
    expect(() => integerRoot(4n, 0n)).toThrow(RangeError);
  });
});

describe("fractionalPower", () => {
  it("is exact for a whole exponent", () => {
    expect(fractionalPower(dec("1.0228"), 0, 6).cmp(ExactDecimal.ONE)).toBe(0);
    expect(fractionalPower(dec("1.0228"), 6, 6).cmp(dec("1.0228"))).toBe(0);
    expect(fractionalPower(dec("1.1"), 12, 6).cmp(dec("1.21"))).toBe(0);
  });

  it("finds a root that is a decimal exactly", () => {
    expect(fractionalPower(dec("1.21"), 1, 2).cmp(dec("1.1"))).toBe(0);
    expect(fractionalPower(dec("64"), 1, 6).cmp(dec("2"))).toBe(0);
    expect(fractionalPower(dec("64"), 5, 6).cmp(dec("32"))).toBe(0);
  });

  it("truncates an irrational root: its power brackets the exact value", () => {
    const base = dec("1.0228");
    const root = fractionalPower(base, 2, 6);
    const step = ExactDecimal.of(1n, 10n ** BigInt(ROOT_DECIMALS));
    const cube = (v: ExactDecimal) => v.mul(v).mul(v);
    // root = (1.0228 ^ 2) ^ (1/6) = 1.0228 ^ (1/3)
    expect(cube(root).cmp(base)).toBe(-1);
    expect(cube(root.add(step)).cmp(base)).toBe(1);
    expect(root.toFixed(9)).toBe("1.007542961");
  });

  it("refuses a base that is not positive and an invalid exponent", () => {
    expect(() => fractionalPower(dec("0"), 1, 6)).toThrow(RangeError);
    expect(() => fractionalPower(dec("-1.5"), 1, 6)).toThrow(RangeError);
    expect(() => fractionalPower(dec("2"), -1, 6)).toThrow(RangeError);
    expect(() => fractionalPower(dec("2"), 1, 0)).toThrow(RangeError);
    expect(() => fractionalPower(dec("2"), 1.5, 6)).toThrow(RangeError);
  });
});

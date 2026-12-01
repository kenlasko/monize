import "reflect-metadata";
import { validate } from "class-validator";
import { plainToInstance } from "class-transformer";
import { CreateScheduledTransactionDto } from "./create-scheduled-transaction.dto";
import { UpdateScheduledTransactionDto } from "./update-scheduled-transaction.dto";

async function paymentWebsiteErrors(
  cls: new () => object,
  value: unknown,
): Promise<string[]> {
  const errors = await validate(
    plainToInstance(cls, { paymentWebsite: value }),
  );
  return errors
    .filter((e) => e.property === "paymentWebsite")
    .flatMap((e) => Object.keys(e.constraints ?? {}));
}

/**
 * Issue #2647: the site a bill is paid on. Same contract as a payee's website:
 * a bare domain or a full http(s) address passes, "" and null clear it, and
 * any other scheme is refused because the post dialog renders it as a link.
 */
describe.each([
  ["CreateScheduledTransactionDto", CreateScheduledTransactionDto],
  ["UpdateScheduledTransactionDto", UpdateScheduledTransactionDto],
])("%s paymentWebsite", (_name, dto) => {
  it.each([
    "hydro.example.com",
    "www.hydro.example.com/pay",
    "https://hydro.example.com/account/pay?x=1",
    "http://hydro.example.com",
  ])("accepts %p", async (value) => {
    expect(await paymentWebsiteErrors(dto, value)).toEqual([]);
  });

  it.each([[""], [null], [undefined]])(
    "accepts %p as a clear",
    async (value) => {
      expect(await paymentWebsiteErrors(dto, value)).toEqual([]);
    },
  );

  it.each([
    "javascript:alert(1)",
    "ftp://hydro.example.com",
    "not a url",
    "localhost",
  ])("refuses %p", async (value) => {
    expect(await paymentWebsiteErrors(dto, value)).toContain("isUrl");
  });

  it("bounds the stored address, https included, not the typed one", async () => {
    // 2044 typed characters become 2052 once https:// is added.
    const value = `${"a".repeat(60)}.com/${"b".repeat(1979)}`;
    expect(value.length).toBeLessThanOrEqual(2048);
    expect(await paymentWebsiteErrors(dto, value)).toContain("maxLength");
  });

  it("hands the handler the normalised address", () => {
    const instance = plainToInstance(dto as new () => object, {
      paymentWebsite: "  hydro.example.com ",
    }) as { paymentWebsite?: string | null };
    expect(instance.paymentWebsite).toBe("https://hydro.example.com");
  });

  it("refuses an address over 2048 characters", async () => {
    const value = `https://example.com/${"a".repeat(2040)}`;
    expect(await paymentWebsiteErrors(dto, value)).toContain("maxLength");
  });
});

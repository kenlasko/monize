import "reflect-metadata";
import { ValidationPipe, BadRequestException } from "@nestjs/common";
import { PostScheduledTransactionDto } from "./post-scheduled-transaction.dto";

// INV-SCHEDSPLITFX-001: a posting's transfer line may state what arrived.
// Through the production ValidationPipe configuration.
describe("PostScheduledTransactionDto: a line's received amount", () => {
  const pipe = new ValidationPipe({
    whitelist: true,
    forbidNonWhitelisted: true,
    transform: true,
  });
  const metadata = {
    type: "body" as const,
    metatype: PostScheduledTransactionDto,
    data: "",
  };
  const UUID = "11111111-2222-4333-8444-555555555555";
  const withLine = (line: Record<string, unknown>) => ({
    expectedOccurrenceDate: "2026-09-01",
    amount: -100,
    isSplit: true,
    splits: [
      { splitKind: "transfer", transferAccountId: UUID, amount: -40, ...line },
      { splitKind: "category", categoryId: UUID, amount: -60 },
    ],
  });
  const received = async (value: unknown) =>
    (
      (await pipe.transform(
        withLine({ transferTargetAmount: value }),
        metadata,
      )) as PostScheduledTransactionDto
    ).splits?.[0].transferTargetAmount;

  it("accepts a stated amount", async () => {
    expect(await received(28.75)).toBe(28.75);
  });

  it("keeps null, the emptied field, and reads an empty string as null", async () => {
    expect(await received(null)).toBeNull();
    expect(await received("")).toBeNull();
  });

  it.each([
    ["a negative amount", -1],
    ["more places than any currency carries", 1.123456789],
    ["text", "abc"],
  ])("refuses %s", async (_case, value) => {
    await expect(received(value)).rejects.toBeInstanceOf(BadRequestException);
  });

  it("refuses a request that names the pair", async () => {
    await expect(
      pipe.transform(
        withLine({
          transferTargetAmount: 28.75,
          transferTargetToCurrency: "USD",
        }),
        metadata,
      ),
    ).rejects.toBeInstanceOf(BadRequestException);
  });
});

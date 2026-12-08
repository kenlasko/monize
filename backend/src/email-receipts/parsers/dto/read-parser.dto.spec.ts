import { plainToInstance } from "class-transformer";
import { validate } from "class-validator";
import {
  ReadEmailReceiptParserDto,
  TestEmailReceiptParserDto,
} from "./email-receipt-parser.dto";

const R1 = "30000000-0000-4000-8000-000000000001";

const errors = async (
  dto: typeof ReadEmailReceiptParserDto | typeof TestEmailReceiptParserDto,
  body: Record<string, unknown>,
): Promise<string[]> =>
  (
    await validate(plainToInstance(dto, body), {
      whitelist: true,
      forbidNonWhitelisted: true,
    })
  ).map((e) => e.property);

const drafts = [
  {
    fromDomains: ["shop.example.com"],
    definition: { version: 2, role: "component" },
  },
];

describe("ReadEmailReceiptParserDto", () => {
  it("takes what a test takes to read one email", async () => {
    expect(
      await errors(ReadEmailReceiptParserDto, {
        definition: { version: 2 },
        receiptId: R1,
        payeeId: null,
      }),
    ).toEqual([]);
  });

  // The preview is allowed four times test's rate: the input that makes a read
  // re-read the user's other stored emails stays on test.
  it("refuses component drafts, which only test accepts", async () => {
    const body = {
      definition: { version: 2 },
      receiptId: R1,
      componentDrafts: drafts,
    };
    expect(await errors(ReadEmailReceiptParserDto, body)).toContain(
      "componentDrafts",
    );
    expect(await errors(TestEmailReceiptParserDto, body)).not.toContain(
      "componentDrafts",
    );
  });
});

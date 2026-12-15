import { BadRequestException, ParseUUIDPipe } from "@nestjs/common";
import { ParseLowercaseUUIDPipe } from "./parse-lowercase-uuid.pipe";

const PARAM = { type: "param", data: "id" } as const;

describe("ParseLowercaseUUIDPipe", () => {
  const pipe = new ParseLowercaseUUIDPipe();

  it("is a ParseUUIDPipe", () => {
    expect(pipe).toBeInstanceOf(ParseUUIDPipe);
  });

  it("returns an uppercase id in lower case", async () => {
    await expect(
      pipe.transform("B2000000-ABCD-4000-8000-00000000000F", PARAM),
    ).resolves.toBe("b2000000-abcd-4000-8000-00000000000f");
  });

  it("returns a lowercase id as sent", async () => {
    const id = "b2000000-abcd-4000-8000-00000000000f";
    await expect(pipe.transform(id, PARAM)).resolves.toBe(id);
  });

  it("refuses what is not a UUID, as the base pipe does", async () => {
    await expect(pipe.transform("not-a-uuid", PARAM)).rejects.toBeInstanceOf(
      BadRequestException,
    );
  });
});

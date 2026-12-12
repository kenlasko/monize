import { plainToInstance } from "class-transformer";
import { validate } from "class-validator";
import { CreatePayeeDto } from "./create-payee.dto";

function buildDto(overrides: Partial<CreatePayeeDto> = {}): CreatePayeeDto {
  const dto = new CreatePayeeDto();
  dto.name = "Starbucks";
  Object.assign(dto, overrides);
  return dto;
}

describe("CreatePayeeDto", () => {
  it("passes validation with just the required name", async () => {
    const errors = await validate(buildDto());
    expect(errors).toHaveLength(0);
  });

  // ── name: payees.name is VARCHAR(255) (database/schema.sql) ─────────

  it("accepts a name at the payees.name column cap (255 characters)", async () => {
    const errors = await validate(buildDto({ name: "x".repeat(255) }));
    expect(errors).toHaveLength(0);
  });

  it("rejects a name one character past the payees.name column cap", async () => {
    const errors = await validate(buildDto({ name: "x".repeat(256) }));
    expect(errors.map((e) => e.property)).toEqual(["name"]);
    expect(errors[0].constraints).toHaveProperty("maxLength");
  });

  it("rejects a missing name", async () => {
    const dto = buildDto();
    delete (dto as Partial<CreatePayeeDto>).name;
    const errors = await validate(dto);
    expect(errors.map((e) => e.property)).toEqual(["name"]);
  });

  // ── abbreviations (PAYEE-ABBR-1) ─────────────────────────────────────

  const transformed = (abbreviations: unknown) =>
    plainToInstance(CreatePayeeDto, { name: "Home Depot", abbreviations });

  it("trims abbreviations and drops blanks and case-insensitive repeats", async () => {
    const dto = transformed([" hd ", "", "HD", "depot"]);
    expect(dto.abbreviations).toEqual(["hd", "depot"]);
    expect(await validate(dto)).toHaveLength(0);
  });

  it("accepts ten abbreviations of twenty characters, and refuses more", async () => {
    const ten = Array.from({ length: 10 }, (_, i) => `${i}`.padEnd(20, "x"));
    expect(await validate(transformed(ten))).toHaveLength(0);
    const errors = await validate(transformed([...ten, "eleven"]));
    expect(errors[0].constraints).toHaveProperty("arrayMaxSize");
  });

  it("refuses an abbreviation longer than twenty characters", async () => {
    const errors = await validate(transformed(["x".repeat(21)]));
    expect(errors.map((e) => e.property)).toEqual(["abbreviations"]);
    expect(errors[0].constraints).toHaveProperty("maxLength");
  });

  it("reads null as no abbreviations, so an update clears them instead of failing", async () => {
    const dto = transformed(null);
    expect(dto.abbreviations).toEqual([]);
    expect(await validate(dto)).toHaveLength(0);
  });

  it("refuses a non-list and a list holding a non-string", async () => {
    expect(await validate(transformed("hd"))).not.toHaveLength(0);
    expect(await validate(transformed(["hd", 5]))).not.toHaveLength(0);
  });
});

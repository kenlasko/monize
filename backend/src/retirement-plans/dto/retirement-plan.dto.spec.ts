import { plainToInstance } from "class-transformer";
import { validateSync } from "class-validator";
import { createGlobalValidationPipe } from "../../common/pipes/global-validation.pipe";
import {
  CreateRetirementPlanDto,
  UpdateRetirementPlanDto,
} from "./retirement-plan.dto";

const OPTIONS = { whitelist: true, forbidNonWhitelisted: true };

/** The properties a payload was refused on, sorted. */
function refusedOn(cls: new () => object, body: object): string[] {
  return validateSync(plainToInstance(cls, body), OPTIONS)
    .map((error) => error.property)
    .sort();
}

const ID = "b2000000-0000-4000-8000-000000000001";
const limit = { name: "Contribution limit", roomMode: "TOTAL" };
const kind = { name: "Personal", limitIndex: 0, matchTransfersIn: true };

/**
 * PATCH is a `PartialType` of the create DTO. With its default
 * `@IsOptional()` a `null` skipped every validator and reached the service:
 * `{"limits": null}` a TypeError (500), `{"name": null}` a lookup on a NULL
 * name. A NOT NULL field refuses `null` with a 400; `holderName: null`
 * clears it; an absent field is unchanged.
 */
describe("UpdateRetirementPlanDto: null", () => {
  // main.ts's pipe, so a refusal here is the 400 the route returns.
  const pipe = createGlobalValidationPipe();
  const patch = (body: object) =>
    pipe.transform(body, {
      type: "body",
      metatype: UpdateRetirementPlanDto,
    }) as Promise<UpdateRetirementPlanDto>;

  it.each([
    ["name"],
    ["currencyCode"],
    ["deadlineMonth"],
    ["deadlineDay"],
    ["deadlineYearOffset"],
    ["accounts"],
    ["limits"],
    ["kinds"],
  ])("refuses %s: null, its column or list being NOT NULL", async (field) => {
    const body = { [field]: null };
    await expect(patch(body)).rejects.toMatchObject({ status: 400 });
    expect(refusedOn(UpdateRetirementPlanDto, body)).toEqual([field]);
  });

  it("accepts holderName: null, which clears it", async () => {
    await expect(patch({ holderName: null })).resolves.toMatchObject({
      holderName: null,
    });
  });

  it("accepts an empty body: every field absent is unchanged", async () => {
    const dto = await patch({});
    expect(dto.name).toBeUndefined();
    expect(dto.limits).toBeUndefined();
    expect(dto.accounts).toBeUndefined();
  });

  it.each([
    ["a limit's id", { limits: [{ ...limit, id: null }] }],
    ["a limit's name", { limits: [{ ...limit, name: null }] }],
    ["a limit's roomMode", { limits: [{ ...limit, roomMode: null }] }],
    ["a kind's id", { kinds: [{ ...kind, id: null }] }],
    ["a kind's name", { kinds: [{ ...kind, name: null }] }],
    [
      "a kind's matchTransfersIn",
      { kinds: [{ ...kind, matchTransfersIn: null }] },
    ],
    ["an account's accountId", { accounts: [{ accountId: null }] }],
  ])("refuses null for %s inside a list", async (_label, body) => {
    await expect(patch(body)).rejects.toMatchObject({ status: 400 });
  });

  it("accepts null for a list entry's nullable fields", async () => {
    await expect(
      patch({
        accounts: [{ accountId: ID, validFrom: null, validTo: null }],
        limits: [{ ...limit, id: ID }],
        kinds: [
          {
            ...kind,
            id: ID,
            limitIndex: null,
            categoryId: null,
            payeeId: null,
            taxTreatment: null,
            taxFormId: null,
            taxFormLineId: null,
            taxFormCopy: null,
          },
        ],
      }),
    ).resolves.toBeDefined();
  });
});

describe("CreateRetirementPlanDto: null", () => {
  const base = { name: "Ken's RRSP", currencyCode: "CAD" };

  it.each([
    ["deadlineMonth"],
    ["deadlineDay"],
    ["deadlineYearOffset"],
    ["accounts"],
    ["limits"],
    ["kinds"],
  ])("refuses %s: null; absent takes the default", (field) => {
    expect(
      refusedOn(CreateRetirementPlanDto, { ...base, [field]: null }),
    ).toEqual([field]);
    expect(refusedOn(CreateRetirementPlanDto, base)).toEqual([]);
  });
});

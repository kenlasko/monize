import "reflect-metadata";
import { BadRequestException } from "@nestjs/common";
import { createGlobalValidationPipe } from "../../common/pipes/global-validation.pipe";
import { SAVED_FILTER_SURFACES } from "../saved-filter.types";
import { CreateSavedFilterDto } from "./create-saved-filter.dto";
import { SavedFiltersQueryDto } from "./saved-filters-query.dto";
import { UpdateSavedFilterDto } from "./update-saved-filter.dto";

/** Through the pipe every route runs, so the whitelist is covered as well. */
const pipe = createGlobalValidationPipe();
const parse =
  (metatype: new () => object, type: "body" | "query" = "body") =>
  (value: unknown) =>
    pipe.transform(value, { type, metatype });

const valid = {
  surface: "transactions",
  name: "Eating out",
  filters: { timePeriod: "THIS_MONTH" },
};

describe("CreateSavedFilterDto", () => {
  const create = parse(CreateSavedFilterDto);

  it.each(SAVED_FILTER_SURFACES)("accepts the page %s", async (surface) => {
    await expect(create({ ...valid, surface })).resolves.toMatchObject({
      surface,
    });
  });

  it("trims the name and strips angle brackets, as every name here", async () => {
    await expect(
      create({ ...valid, name: "  <b>Eating out  " }),
    ).resolves.toMatchObject({ name: "bEating out" });
  });

  it("keeps the filters exactly as sent", async () => {
    const filters = { search: " <a> ", payeeIds: "x,y", tagIds: ["z"] };
    await expect(create({ ...valid, filters })).resolves.toMatchObject({
      filters,
    });
  });

  it.each([
    ["an unknown page", { surface: "reports" }],
    ["no page", { surface: undefined }],
    ["a blank name", { name: "   " }],
    ["no name", { name: undefined }],
    ["a name that is not text", { name: 5 }],
    ["a name over 100 characters", { name: "a".repeat(101) }],
    ["a name PostgreSQL cannot store", { name: "Rent\u0000x" }],
    ["no filters", { filters: undefined }],
    ["empty filters", { filters: {} }],
    // class-transformer drops the key while copying; the DTO reads the raw body.
    ["an owner named by the request", { userId: "someone" }],
  ])("refuses %s", async (_label, change) => {
    await expect(create({ ...valid, ...change })).rejects.toBeInstanceOf(
      BadRequestException,
    );
  });

  // Nest's pipe deletes these three before the validator, which refuses them
  // too, can see them.
  it.each(["__proto__", "constructor", "prototype"])(
    "never stores a %s parameter",
    async (key) => {
      const filters = JSON.parse(`{"search":"a","${key}":"b"}`);
      const dto = (await create({ ...valid, filters })) as CreateSavedFilterDto;
      expect(Object.keys(dto.filters)).toEqual(["search"]);
    },
  );

  it("accepts a name of exactly 100 characters", async () => {
    await expect(
      create({ ...valid, name: "a".repeat(100) }),
    ).resolves.toBeDefined();
  });
});

describe("UpdateSavedFilterDto", () => {
  const update = parse(UpdateSavedFilterDto);

  it("accepts either field alone", async () => {
    await expect(update({ name: " Lunch " })).resolves.toEqual({
      name: "Lunch",
    });
    await expect(update({ filters: { search: "a" } })).resolves.toEqual({
      filters: { search: "a" },
    });
  });

  it.each([
    ["a blank name", { name: " " }],
    ["empty filters", { filters: {} }],
    ["a move to another page", { surface: "bills" }],
  ])("refuses %s", async (_label, body) => {
    await expect(update(body)).rejects.toBeInstanceOf(BadRequestException);
  });
});

describe("SavedFiltersQueryDto", () => {
  const query = parse(SavedFiltersQueryDto, "query");

  it("asks for one known page", async () => {
    await expect(query({ surface: "bills" })).resolves.toEqual({
      surface: "bills",
    });
    for (const surface of [undefined, "", "all", ["bills", "transactions"]]) {
      await expect(query({ surface })).rejects.toBeInstanceOf(
        BadRequestException,
      );
    }
  });
});

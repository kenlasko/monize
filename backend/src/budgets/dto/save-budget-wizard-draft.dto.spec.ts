import "reflect-metadata";
import { BadRequestException } from "@nestjs/common";
import { createGlobalValidationPipe } from "../../common/pipes/global-validation.pipe";
import { MAX_DRAFT_PAYLOAD_BYTES } from "../validators/is-draft-payload.validator";
import { SaveBudgetWizardDraftDto } from "./save-budget-wizard-draft.dto";

/** Through the pipe every route runs, so the whitelist is covered as well. */
const pipe = createGlobalValidationPipe();
const parse = (value: unknown) =>
  pipe.transform(value, { type: "body", metatype: SaveBudgetWizardDraftDto });

const valid = {
  sessionId: "3f1f8a52-2f0e-4b6d-9a56-0d6a3f1c2b4e",
  baseRevision: 0,
  revision: 1,
  formatVersion: 1,
  payload: { step: 1 },
};

const nested = (levels: number): unknown =>
  levels === 0 ? 1 : { a: nested(levels - 1) };

describe("SaveBudgetWizardDraftDto", () => {
  it("keeps the payload exactly as sent, whatever it holds", async () => {
    const payload = {
      state: {
        budgetName: " <Home> & 'us' ",
        selectedCategories: [["c-1", { amount: 12.34, notes: null }]],
      },
      unknownToThisServer: [true, 0, ""],
    };
    await expect(parse({ ...valid, payload })).resolves.toMatchObject({
      payload,
    });
  });

  it.each([
    ["no payload", { payload: undefined }],
    ["a payload that is a list", { payload: [] }],
    ["a payload that is text", { payload: "x" }],
    ["text PostgreSQL cannot store", { payload: { a: ["x\u0000"] } }],
    ["half a surrogate pair", { payload: { a: "\ud800" } }],
    ["a payload nested too deeply", { payload: nested(11) }],
    [
      "a payload too large",
      { payload: { a: "x".repeat(MAX_DRAFT_PAYLOAD_BYTES) } },
    ],
    ["a session that is no id", { sessionId: "tab" }],
    ["a revision of 0", { revision: 0 }],
    ["a revision past the column", { revision: 2147483648 }],
    ["a negative base revision", { baseRevision: -1 }],
    ["an owner named by the request", { userId: "someone" }],
  ])("refuses %s", async (_label, change) => {
    await expect(parse({ ...valid, ...change })).rejects.toBeInstanceOf(
      BadRequestException,
    );
  });
});

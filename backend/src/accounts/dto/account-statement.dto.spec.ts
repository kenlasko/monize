import { plainToInstance } from "class-transformer";
import { validateSync } from "class-validator";

import {
  CreateAccountStatementDto,
  STATEMENT_BALANCE_MAX_MAGNITUDE,
  UpdateAccountStatementDto,
} from "./account-statement.dto";
import { BulkReconcileDto } from "../../transactions/dto/bulk-reconcile.dto";

type DtoClass =
  | typeof CreateAccountStatementDto
  | typeof UpdateAccountStatementDto
  | typeof BulkReconcileDto;

const errorsOf = (cls: DtoClass, body: Record<string, unknown>) =>
  validateSync(plainToInstance(cls, body), {
    whitelist: true,
    forbidNonWhitelisted: true,
  }).map((e) => e.property);

const reconcile = { transactionIds: [], reconciledDate: "2026-11-30" };

describe("account statement DTOs", () => {
  it("accepts a calendar date with or without a balance", () => {
    expect(
      errorsOf(CreateAccountStatementDto, { statementDate: "2026-11-30" }),
    ).toEqual([]);
    expect(
      errorsOf(CreateAccountStatementDto, {
        statementDate: "2026-11-30",
        statementBalance: -1234.56,
      }),
    ).toEqual([]);
  });

  it("refuses a day that does not exist and a missing date on create", () => {
    expect(
      errorsOf(CreateAccountStatementDto, { statementDate: "2026-02-30" }),
    ).toEqual(["statementDate"]);
    expect(errorsOf(CreateAccountStatementDto, {})).toEqual(["statementDate"]);
  });

  it("refuses an unknown field", () => {
    expect(
      errorsOf(CreateAccountStatementDto, {
        statementDate: "2026-11-30",
        accountId: "x",
      }),
    ).toEqual(["accountId"]);
  });

  describe.each([
    ["create", CreateAccountStatementDto, { statementDate: "2026-11-30" }],
    ["update", UpdateAccountStatementDto, {}],
    ["bulk reconcile", BulkReconcileDto, reconcile],
  ] as const)("statementBalance on %s", (_name, cls, base) => {
    it("accepts null, a blank and an omitted balance", () => {
      expect(errorsOf(cls, { ...base, statementBalance: null })).toEqual([]);
      expect(errorsOf(cls, { ...base, statementBalance: "" })).toEqual([]);
      expect(errorsOf(cls, { ...base })).toEqual([]);
    });

    it("reads a blank balance as null", () => {
      const dto = plainToInstance(cls, { ...base, statementBalance: "" });
      expect(dto.statementBalance).toBeNull();
    });

    it("accepts a coin-sized amount and the bound itself", () => {
      for (const statementBalance of [
        0.00000005,
        STATEMENT_BALANCE_MAX_MAGNITUDE,
        -STATEMENT_BALANCE_MAX_MAGNITUDE,
      ]) {
        expect(errorsOf(cls, { ...base, statementBalance })).toEqual([]);
      }
    });

    it("refuses text, more than eight places and past the bound", () => {
      for (const statementBalance of [
        "12",
        0.000000001,
        STATEMENT_BALANCE_MAX_MAGNITUDE + 1,
        -STATEMENT_BALANCE_MAX_MAGNITUDE - 1,
      ]) {
        expect(errorsOf(cls, { ...base, statementBalance })).toEqual([
          "statementBalance",
        ]);
      }
    });
  });
});

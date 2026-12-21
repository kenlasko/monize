import {
  UNVALUED_SECURITY_TYPES,
  isUnvaluedSecurity,
} from "./unvalued-security.util";
import { SECURITY_TYPES } from "./security-enums";

describe("isUnvaluedSecurity (SO-4, INV-OPTION-005)", () => {
  it("names only security types the system knows", () => {
    for (const type of UNVALUED_SECURITY_TYPES) {
      expect(SECURITY_TYPES as readonly string[]).toContain(type);
    }
  });

  it("holds an employee option out of every total", () => {
    expect(isUnvaluedSecurity({ securityType: "EMPLOYEE_OPTION" })).toBe(true);
  });

  it("values every other type, a traded option included", () => {
    for (const type of SECURITY_TYPES.filter((t) => t !== "EMPLOYEE_OPTION")) {
      expect(isUnvaluedSecurity({ securityType: type })).toBe(false);
    }
  });

  it("values a security with no type, and a missing security", () => {
    expect(isUnvaluedSecurity({ securityType: null })).toBe(false);
    expect(isUnvaluedSecurity({})).toBe(false);
    expect(isUnvaluedSecurity(null)).toBe(false);
    expect(isUnvaluedSecurity(undefined)).toBe(false);
  });
});

import { ValidateBy } from "class-validator";
import { isValidIsin } from "../isin.util";

/**
 * Validates that the value is an ISIN (ISO 6166) with a correct check digit.
 * Expects the normalized spelling; pair it with a `@Transform` that calls
 * `normalizeIsin` so lower case and printed spaces are accepted.
 */
export function IsIsin(): PropertyDecorator {
  return ValidateBy({
    name: "isIsin",
    validator: {
      validate: (value: unknown) =>
        typeof value === "string" && isValidIsin(value),
      defaultMessage: () =>
        "ISIN must be 12 characters with a valid check digit (ISO 6166)",
    },
  });
}

import { z } from "zod";
import { isoDateSchema, numberArg } from "../common/tool-schemas";
import { isCalendarDate } from "../common/validators/is-calendar-date.validator";
import {
  MAX_CONTRACT_SIZE,
  OPTION_RIGHTS,
  OPTION_TAX_KINDS,
} from "./security-option-terms";

const calendarDate = () =>
  isoDateSchema.refine(isCalendarDate, "Not a real calendar date");

/**
 * The option terms a `manage_securities` row may state, one shape for the
 * assistant and the MCP server (`docs/specs/stock-options.md` 6.1). null
 * clears a term; the security service refuses one on a type that cannot
 * carry it. No field carries a description, so the shape adds no prose to
 * `tools/list`; `underlying` is the stock's ticker or name.
 */
export const optionToolTermsShape = {
  underlying: z.string().min(1).max(100).nullable().optional(),
  optionRight: z
    .enum(OPTION_RIGHTS as [string, ...string[]])
    .nullable()
    .optional(),
  strikePrice: numberArg(z.number().positive()).nullable().optional(),
  expirationDate: calendarDate().nullable().optional(),
  contractSize: numberArg(z.number().int().min(1).max(MAX_CONTRACT_SIZE))
    .nullable()
    .optional(),
  grantDate: calendarDate().nullable().optional(),
  optionTaxKind: z
    .enum(OPTION_TAX_KINDS as [string, ...string[]])
    .nullable()
    .optional(),
};

import {
  registerDecorator,
  ValidationOptions,
  ValidatorConstraint,
  ValidatorConstraintInterface,
} from "class-validator";
import { isRecord } from "../../common/helpers/is-record";

const MAX_KEYS = 40;
const MAX_TEXT_LENGTH = 500;
const MAX_LIST_LENGTH = 1000;
const MAX_LIST_ITEM_LENGTH = 100;
/** The whole document: some 1,600 ids. A list, a backup and a restore carry it. */
const MAX_BYTES = 64 * 1024;

/** Must start with a letter, so `__proto__` is refused by the shape. */
const KEY = /^[A-Za-z][A-Za-z0-9]{0,39}$/;
const DANGEROUS_KEYS = new Set(["constructor", "prototype"]);

/**
 * JSONB cannot hold a NUL or half of a surrogate pair: PostgreSQL refuses the
 * whole document, which would answer 500 rather than 400.
 */
function isStorableText(value: unknown, maxLength: number): boolean {
  return (
    typeof value === "string" &&
    value.length <= maxLength &&
    !value.includes("\u0000") &&
    !/\p{Cs}/u.test(value)
  );
}

function isParamValue(value: unknown): boolean {
  if (!Array.isArray(value)) return isStorableText(value, MAX_TEXT_LENGTH);
  return (
    value.length <= MAX_LIST_LENGTH &&
    value.every((item) => isStorableText(item, MAX_LIST_ITEM_LENGTH))
  );
}

/**
 * The shape of a page's URL parameters, and nothing about their meaning: the
 * client owns that, and reads a saved filter exactly as it reads a link.
 */
@ValidatorConstraint({ async: false })
export class IsSavedFilterParamsConstraint implements ValidatorConstraintInterface {
  validate(value: unknown): boolean {
    if (!isRecord(value)) return false;

    const keys = Object.keys(value);
    if (keys.length === 0 || keys.length > MAX_KEYS) return false;

    return (
      keys.every(
        (key) =>
          KEY.test(key) && !DANGEROUS_KEYS.has(key) && isParamValue(value[key]),
      ) && Buffer.byteLength(JSON.stringify(value)) <= MAX_BYTES
    );
  }

  defaultMessage(): string {
    return `filters must be an object of 1 to ${MAX_KEYS} parameters, each named with letters and digits and holding either text of at most ${MAX_TEXT_LENGTH} characters or a list of at most ${MAX_LIST_LENGTH} texts of at most ${MAX_LIST_ITEM_LENGTH} characters, and at most ${MAX_BYTES} bytes in all`;
  }
}

export function IsSavedFilterParams(
  validationOptions?: ValidationOptions,
): PropertyDecorator {
  return function (object: object, propertyName: string | symbol) {
    registerDecorator({
      target: object.constructor,
      propertyName: String(propertyName),
      options: validationOptions,
      constraints: [],
      validator: IsSavedFilterParamsConstraint,
    });
  };
}

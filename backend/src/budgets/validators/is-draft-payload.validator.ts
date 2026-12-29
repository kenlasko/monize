import {
  registerDecorator,
  ValidationOptions,
  ValidatorConstraint,
  ValidatorConstraintInterface,
} from "class-validator";
import { isRecord } from "../../common/helpers/is-record";

/** Some 2,000 analysed categories with a year of history each. */
export const MAX_DRAFT_PAYLOAD_BYTES = 2 * 1024 * 1024;
const MAX_DEPTH = 10;
const DANGEROUS_KEYS = new Set(["__proto__", "constructor", "prototype"]);

/**
 * JSONB cannot hold a NUL or half of a surrogate pair: PostgreSQL refuses the
 * whole document, which would answer 500 rather than 400.
 */
const isStorableText = (text: string): boolean =>
  !text.includes("\u0000") && !/\p{Cs}/u.test(text);

function isStorable(value: unknown, depth: number): boolean {
  if (typeof value === "string") return isStorableText(value);
  if (value === null || typeof value !== "object") return true;
  if (depth >= MAX_DEPTH) return false;
  if (Array.isArray(value)) {
    return value.every((item) => isStorable(item, depth + 1));
  }
  return Object.entries(value).every(
    ([key, item]) =>
      !DANGEROUS_KEYS.has(key) &&
      isStorableText(key) &&
      isStorable(item, depth + 1),
  );
}

/**
 * That a draft can be stored, and nothing about its meaning: the client owns
 * that, and checks it again when the draft is resumed.
 */
@ValidatorConstraint({ async: false })
export class IsDraftPayloadConstraint implements ValidatorConstraintInterface {
  validate(value: unknown): boolean {
    return (
      isRecord(value) &&
      isStorable(value, 0) &&
      Buffer.byteLength(JSON.stringify(value)) <= MAX_DRAFT_PAYLOAD_BYTES
    );
  }

  defaultMessage(): string {
    return `payload must be an object at most ${MAX_DEPTH} levels deep and ${MAX_DRAFT_PAYLOAD_BYTES} bytes long, with no text PostgreSQL cannot store`;
  }
}

export function IsDraftPayload(
  validationOptions?: ValidationOptions,
): PropertyDecorator {
  return function (object: object, propertyName: string | symbol) {
    registerDecorator({
      target: object.constructor,
      propertyName: String(propertyName),
      options: validationOptions,
      constraints: [],
      validator: IsDraftPayloadConstraint,
    });
  };
}

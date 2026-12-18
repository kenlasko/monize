import { simplefinAccessRequest } from "./simplefin.urls";

/**
 * The shortest beginning of a secret that a cut-off message has its last
 * characters redacted for; anything shorter says nothing about the secret.
 */
const PARTIAL_SECRET_MIN_LENGTH = 4;

function simplefinSecrets(accessUrl: string): string[] {
  const request = simplefinAccessRequest(accessUrl);
  const userinfo = Buffer.from(
    request.authorization.slice(6),
    "base64",
  ).toString("utf8");
  const separator = userinfo.indexOf(":");
  return [
    accessUrl,
    request.authorization,
    userinfo,
    userinfo.slice(0, separator),
    userinfo.slice(separator + 1),
  ].filter(Boolean);
}

function redactWhole(value: string, secrets: readonly string[]): string {
  let result = value;
  for (const secret of secrets)
    result = result.replaceAll(secret, "[redacted]");
  return result;
}

/** Free-text provider fields cannot echo a credential back to the UI or ledger. */
export function simplefinRedactor(
  accessUrl: string,
): (value: string | null) => string | null {
  const secrets = simplefinSecrets(accessUrl);
  return (value) => (value === null ? null : redactWhole(value, secrets));
}

/**
 * The redactor for SimpleFIN's error messages, which are cut to a length
 * before Monize sees them whole: besides every whole secret, a message that
 * ends in the beginning of one (the cut fell inside it) has that ending
 * redacted too.
 */
export function simplefinMessageRedactor(
  accessUrl: string,
): (value: string | null) => string | null {
  const secrets = simplefinSecrets(accessUrl);
  return (value) => {
    if (value === null) return null;
    const result = redactWhole(value, secrets);
    let cut = 0;
    for (const secret of secrets)
      for (
        let length = Math.min(secret.length - 1, result.length);
        length >= PARTIAL_SECRET_MIN_LENGTH && length > cut;
        length--
      )
        if (result.endsWith(secret.slice(0, length))) {
          cut = length;
          break;
        }
    return cut === 0
      ? result
      : `${result.slice(0, result.length - cut)}[redacted]`;
  };
}

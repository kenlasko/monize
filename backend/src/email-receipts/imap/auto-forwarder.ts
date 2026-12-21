import { isEmail } from "class-validator";

/** The bound of `email_receipts.auto_forwarded_by`. */
const MAX_AUTO_FORWARDER_CHARS = 320;

/** Apply the same plain-address bounds to rules and both ends of the header. */
export function normalizeForwarderAddress(value: string): string | null {
  const address = value.trim().toLowerCase();
  if (
    address.length > MAX_AUTO_FORWARDER_CHARS ||
    /["\s]/.test(address) ||
    !isEmail(address, { ignore_max_length: true })
  ) {
    return null;
  }
  return address;
}

/**
 * Whether `address` is the mailbox. A login that is a full address must match
 * the whole address. A login with no `@` (Gmail accepts "monizemorley" for
 * "monizemorley@gmail.com") is only a name, so it is compared with the part of
 * the address before the `@`.
 */
function isMailbox(address: string, mailboxLogin: string): boolean {
  const normalized = normalizeForwarderAddress(address);
  if (normalized === null) return false;
  if (mailboxLogin.includes("@")) return normalized === mailboxLogin;
  return normalized.slice(0, normalized.lastIndexOf("@")) === mailboxLogin;
}

/**
 * Who automatically forwarded a message to the receipt mailbox, or null.
 * Gmail's automatic forwarding adds `X-Forwarded-For: <forwarder> ... <mailbox>`
 * and leaves From, Subject and Date as the sender wrote them. The header counts
 * only when its last address is the mailbox's own login. When the login has no
 * `@`, that address matches by its part before the `@`. An email with more than
 * one such header, or a header that lists more than two addresses, passed
 * through several people, so no one is named.
 *
 * The header is text a sender can write, as From is. It therefore only selects
 * between accounts a profile already names, and never who sent the email.
 */
export function autoForwarderOf(
  headerValues: readonly string[],
  mailboxAddress: string | null,
): string | null {
  const mailbox = (mailboxAddress ?? "").trim().toLowerCase();
  if (mailbox === "" || mailbox.startsWith("@")) return null;
  if (headerValues.length !== 1) return null;
  const addresses = headerValues[0].trim().split(/[\s,]+/, 3);
  if (addresses.length !== 2) return null;
  if (!isMailbox(addresses[1], mailbox)) return null;
  return normalizeForwarderAddress(addresses[0]);
}

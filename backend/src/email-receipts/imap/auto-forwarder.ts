import { normalizeOwnAddress } from "./forwarded-receipt";

/** The bound of `email_receipts.auto_forwarded_by`. */
export const MAX_AUTO_FORWARDER_CHARS = 320;

/**
 * Whether `address` is the mailbox. A login that is a full address must match
 * the whole address. A login with no `@` (Gmail accepts "monizemorley" for
 * "monizemorley@gmail.com") is only a name, so it is compared with the part of
 * the address before the `@`.
 */
function isMailbox(address: string, mailboxLogin: string): boolean {
  const normalized = normalizeOwnAddress(address);
  if (normalized === null) return false;
  if (mailboxLogin.includes("@")) return normalized === mailboxLogin;
  return normalized.slice(0, normalized.lastIndexOf("@")) === mailboxLogin;
}

/**
 * Who automatically forwarded a message to the receipt mailbox, or null.
 * Gmail's automatic forwarding adds `X-Forwarded-For: <forwarder> ... <mailbox>`
 * and leaves From, Subject and Date as the sender wrote them. A header counts
 * only when its last address is the mailbox's own login; the first one that
 * does (the topmost, hence the latest hop) names the forwarder. When the login
 * has no `@`, the last address matches by its part before the `@`. A header that
 * lists more than two addresses means the email passed through several people,
 * so no one is named and no account is chosen.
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
  for (const value of headerValues) {
    const addresses = value.split(/[\s,]+/).filter((part) => part !== "");
    if (addresses.length < 2) continue;
    if (!isMailbox(addresses[addresses.length - 1], mailbox)) continue;
    if (addresses.length > 2) return null;
    const forwarder = normalizeOwnAddress(addresses[0]);
    if (forwarder === null || forwarder.length > MAX_AUTO_FORWARDER_CHARS) {
      continue;
    }
    return forwarder;
  }
  return null;
}

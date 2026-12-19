import { normalizeOwnAddress } from "./forwarded-receipt";

/** The bound of `email_receipts.auto_forwarded_by`. */
export const MAX_AUTO_FORWARDER_CHARS = 320;

/**
 * Who automatically forwarded a message to the receipt mailbox, or null.
 * Gmail's automatic forwarding adds `X-Forwarded-For: <forwarder> ... <mailbox>`
 * and leaves From, Subject and Date as the sender wrote them. A header counts
 * only when its last address is the mailbox's own login; the first one that
 * does (the topmost, hence the latest hop) names the forwarder. A header that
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
  const mailbox = normalizeOwnAddress(mailboxAddress);
  if (mailbox === null) return null;
  for (const value of headerValues) {
    const addresses = value.split(/[\s,]+/).filter((part) => part !== "");
    if (addresses.length < 2) continue;
    if (normalizeOwnAddress(addresses[addresses.length - 1]) !== mailbox) {
      continue;
    }
    if (addresses.length > 2) return null;
    const forwarder = normalizeOwnAddress(addresses[0]);
    if (forwarder === null || forwarder.length > MAX_AUTO_FORWARDER_CHARS) {
      continue;
    }
    return forwarder;
  }
  return null;
}

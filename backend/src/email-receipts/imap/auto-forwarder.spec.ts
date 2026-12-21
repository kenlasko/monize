import { autoForwarderOf } from "./auto-forwarder";
import { extractMailText } from "./mail-text.util";

const MAILBOX = "shared-mailbox@example.com";

describe("autoForwarderOf", () => {
  it("names the first address of a header that ends with the mailbox", () => {
    expect(
      autoForwarderOf(
        ["Sandi@Example.com shared-mailbox@example.com"],
        "Shared-Mailbox@example.com ",
      ),
    ).toBe("sandi@example.com");
  });

  it("matches a login with no domain by the part before the @", () => {
    expect(
      autoForwarderOf(
        ["sandi@example.com monizemorley@gmail.com"],
        "monizemorley",
      ),
    ).toBe("sandi@example.com");
    expect(
      autoForwarderOf(
        ["sandi@example.com MonizeMorley@gmail.com"],
        " MonizeMorley ",
      ),
    ).toBe("sandi@example.com");
  });

  it("does not match a login with no domain to a different name", () => {
    expect(
      autoForwarderOf(
        ["sandi@example.com monizemorley2@gmail.com"],
        "monizemorley",
      ),
    ).toBeNull();
    expect(
      autoForwarderOf(["sandi@example.com xmonizemorley@gmail.com"], "morley"),
    ).toBeNull();
  });

  it("still needs the whole address when the login has a domain", () => {
    expect(
      autoForwarderOf(
        ["sandi@example.com monizemorley@gmail.com"],
        "monizemorley@example.org",
      ),
    ).toBeNull();
  });

  it("names no one when a header lists more than two addresses", () => {
    expect(
      autoForwarderOf(
        [`sandi@example.com dan@example.com ${MAILBOX}`],
        MAILBOX,
      ),
    ).toBeNull();
  });

  it("stops at a several-person header and does not read a later one", () => {
    expect(
      autoForwarderOf(
        [
          `sandi@example.com dan@example.com ${MAILBOX}`,
          `dan@example.com ${MAILBOX}`,
        ],
        MAILBOX,
      ),
    ).toBeNull();
  });

  it("passes over a header for another mailbox and uses the one for this", () => {
    expect(
      autoForwarderOf(
        ["x@example.com other@example.com", `dan@example.com ${MAILBOX}`],
        MAILBOX,
      ),
    ).toBe("dan@example.com");
  });

  it.each([
    ["no header", [], MAILBOX],
    ["a header for another mailbox", ["a@example.com b@example.com"], MAILBOX],
    ["the mailbox alone", [MAILBOX], MAILBOX],
    ["a first part that is no address", [`dan ${MAILBOX}`], MAILBOX],
    [
      "an address over the column's bound",
      [`${"a".repeat(320)}@example.com ${MAILBOX}`],
      MAILBOX,
    ],
    ["a mailbox login that is no address", ["dan@example.com me"], "me"],
    ["no mailbox", [`dan@example.com ${MAILBOX}`], null],
  ])("is null for %s", (_name, headers, mailbox) => {
    expect(autoForwarderOf(headers, mailbox)).toBeNull();
  });

  it("reads the header, folded or not, out of a raw message", async () => {
    const mail = await extractMailText(
      Buffer.from(
        [
          "From: Wealthsimple <notifications@o.wealthsimple.com>",
          "X-Forwarded-To: shared-mailbox@example.com",
          "X-Forwarded-For: sandi@example.com",
          " shared-mailbox@example.com",
          "Subject: You earned a dividend",
          "",
          "Amount",
          "",
        ].join("\r\n"),
      ),
    );
    expect(mail.fromAddress).toBe("notifications@o.wealthsimple.com");
    expect(autoForwarderOf(mail.forwardedFor, MAILBOX)).toBe(
      "sandi@example.com",
    );
  });
});

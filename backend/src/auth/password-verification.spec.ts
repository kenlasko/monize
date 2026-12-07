import bcrypt from "bcryptjs";
import {
  decoyPasswordHash,
  PASSWORD_HASH_ROUNDS,
  verifyPassword,
} from "./password-verification";

// The module memoizes the decoy per process; each spec file gets its own
// module registry, so the first test here sees the decoy being made.
describe("password-verification (#2885)", () => {
  afterEach(() => jest.restoreAllMocks());

  it("hashes the decoy once, at the cost a local password is hashed at", async () => {
    const hash = jest.spyOn(bcrypt, "hash");

    const first = await decoyPasswordHash();
    const second = await decoyPasswordHash();

    expect(first).toBe(second);
    expect(hash).toHaveBeenCalledTimes(1);
    expect(hash).toHaveBeenCalledWith(expect.any(String), PASSWORD_HASH_ROUNDS);
  });

  it("makes the decoy again after a failed attempt instead of keeping the rejection", async () => {
    // A fresh registry, so this module's memo is empty whatever ran first.
    let fresh!: typeof import("./password-verification");
    let isolatedBcrypt!: typeof bcrypt;
    jest.isolateModules(() => {
      // eslint-disable-next-line @typescript-eslint/no-require-imports
      isolatedBcrypt = require("bcryptjs") as typeof bcrypt;
      // eslint-disable-next-line @typescript-eslint/no-require-imports
      fresh = require("./password-verification") as typeof fresh;
    });
    jest
      .spyOn(isolatedBcrypt, "hash")
      .mockImplementationOnce(() => Promise.reject(new Error("boom")))
      .mockImplementationOnce(() => Promise.resolve("decoy-hash"));

    await expect(fresh.decoyPasswordHash()).rejects.toThrow("boom");
    await expect(fresh.decoyPasswordHash()).resolves.toBe("decoy-hash");
  });

  it("compares against the decoy and refuses when there is no hash", async () => {
    const compare = jest.spyOn(bcrypt, "compare");

    await expect(verifyPassword("anything", null)).resolves.toBe(false);
    await expect(verifyPassword("anything", undefined)).resolves.toBe(false);
    await expect(verifyPassword("anything", "")).resolves.toBe(false);

    const decoy = await decoyPasswordHash();
    expect(compare).toHaveBeenCalledTimes(3);
    for (const call of compare.mock.calls) {
      expect(call).toEqual(["anything", decoy]);
    }
  });

  it("answers the real comparison when there is a hash", async () => {
    const stored = await bcrypt.hash("Correct-Pass-1!", 4);
    const compare = jest.spyOn(bcrypt, "compare");

    await expect(verifyPassword("Correct-Pass-1!", stored)).resolves.toBe(true);
    await expect(verifyPassword("Wrong-Pass-1!", stored)).resolves.toBe(false);
    expect(compare).toHaveBeenCalledTimes(2);
  });
});

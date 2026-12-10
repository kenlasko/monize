import { validate } from "class-validator";
import { plainToInstance } from "class-transformer";
import { LoginDto } from "./login.dto";
import { RegisterDto } from "./register.dto";

const loginErrors = (body: object) => validate(plainToInstance(LoginDto, body));
const registerErrors = (body: object) =>
  validate(plainToInstance(RegisterDto, body));
const fields = async (errors: Promise<{ property: string }[]>) =>
  (await errors).map((e) => e.property);

describe("LoginDto", () => {
  it("accepts a username with no password", async () => {
    expect(await loginErrors({ username: "jane" })).toHaveLength(0);
  });

  it("accepts the legacy email field in place of the username", async () => {
    expect(await loginErrors({ email: "a@b.co", password: "x" })).toHaveLength(
      0,
    );
  });

  it("refuses a request with neither username nor email", async () => {
    expect(await fields(loginErrors({ password: "x" }))).toContain("username");
  });
});

describe("RegisterDto", () => {
  it("accepts a username alone", async () => {
    expect(await registerErrors({ username: "jane" })).toHaveLength(0);
  });

  it("treats blank email and password as absent", async () => {
    expect(
      await registerErrors({ username: "jane", email: "", password: "" }),
    ).toHaveLength(0);
  });

  it("accepts an email alone, which becomes the username", async () => {
    expect(await registerErrors({ email: "jane@example.com" })).toHaveLength(0);
  });

  it("refuses a request with neither username nor email", async () => {
    expect(await fields(registerErrors({}))).toContain("username");
  });

  it.each(["ab", "jane doe", "<jane>"])(
    "refuses the username %p",
    async (u) => {
      expect(await fields(registerErrors({ username: u }))).toContain(
        "username",
      );
    },
  );

  it("still holds a password that is given to the password rules", async () => {
    expect(
      await fields(registerErrors({ username: "jane", password: "short" })),
    ).toContain("password");
  });
});

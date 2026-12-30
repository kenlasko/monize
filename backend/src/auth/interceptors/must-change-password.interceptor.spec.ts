import {
  CallHandler,
  ExecutionContext,
  ForbiddenException,
} from "@nestjs/common";
import { Reflector } from "@nestjs/core";
import { firstValueFrom, of } from "rxjs";
import { SkipPasswordCheck } from "../decorators/skip-password-check.decorator";
import { MustChangePasswordInterceptor } from "./must-change-password.interceptor";

class Routes {
  data(): void {}

  @SkipPasswordCheck()
  changePassword(): void {}
}

@SkipPasswordCheck()
class ExemptRoutes {
  any(): void {}
}

describe("MustChangePasswordInterceptor", () => {
  const interceptor = new MustChangePasswordInterceptor(new Reflector());
  const next = { handle: jest.fn(() => of("handled")) } satisfies CallHandler;

  const contextFor = (
    user: unknown,
    handler: () => void = Routes.prototype.data,
    cls: unknown = Routes,
    type = "http",
  ): ExecutionContext =>
    ({
      getType: () => type,
      switchToHttp: () => ({ getRequest: () => ({ user }) }),
      getHandler: () => handler,
      getClass: () => cls,
    }) as unknown as ExecutionContext;

  beforeEach(() => next.handle.mockClear());

  it("refuses a user who must change their password, before the handler", () => {
    expect(() =>
      interceptor.intercept(
        contextFor({ id: "user-1", mustChangePassword: true }),
        next,
      ),
    ).toThrow(ForbiddenException);
    expect(next.handle).not.toHaveBeenCalled();
  });

  it("exempts nothing while the user acts for somebody else", () => {
    const context = contextFor(
      { id: "owner-1", isActing: true, mustChangePassword: true },
      Routes.prototype.changePassword,
    );
    expect(() => interceptor.intercept(context, next)).toThrow(
      ForbiddenException,
    );
    expect(next.handle).not.toHaveBeenCalled();
  });

  it("names the refusal in a code the client can match in any language", () => {
    try {
      interceptor.intercept(
        contextFor({ id: "user-1", mustChangePassword: true }),
        next,
      );
      throw new Error("was not refused");
    } catch (error) {
      expect((error as ForbiddenException).getResponse()).toMatchObject({
        errorCode: "PASSWORD_CHANGE_REQUIRED",
      });
    }
  });

  it.each<[string, ExecutionContext]>([
    [
      "a user with nothing to change",
      contextFor({ id: "user-1", mustChangePassword: false }),
    ],
    ["a request nobody signed in to", contextFor(undefined)],
    [
      "a handler marked @SkipPasswordCheck()",
      contextFor(
        { id: "user-1", mustChangePassword: true },
        Routes.prototype.changePassword,
      ),
    ],
    [
      "a controller marked @SkipPasswordCheck()",
      contextFor(
        { id: "user-1", mustChangePassword: true },
        ExemptRoutes.prototype.any,
        ExemptRoutes,
      ),
    ],
    [
      "a context that is not HTTP",
      contextFor(
        { id: "user-1", mustChangePassword: true },
        Routes.prototype.data,
        Routes,
        "rpc",
      ),
    ],
  ])("lets %s through", async (_label, context) => {
    await expect(
      firstValueFrom(interceptor.intercept(context, next)),
    ).resolves.toBe("handled");
  });
});

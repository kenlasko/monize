import {
  CallHandler,
  ExecutionContext,
  ForbiddenException,
  Injectable,
  NestInterceptor,
} from "@nestjs/common";
import { Reflector } from "@nestjs/core";
import { Observable } from "rxjs";
import { tr } from "../../i18n/translate";
import { SKIP_PASSWORD_CHECK_KEY } from "../decorators/skip-password-check.decorator";

/**
 * Refuses every request of an account that must change its password first,
 * except on a route marked `@SkipPasswordCheck()` (INV-AUTH-007).
 *
 * The exemption is for the person's own session. While they act for somebody
 * else nothing is exempt: the profile route answers with the owner's profile
 * there, and the change is made from their own session.
 *
 * An interceptor, not a guard, and that is the whole point: this was an
 * `APP_GUARD`, a global guard runs before the route's `AuthGuard("jwt")` puts
 * a user on the request, so it never saw one and let every request through.
 * An interceptor runs after every guard and before the pipes and the handler.
 */
@Injectable()
export class MustChangePasswordInterceptor implements NestInterceptor {
  constructor(private readonly reflector: Reflector) {}

  intercept(context: ExecutionContext, next: CallHandler): Observable<unknown> {
    if (context.getType() !== "http") return next.handle();

    const { user } = context.switchToHttp().getRequest<{
      user?: { mustChangePassword?: boolean; isActing?: boolean } | null;
    }>();
    if (
      user?.mustChangePassword &&
      (user.isActing || !this.isExempt(context))
    ) {
      throw new ForbiddenException({
        message: tr(
          "errors.auth.passwordChangeRequiredForAccess",
          "Password change required before accessing this resource",
        ),
        errorCode: "PASSWORD_CHANGE_REQUIRED",
      });
    }
    return next.handle();
  }

  private isExempt(context: ExecutionContext): boolean {
    return (
      this.reflector.getAllAndOverride<boolean>(SKIP_PASSWORD_CHECK_KEY, [
        context.getHandler(),
        context.getClass(),
      ]) === true
    );
  }
}

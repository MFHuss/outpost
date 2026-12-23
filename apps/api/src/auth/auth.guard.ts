import {
  ForbiddenException,
  HttpException,
  HttpStatus,
  Inject,
  Injectable,
  ServiceUnavailableException,
  UnauthorizedException,
  type CanActivate,
  type ExecutionContext,
} from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import type { Response } from 'express';
import { SECURITY_EVENTS, SecurityEvents } from '../common/logging.js';
import { IdentityService } from '../identity/identity.service.js';
import {
  ALLOW_PENDING_ONBOARDING,
  IS_PUBLIC,
  OPTIONAL_AUTH,
  PROFILE_REQUIRED,
  type AuthedRequest,
} from './decorators.js';
import { RefusedTokenLimiter } from './throttle.js';
import { TOKEN_VERIFIER, VerifierUnavailableError, type TokenVerifier } from './token-verifier.js';

/**
 * Global guard. Every route needs a valid token unless marked @Public().
 * This is the policy layer: authorization lives in the API, never in the database.
 */
@Injectable()
export class AuthGuard implements CanActivate {
  constructor(
    private readonly reflector: Reflector,
    @Inject(TOKEN_VERIFIER) private readonly verifier: TokenVerifier,
    private readonly identity: IdentityService,
    private readonly securityEvents: SecurityEvents,
    private readonly refusals: RefusedTokenLimiter,
  ) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const targets = [context.getHandler(), context.getClass()];
    if (this.reflector.getAllAndOverride<boolean>(IS_PUBLIC, targets)) return true;

    const request = context.switchToHttp().getRequest<AuthedRequest>();
    const token = /^Bearer (.+)$/.exec(request.headers.authorization ?? '')?.[1];

    // Public pages that look different when you're signed in (the event page).
    // A missing or bad token means "anonymous", never an error.
    if (this.reflector.getAllAndOverride<boolean>(OPTIONAL_AUTH, targets)) {
      if (!token) return true;
      try {
        const verified = await this.verifier.verify(token);
        const user = await this.identity.findOrCreate(verified);
        if (user.status === 'active') {
          request.user = user;
          request.identity = verified;
        }
      } catch {
        // Anonymous.
      }
      return true;
    }

    if (!token) throw new UnauthorizedException({ code: 'unauthenticated' });

    let verified;
    try {
      verified = await this.verifier.verify(token);
    } catch (error) {
      // Our outage, not a bad token (D014). Nothing is let in: only the status and
      // code differ, so clients retry instead of signing the person out.
      const unavailable = error instanceof VerifierUnavailableError;
      const route = `${request.method} ${request.route?.path ?? 'unknown'}`;
      // Counted per client address; past the limit this is a 429 (SOC-APP-25).
      // Outage failures count too, so a flood can't keep the key fetch busy.
      const retryAfter = await this.refusals.refused(request);
      if (retryAfter !== null) {
        this.securityEvents.emit(SECURITY_EVENTS.throttled, { route, reason: 'refused_token' });
        context.switchToHttp().getResponse<Response>().setHeader('Retry-After', String(retryAfter));
        // Same code as the 401: the token was refused. Clients that see
        // 429 + invalid_token send the person to sign in again (apps/web
        // sessionRefused), so a burst from a shared address is never an error page.
        // An outage keeps its own code, which no client signs out on.
        throw new HttpException(
          { code: unavailable ? 'auth_unavailable' : 'invalid_token' },
          HttpStatus.TOO_MANY_REQUESTS,
        );
      }
      if (unavailable) throw new ServiceUnavailableException({ code: 'auth_unavailable' });
      this.securityEvents.emit(SECURITY_EVENTS.tokenInvalid, { route });
      throw new UnauthorizedException({ code: 'invalid_token' });
    }

    const user = await this.identity.findOrCreate(verified);
    request.user = user;
    request.identity = verified;

    switch (user.status) {
      case 'active':
        // The clients already send `onboarding_required` back to onboarding,
        // which finishes with the profile (F002).
        if (
          this.reflector.getAllAndOverride<boolean>(PROFILE_REQUIRED, targets) &&
          !(await this.identity.hasProfile(user.id))
        ) {
          throw new ForbiddenException({ code: 'onboarding_required' });
        }
        return true;
      case 'pending_onboarding':
        if (this.reflector.getAllAndOverride<boolean>(ALLOW_PENDING_ONBOARDING, targets)) {
          return true;
        }
        throw new ForbiddenException({ code: 'onboarding_required' });
      case 'suspended':
        throw new ForbiddenException({ code: 'account_suspended' });
      case 'deleted':
        throw new UnauthorizedException({ code: 'account_deleted' });
    }
  }
}

import {
  ForbiddenException,
  Inject,
  Injectable,
  UnauthorizedException,
  type CanActivate,
  type ExecutionContext,
} from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { SECURITY_EVENTS, SecurityEvents } from '../common/logging.js';
import { IdentityService } from '../identity/identity.service.js';
import {
  ALLOW_PENDING_ONBOARDING,
  IS_PUBLIC,
  OPTIONAL_AUTH,
  type AuthedRequest,
} from './decorators.js';
import { TOKEN_VERIFIER, type TokenVerifier } from './token-verifier.js';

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
    } catch {
      this.securityEvents.emit(SECURITY_EVENTS.tokenInvalid, {
        route: `${request.method} ${request.route?.path ?? 'unknown'}`,
      });
      throw new UnauthorizedException({ code: 'invalid_token' });
    }

    const user = await this.identity.findOrCreate(verified);
    request.user = user;
    request.identity = verified;

    switch (user.status) {
      case 'active':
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

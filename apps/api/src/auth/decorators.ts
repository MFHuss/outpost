import { createParamDecorator, SetMetadata, type ExecutionContext } from '@nestjs/common';
import type { Request } from 'express';
import type { User } from '../generated/prisma/client.js';
import type { VerifiedIdentity } from './token-verifier.js';

export const IS_PUBLIC = 'outpost:isPublic';
export const ALLOW_PENDING_ONBOARDING = 'outpost:allowPendingOnboarding';
export const OPTIONAL_AUTH = 'outpost:optionalAuth';

/** No token needed. */
export const Public = () => SetMetadata(IS_PUBLIC, true);

/** Works signed out; when a valid token for an active user is sent, @ViewerUser() gets it. */
export const OptionalAuth = () => SetMetadata(OPTIONAL_AUTH, true);

/**
 * Callable by a user still in `pending_onboarding`. Everything else is refused
 * until the 18+ check passes (ADR 0011).
 */
export const AllowPendingOnboarding = () => SetMetadata(ALLOW_PENDING_ONBOARDING, true);

export const PROFILE_REQUIRED = 'outpost:profileRequired';

/**
 * A social write (saving someone, following or making a community, making or
 * joining an event): refused with `onboarding_required` until the person has a
 * profile, so nobody reaches others without a name they can be blocked by (F002).
 */
export const ProfileRequired = () => SetMetadata(PROFILE_REQUIRED, true);

export interface AuthedRequest extends Request {
  user?: User;
  identity?: VerifiedIdentity;
}

export const CurrentUser = createParamDecorator((_data: unknown, ctx: ExecutionContext): User => {
  const user = ctx.switchToHttp().getRequest<AuthedRequest>().user;
  if (!user) throw new Error('CurrentUser used on a route without authentication');
  return user;
});

export const CurrentIdentity = createParamDecorator(
  (_data: unknown, ctx: ExecutionContext): VerifiedIdentity => {
    const identity = ctx.switchToHttp().getRequest<AuthedRequest>().identity;
    if (!identity) throw new Error('CurrentIdentity used on a route without authentication');
    return identity;
  },
);

/** The signed-in user on an @OptionalAuth() route, or undefined. */
export const ViewerUser = createParamDecorator(
  (_data: unknown, ctx: ExecutionContext): User | undefined =>
    ctx.switchToHttp().getRequest<AuthedRequest>().user,
);

import { ForbiddenException, UnauthorizedException } from '@nestjs/common';

/**
 * The same refusal AuthGuard gives an account that is no longer active, for code
 * that locks the user row and looks at the status again inside its transaction.
 */
export function refuseInactive(status: string | undefined): void {
  if (status === 'active') return;
  if (status === 'suspended') throw new ForbiddenException({ code: 'account_suspended' });
  if (status === 'pending_onboarding')
    throw new ForbiddenException({ code: 'onboarding_required' });
  throw new UnauthorizedException({ code: 'account_deleted' });
}

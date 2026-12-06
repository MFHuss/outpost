import {
  ForbiddenException,
  Injectable,
  SetMetadata,
  type CanActivate,
  type ExecutionContext,
} from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import type { AuthedRequest } from '../auth/decorators.js';
import type { Role } from '../generated/prisma/client.js';
import { PrismaService } from '../prisma/prisma.service.js';

export const ROLES = 'outpost:roles';

/** Roles live in the database, not Cognito (ADR 0004). Admins can do anything a moderator can. */
export const Roles = (...roles: Role[]) => SetMetadata(ROLES, roles);

@Injectable()
export class RolesGuard implements CanActivate {
  constructor(
    private readonly reflector: Reflector,
    private readonly prisma: PrismaService,
  ) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const required = this.reflector.getAllAndOverride<Role[] | undefined>(ROLES, [
      context.getHandler(),
      context.getClass(),
    ]);
    if (!required?.length) return true;
    const user = context.switchToHttp().getRequest<AuthedRequest>().user;
    if (!user) throw new ForbiddenException({ code: 'forbidden' });
    const roles = await this.prisma.userRole.findMany({ where: { userId: user.id } });
    const has = roles.some((r) => r.role === 'admin' || required.includes(r.role));
    if (!has) throw new ForbiddenException({ code: 'forbidden' });
    return true;
  }
}

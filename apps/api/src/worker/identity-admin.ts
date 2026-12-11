import {
  AdminDeleteUserCommand,
  AdminGetUserCommand,
  CognitoIdentityProviderClient,
  UserNotFoundException,
} from '@aws-sdk/client-cognito-identity-provider';
import { Inject, Injectable } from '@nestjs/common';
import { PinoLogger } from 'nestjs-pino';
import type { Logger } from 'nestjs-pino';
import { PrismaService } from '../prisma/prisma.service.js';

/** Admin operations on the identity provider, behind one interface. */
export interface IdentityAdmin {
  /** The user's `sub`, or null if there is no such user. */
  subOf(username: string): Promise<string | null>;
  /** Idempotent: deleting a user that is already gone succeeds. */
  deleteUser(username: string): Promise<void>;
}

export const IDENTITY_ADMIN = Symbol('IDENTITY_ADMIN');

export class CognitoIdentityAdmin implements IdentityAdmin {
  private readonly client: CognitoIdentityProviderClient;

  constructor(
    region: string,
    private readonly userPoolId: string,
  ) {
    this.client = new CognitoIdentityProviderClient({ region });
  }

  /**
   * Reads the `sub` attribute with AdminGetUser. The worker role needs
   * `cognito-idp:AdminGetUser` as well as AdminDeleteUser. UNVERIFIED against
   * a live pool: that `sub` is in UserAttributes for federated users too.
   */
  async subOf(username: string): Promise<string | null> {
    try {
      const user = await this.client.send(
        new AdminGetUserCommand({ UserPoolId: this.userPoolId, Username: username }),
      );
      return user.UserAttributes?.find((a) => a.Name === 'sub')?.Value ?? null;
    } catch (error) {
      if (error instanceof UserNotFoundException) return null;
      throw error;
    }
  }

  async deleteUser(username: string): Promise<void> {
    try {
      await this.client.send(
        new AdminDeleteUserCommand({ UserPoolId: this.userPoolId, Username: username }),
      );
    } catch (error) {
      if (error instanceof UserNotFoundException) return;
      throw error;
    }
  }
}

/** Local development: there is no Cognito user to delete. Local usernames are the sub. */
export class LocalIdentityAdmin implements IdentityAdmin {
  constructor(private readonly logger: Logger) {}

  async subOf(username: string): Promise<string | null> {
    return username;
  }

  async deleteUser(username: string): Promise<void> {
    this.logger.log(`Local mode: no identity provider user to delete for ${username}`);
  }
}

/**
 * Removes a sign-in from the identity provider only when the database agrees
 * (security review WRK-7). A message alone is not enough: anyone who could put
 * one on the identity queue could otherwise delete any user. Both must hold:
 * - the account the message names is gone (deleted, or removed by the age check);
 * - no live account signs in with that identity. Its `sub` is read from the
 *   provider, so a message can't pair a removed account with someone else's
 *   username. Someone who signed up again with the same sign-in keeps it.
 */
@Injectable()
export class IdentityRemoval {
  constructor(
    private readonly prisma: PrismaService,
    @Inject(IDENTITY_ADMIN) private readonly admin: IdentityAdmin,
    private readonly logger: PinoLogger,
  ) {
    logger.setContext(IdentityRemoval.name);
  }

  async remove(
    reason: 'deleted' | 'underage',
    { userId, cognitoUsername }: { userId: string; cognitoUsername: string },
  ): Promise<void> {
    const user = await this.prisma.user.findUnique({ where: { id: userId } });
    const accountGone =
      reason === 'deleted'
        ? user?.status === 'deleted'
        : !user &&
          (await this.prisma.auditLogEntry.count({
            where: { action: 'user.rejected_underage', subjectId: userId },
          })) > 0;
    if (!accountGone) {
      this.logger.warn({ userId, reason }, 'Identity removal refused: the account is not gone');
      return;
    }
    const sub = await this.admin.subOf(cognitoUsername);
    if (sub === null) return; // Already removed.
    if (await this.prisma.user.count({ where: { cognitoSub: sub } })) {
      this.logger.warn({ userId, reason }, 'Identity removal refused: a live account uses it');
      return;
    }
    await this.admin.deleteUser(cognitoUsername);
  }
}

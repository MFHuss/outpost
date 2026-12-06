import {
  AdminDeleteUserCommand,
  CognitoIdentityProviderClient,
  UserNotFoundException,
} from '@aws-sdk/client-cognito-identity-provider';
import type { Logger } from 'nestjs-pino';

/** Admin operations on the identity provider, behind one interface. */
export interface IdentityAdmin {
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

/** Local development: there is no Cognito user to delete. */
export class LocalIdentityAdmin implements IdentityAdmin {
  constructor(private readonly logger: Logger) {}

  async deleteUser(username: string): Promise<void> {
    this.logger.log(`Local mode: no identity provider user to delete for ${username}`);
  }
}

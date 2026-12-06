import { Body, Controller, HttpCode, Inject, Post } from '@nestjs/common';
import { ApiExcludeController } from '@nestjs/swagger';
import { createHash } from 'node:crypto';
import { z } from 'zod';
import { ZodBody } from '../common/zod-body.pipe.js';
import { Public } from './decorators.js';
import { TOKEN_VERIFIER, type LocalTokenVerifier } from './token-verifier.js';

/**
 * Stands in for Cognito on a developer's machine: any email signs in, and the
 * same email always gets the same `sub`. Only registered when AUTH_MODE=local,
 * which config validation refuses outside APP_ENV=local.
 */
@ApiExcludeController()
@Controller('local-auth')
export class LocalAuthController {
  constructor(@Inject(TOKEN_VERIFIER) private readonly verifier: LocalTokenVerifier) {}

  @Post('token')
  @HttpCode(200)
  @Public()
  async token(@Body(new ZodBody(z.object({ email: z.email() }))) body: { email: string }) {
    const email = body.email.toLowerCase();
    const sub = `local-${createHash('sha256').update(email).digest('hex').slice(0, 24)}`;
    return { idToken: await this.verifier.sign({ sub, email }) };
  }
}

import { DecryptCommand, EncryptCommand, KMSClient } from '@aws-sdk/client-kms';
import { ServiceUnavailableException } from '@nestjs/common';
import { createCipheriv, createDecipheriv, randomBytes } from 'node:crypto';
import type { Env } from '../config/env.js';

/**
 * Application-layer encryption for sensitive columns (ADR 0008). Values are
 * small (a tag id), so KMS encrypts them directly; no data keys to manage.
 * The context binds a ciphertext to its owner, so it can't be copied to another row.
 */
export interface FieldCipher {
  encrypt(plaintext: string, context: Record<string, string>): Promise<string>;
  decrypt(ciphertext: string, context: Record<string, string>): Promise<string>;
}

export const FIELD_CIPHER = Symbol('FIELD_CIPHER');

export class KmsFieldCipher implements FieldCipher {
  private readonly client: KMSClient;

  constructor(
    region: string,
    private readonly keyId: string,
  ) {
    this.client = new KMSClient({ region });
  }

  async encrypt(plaintext: string, context: Record<string, string>): Promise<string> {
    const res = await this.client.send(
      new EncryptCommand({
        KeyId: this.keyId,
        Plaintext: Buffer.from(plaintext, 'utf8'),
        EncryptionContext: context,
      }),
    );
    return `kms:${Buffer.from(res.CiphertextBlob!).toString('base64')}`;
  }

  async decrypt(ciphertext: string, context: Record<string, string>): Promise<string> {
    const res = await this.client.send(
      new DecryptCommand({
        CiphertextBlob: Buffer.from(ciphertext.replace(/^kms:/, ''), 'base64'),
        EncryptionContext: context,
      }),
    );
    return Buffer.from(res.Plaintext!).toString('utf8');
  }
}

/** AES-256-GCM with a key from the environment. Developer machines only. */
export class LocalFieldCipher implements FieldCipher {
  private readonly key: Buffer;

  constructor(base64Key: string) {
    this.key = Buffer.from(base64Key, 'base64');
  }

  private aad(context: Record<string, string>) {
    return Buffer.from(JSON.stringify(Object.entries(context).sort()), 'utf8');
  }

  async encrypt(plaintext: string, context: Record<string, string>): Promise<string> {
    const iv = randomBytes(12);
    const cipher = createCipheriv('aes-256-gcm', this.key, iv);
    cipher.setAAD(this.aad(context));
    const body = Buffer.concat([cipher.update(plaintext, 'utf8'), cipher.final()]);
    return `local:${Buffer.concat([iv, cipher.getAuthTag(), body]).toString('base64')}`;
  }

  async decrypt(ciphertext: string, context: Record<string, string>): Promise<string> {
    const raw = Buffer.from(ciphertext.replace(/^local:/, ''), 'base64');
    const decipher = createDecipheriv('aes-256-gcm', this.key, raw.subarray(0, 12));
    decipher.setAAD(this.aad(context));
    decipher.setAuthTag(raw.subarray(12, 28));
    return Buffer.concat([decipher.update(raw.subarray(28)), decipher.final()]).toString('utf8');
  }
}

/** No encryption configured: the feature that needs it reports itself unavailable. */
export class UnavailableFieldCipher implements FieldCipher {
  private fail(): never {
    throw new ServiceUnavailableException({ code: 'feature_unavailable' });
  }
  async encrypt(): Promise<string> {
    return this.fail();
  }
  async decrypt(): Promise<string> {
    return this.fail();
  }
}

export function createFieldCipher(env: Env): FieldCipher {
  if (env.FIELD_ENCRYPTION === 'kms')
    return new KmsFieldCipher(env.AWS_REGION, env.FIELD_ENCRYPTION_KEY_ID!);
  if (env.FIELD_ENCRYPTION === 'local') return new LocalFieldCipher(env.LOCAL_FIELD_KEY!);
  return new UnavailableFieldCipher();
}

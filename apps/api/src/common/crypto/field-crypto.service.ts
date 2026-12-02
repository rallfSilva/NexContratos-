import { createCipheriv, createDecipheriv, createHmac, randomBytes } from 'node:crypto';
import { Inject, Injectable } from '@nestjs/common';
import { ENV } from '../../config/config.module';
import type { Env } from '../../config/env';
import { ProblemException } from '../problem/problem.exception';

const VERSION = 'v1';

/**
 * Cifra campos sensíveis (CPF, agência, conta, chave PIX) com AES-256-GCM antes de gravar.
 * Formato: `v1.<iv>.<tag>.<texto cifrado>` em base64url. O `blindIndex` (HMAC-SHA256 com chave
 * derivada) permite buscar e garantir unicidade sem guardar o valor em claro.
 */
@Injectable()
export class FieldCrypto {
  private readonly key: Buffer | null;
  private readonly indexKey: Buffer | null;

  constructor(@Inject(ENV) env: Env) {
    this.key = env.DATA_ENCRYPTION_KEY ? Buffer.from(env.DATA_ENCRYPTION_KEY, 'base64') : null;
    this.indexKey = this.key
      ? createHmac('sha256', this.key).update('nexmind:blind-index').digest()
      : null;
  }

  get available(): boolean {
    return this.key !== null;
  }

  encrypt(plain: string): string {
    const key = this.requireKey();
    const iv = randomBytes(12);
    const cipher = createCipheriv('aes-256-gcm', key, iv);
    const data = Buffer.concat([cipher.update(plain, 'utf8'), cipher.final()]);
    const tag = cipher.getAuthTag();
    return [VERSION, iv, tag, data]
      .map((p) => (typeof p === 'string' ? p : p.toString('base64url')))
      .join('.');
  }

  decrypt(payload: string): string {
    const key = this.requireKey();
    const [version, iv, tag, data] = payload.split('.');
    if (version !== VERSION || !iv || !tag || !data)
      throw new Error('valor cifrado em formato desconhecido');
    const decipher = createDecipheriv('aes-256-gcm', key, Buffer.from(iv, 'base64url'));
    decipher.setAuthTag(Buffer.from(tag, 'base64url'));
    return Buffer.concat([
      decipher.update(Buffer.from(data, 'base64url')),
      decipher.final(),
    ]).toString('utf8');
  }

  blindIndex(value: string): string {
    if (!this.indexKey) this.requireKey();
    return createHmac('sha256', this.indexKey!).update(value).digest('hex');
  }

  private requireKey(): Buffer {
    if (!this.key) {
      throw new ProblemException(
        'unavailable',
        'A chave de cifragem de dados pessoais (DATA_ENCRYPTION_KEY) não está configurada.',
      );
    }
    return this.key;
  }
}

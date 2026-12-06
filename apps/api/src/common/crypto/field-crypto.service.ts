import { createCipheriv, createDecipheriv, createHmac, randomBytes } from 'node:crypto';
import { Inject, Injectable } from '@nestjs/common';
import { ENV } from '../../config/config.module';
import type { Env } from '../../config/env';
import { ProblemException } from '../problem/problem.exception';

type CryptoEnv = Pick<
  Env,
  | 'DATA_ENCRYPTION_KEY'
  | 'DATA_ENCRYPTION_KEY_ID'
  | 'DATA_ENCRYPTION_PREVIOUS_KEYS'
  | 'DATA_ENCRYPTION_INDEX_KEY_ID'
>;

/**
 * Cifra campos sensíveis (CPF, agência, conta, chave PIX) com AES-256-GCM antes de gravar.
 *
 * Formato atual: `v2.<id da chave>.<iv>.<tag>.<texto cifrado>` (base64url). O identificador
 * permite girar a chave: a nova chave cifra, as anteriores (`DATA_ENCRYPTION_PREVIOUS_KEYS`) só
 * decifram, e `needsRotation` aponta o que ainda precisa ser recifrado. O formato `v1` (sem
 * identificador, da fase 03) continua legível: tenta a chave atual e depois as anteriores.
 *
 * O `blindIndex` (HMAC-SHA256 com chave derivada) permite buscar e garantir unicidade sem guardar
 * o valor em claro; ele usa a chave de `DATA_ENCRYPTION_INDEX_KEY_ID` (padrão: a atual), para a
 * rotação não quebrar a busca enquanto os índices não forem recalculados.
 */
@Injectable()
export class FieldCrypto {
  private readonly keyId: string;
  private readonly keys = new Map<string, Buffer>();
  private readonly indexKey: Buffer | null;

  constructor(@Inject(ENV) env: CryptoEnv) {
    this.keyId = env.DATA_ENCRYPTION_KEY_ID ?? 'k1';
    if (env.DATA_ENCRYPTION_KEY) {
      this.keys.set(this.keyId, Buffer.from(env.DATA_ENCRYPTION_KEY, 'base64'));
    }
    for (const pair of env.DATA_ENCRYPTION_PREVIOUS_KEYS?.split(',') ?? []) {
      const [id, value] = pair.split(':');
      if (id && value && !this.keys.has(id)) this.keys.set(id, Buffer.from(value, 'base64'));
    }
    const indexSource = this.keys.get(env.DATA_ENCRYPTION_INDEX_KEY_ID ?? this.keyId) ?? null;
    this.indexKey = indexSource
      ? createHmac('sha256', indexSource).update('nexmind:blind-index').digest()
      : null;
  }

  get available(): boolean {
    return this.keys.has(this.keyId);
  }

  get currentKeyId(): string {
    return this.keyId;
  }

  encrypt(plain: string): string {
    const key = this.requireKey();
    const iv = randomBytes(12);
    const cipher = createCipheriv('aes-256-gcm', key, iv);
    const data = Buffer.concat([cipher.update(plain, 'utf8'), cipher.final()]);
    const tag = cipher.getAuthTag();
    return [
      'v2',
      this.keyId,
      iv.toString('base64url'),
      tag.toString('base64url'),
      data.toString('base64url'),
    ].join('.');
  }

  decrypt(payload: string): string {
    this.requireKey();
    const parts = payload.split('.');
    if (parts[0] === 'v2' && parts.length === 5) {
      const key = this.keys.get(parts[1]!);
      if (!key) throw new Error(`chave de cifragem "${parts[1]}" não configurada`);
      return this.open(key, parts[2]!, parts[3]!, parts[4]!);
    }
    if (parts[0] === 'v1' && parts.length === 4) {
      // Sem identificador: a chave atual primeiro, depois as anteriores.
      for (const key of this.keys.values()) {
        try {
          return this.open(key, parts[1]!, parts[2]!, parts[3]!);
        } catch {
          // tenta a próxima
        }
      }
      throw new Error('nenhuma chave configurada decifra este valor');
    }
    throw new Error('valor cifrado em formato desconhecido');
  }

  /** O valor foi cifrado com outra chave (ou no formato antigo) e deve ser recifrado. */
  needsRotation(payload: string): boolean {
    const parts = payload.split('.');
    return !(parts[0] === 'v2' && parts[1] === this.keyId);
  }

  /** Decifra com a chave antiga e cifra com a atual. */
  rotate(payload: string): string {
    return this.needsRotation(payload) ? this.encrypt(this.decrypt(payload)) : payload;
  }

  blindIndex(value: string): string {
    if (!this.indexKey) this.requireKey();
    return createHmac('sha256', this.indexKey!).update(value).digest('hex');
  }

  private open(key: Buffer, iv: string, tag: string, data: string): string {
    const decipher = createDecipheriv('aes-256-gcm', key, Buffer.from(iv, 'base64url'));
    decipher.setAuthTag(Buffer.from(tag, 'base64url'));
    return Buffer.concat([
      decipher.update(Buffer.from(data, 'base64url')),
      decipher.final(),
    ]).toString('utf8');
  }

  private requireKey(): Buffer {
    const key = this.keys.get(this.keyId);
    if (!key) {
      throw new ProblemException(
        'unavailable',
        'A chave de cifragem de dados pessoais (DATA_ENCRYPTION_KEY) não está configurada.',
      );
    }
    return key;
  }
}

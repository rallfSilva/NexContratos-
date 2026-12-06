import { createCipheriv, randomBytes } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { FieldCrypto } from './field-crypto.service';

const key = () => randomBytes(32).toString('base64');

/** Valor no formato da fase 03 (`v1`, sem identificador de chave). */
function legacy(plain: string, base64Key: string): string {
  const iv = randomBytes(12);
  const cipher = createCipheriv('aes-256-gcm', Buffer.from(base64Key, 'base64'), iv);
  const data = Buffer.concat([cipher.update(plain, 'utf8'), cipher.final()]);
  return ['v1', iv, cipher.getAuthTag(), data]
    .map((p) => (typeof p === 'string' ? p : p.toString('base64url')))
    .join('.');
}

describe('FieldCrypto com rotação de chave', () => {
  it('cifra com o identificador da chave atual e lê o formato antigo', () => {
    const k1 = key();
    const crypto = new FieldCrypto({
      DATA_ENCRYPTION_KEY: k1,
      DATA_ENCRYPTION_KEY_ID: 'k1',
    } as never);
    const sealed = crypto.encrypt('12345678909');
    expect(sealed.startsWith('v2.k1.')).toBe(true);
    expect(crypto.decrypt(sealed)).toBe('12345678909');
    expect(crypto.decrypt(legacy('segredo', k1))).toBe('segredo');
    expect(crypto.needsRotation(legacy('segredo', k1))).toBe(true);
    expect(crypto.needsRotation(sealed)).toBe(false);
  });

  it('gira a chave: a nova cifra, a anterior só decifra, e o índice cego se mantém', () => {
    const k1 = key();
    const k2 = key();
    const before = new FieldCrypto({
      DATA_ENCRYPTION_KEY: k1,
      DATA_ENCRYPTION_KEY_ID: 'k1',
    } as never);
    const old = before.encrypt('conta 123');
    const after = new FieldCrypto({
      DATA_ENCRYPTION_KEY: k2,
      DATA_ENCRYPTION_KEY_ID: 'k2',
      DATA_ENCRYPTION_PREVIOUS_KEYS: `k1:${k1}`,
      DATA_ENCRYPTION_INDEX_KEY_ID: 'k1',
    } as never);
    expect(after.decrypt(old)).toBe('conta 123');
    expect(after.needsRotation(old)).toBe(true);
    const rotated = after.rotate(old);
    expect(rotated.startsWith('v2.k2.')).toBe(true);
    expect(after.decrypt(rotated)).toBe('conta 123');
    expect(after.blindIndex('12345678909')).toBe(before.blindIndex('12345678909'));
    const withoutOld = new FieldCrypto({
      DATA_ENCRYPTION_KEY: k2,
      DATA_ENCRYPTION_KEY_ID: 'k2',
    } as never);
    expect(() => withoutOld.decrypt(old)).toThrow(/k1/);
  });

  it('sem chave configurada responde indisponível', () => {
    const crypto = new FieldCrypto({} as never);
    expect(crypto.available).toBe(false);
    expect(() => crypto.encrypt('x')).toThrow();
  });
});

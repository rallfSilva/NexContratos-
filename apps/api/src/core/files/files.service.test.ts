import { describe, expect, it, vi } from 'vitest';
import type { Env } from '../../config/env';
import type { TenantRequestContext } from '../auth/auth.types';
import type { EntitlementsService } from '../access/entitlements.service';
import type { OutboxService } from '../outbox/outbox.service';
import { FILE_SCAN_REQUESTED, FilesService } from './files.service';
import { MIME } from './file-type';
import { BOA_VISTA, buildJpeg } from './testing/fixtures';
import { stripImageMetadata } from './image-metadata';

const tenant = { tenantId: 't1', userId: 'u1' } as TenantRequestContext;

function setup(mode: 'off' | 'worker', overLimit = false, nodeEnv = 'test') {
  const put = vi.fn(async () => undefined);
  const assertLimit = vi.fn(async () => {
    if (overLimit) throw new Error('limitReached');
  });
  const publish = vi.fn(async () => undefined);
  const execute = vi.fn(async () => ({ rows: [] }));
  const service = new FilesService(
    { bucket: 'b', put, get: vi.fn() },
    { ANTIVIRUS_MODE: mode, NODE_ENV: nodeEnv } as unknown as Env,
    { publish } as unknown as OutboxService,
    { assertLimit } as unknown as EntitlementsService,
  );
  const tx = { execute } as never;
  return { service, put, publish, tx, assertLimit };
}

describe('FilesService', () => {
  it('envio externo em produção sem antivírus é recusado antes de guardar', async () => {
    const { service, put, tx } = setup('off', false, 'production');
    await expect(
      service.store(
        tx,
        tenant,
        { buffer: buildJpeg(), originalName: 'a.jpg' },
        { allowed: [MIME.jpeg], maxBytes: 1_000_000, origin: 'external' },
      ),
    ).rejects.toMatchObject({ code: 'unavailable' });
    expect(put).not.toHaveBeenCalled();
  });

  it('envio externo com antivírus no worker fica pendente até a verificação', async () => {
    const { service, publish, tx } = setup('worker', false, 'production');
    const out = await service.store(
      tx,
      tenant,
      { buffer: buildJpeg(), originalName: 'a.jpg' },
      { allowed: [MIME.jpeg], maxBytes: 1_000_000, origin: 'external' },
    );
    expect(out.status).toBe('pending');
    expect(publish).toHaveBeenCalledWith(tx, tenant, FILE_SCAN_REQUESTED, { fileId: out.id });
  });

  it('acima do armazenamento contratado, recusa antes de enviar o arquivo', async () => {
    const { service, put, tx, assertLimit } = setup('off', true);
    const buffer = buildJpeg();
    await expect(
      service.store(
        tx,
        tenant,
        { buffer, originalName: 'a.jpg' },
        { allowed: [MIME.jpeg], maxBytes: 1_000_000 },
      ),
    ).rejects.toThrow('limitReached');
    expect(assertLimit).toHaveBeenCalledWith(tx, 't1', 'storage_bytes', expect.any(Number));
    expect(put).not.toHaveBeenCalled();
  });

  it('com antivírus no worker, guarda como pendente e pede a verificação', async () => {
    const { service, publish, tx } = setup('worker');
    const out = await service.store(
      tx,
      tenant,
      { buffer: buildJpeg(), originalName: 'a.jpg' },
      { allowed: [MIME.jpeg], maxBytes: 1_000_000 },
    );
    expect(out.status).toBe('pending');
    expect(publish).toHaveBeenCalledWith(tx, tenant, FILE_SCAN_REQUESTED, { fileId: out.id });
  });

  it('sem antivírus, libera na hora e não publica nada', async () => {
    const { service, publish, tx } = setup('off');
    const out = await service.store(
      tx,
      tenant,
      { buffer: buildJpeg(), originalName: 'a.jpg' },
      { allowed: [MIME.jpeg], maxBytes: 1_000_000 },
    );
    expect(out.status).toBe('stored');
    expect(out.sha256).toBe(out.receivedSha256);
    expect(publish).not.toHaveBeenCalled();
  });

  it('guarda o conteúdo tratado e registra os dois hashes', async () => {
    const { service, put, tx } = setup('off');
    const original = buildJpeg(BOA_VISTA);
    const out = await service.store(
      tx,
      tenant,
      { buffer: original, originalName: 'a.jpg' },
      {
        allowed: [MIME.jpeg],
        maxBytes: 1_000_000,
        prepare: (buf, mime) => stripImageMetadata(buf, mime),
      },
    );
    expect(out.sha256).not.toBe(out.receivedSha256);
    expect(out.sizeBytes).toBeLessThan(original.length);
    expect(put).toHaveBeenCalledWith(expect.any(String), expect.any(Buffer), MIME.jpeg);
  });

  it('recusa formato fora da lista, citando os aceitos', async () => {
    const { service, tx } = setup('off');
    const error = (await service
      .store(
        tx,
        tenant,
        { buffer: buildJpeg(), originalName: 'a.jpg' },
        { allowed: [MIME.pdf, MIME.png], maxBytes: 1_000_000 },
      )
      .catch((e: unknown) => e)) as { extensions: unknown };
    expect(JSON.stringify(error.extensions)).toContain('formato não aceito (envie PDF, PNG)');
  });
});

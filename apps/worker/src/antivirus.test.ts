import { randomUUID } from 'node:crypto';
import { type AddressInfo, createServer, type Server } from 'node:net';
import { Readable } from 'node:stream';
import { createDatabase } from '@nexmind/database';
import { startTestDatabase, type TestDatabase } from '@nexmind/database/testing';
import pg from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { clamdScan, parseClamdReply, processFileScan, type FileScanDeps } from './antivirus.js';

const EICAR = 'X5O!P%@AP[4\\PZX54(P^)7CC)7}$EICAR-STANDARD-ANTIVIRUS-TEST-FILE!$H+H*';

/** clamd falso: recebe o INSTREAM, remonta o conteúdo e responde como o real. */
function fakeClamd(): Promise<{ server: Server; port: number; received: Buffer[] }> {
  const received: Buffer[] = [];
  const server = createServer((socket) => {
    let buf = Buffer.alloc(0);
    socket.on('data', (d: Buffer) => {
      buf = Buffer.concat([buf, d]);
      const cmd = 'zINSTREAM\0';
      if (buf.length < cmd.length) return;
      let o = cmd.length;
      const parts: Buffer[] = [];
      while (o + 4 <= buf.length) {
        const n = buf.readUInt32BE(o);
        if (n === 0) {
          const content = Buffer.concat(parts);
          received.push(content);
          socket.end(
            content.includes(EICAR) ? 'stream: Eicar-Test-Signature FOUND\0' : 'stream: OK\0',
          );
          return;
        }
        if (o + 4 + n > buf.length) return;
        parts.push(buf.subarray(o + 4, o + 4 + n));
        o += 4 + n;
      }
    });
  });
  return new Promise((resolve) =>
    server.listen(0, '127.0.0.1', () =>
      resolve({ server, port: (server.address() as AddressInfo).port, received }),
    ),
  );
}

describe('protocolo do clamd', () => {
  it('interpreta as respostas', () => {
    expect(parseClamdReply('stream: OK')).toEqual({ clean: true });
    expect(parseClamdReply('stream: Win.Test.EICAR_HDB-1 FOUND')).toEqual({
      clean: false,
      signature: 'Win.Test.EICAR_HDB-1',
    });
    expect(() => parseClamdReply('INSTREAM size limit exceeded. ERROR')).toThrow(/inesperada/);
  });

  it('envia o conteúdo em blocos e lê o resultado', async () => {
    const clamd = await fakeClamd();
    const opts = { host: '127.0.0.1', port: clamd.port, timeoutMs: 5_000 };
    const big = Buffer.alloc(200_000, 7);
    expect(await clamdScan(opts, Readable.from([big]))).toEqual({ clean: true });
    expect(clamd.received[0]!.equals(big)).toBe(true);
    expect(await clamdScan(opts, Readable.from([Buffer.from(EICAR)]))).toEqual({
      clean: false,
      signature: 'Eicar-Test-Signature',
    });
    clamd.server.close();
  });

  it('falha quando o antivírus não está no ar', async () => {
    await expect(
      clamdScan(
        { host: '127.0.0.1', port: 1, timeoutMs: 2_000 },
        Readable.from([Buffer.from('x')]),
      ),
    ).rejects.toThrow();
  });
});

let db: TestDatabase;
let app: ReturnType<typeof createDatabase>;
let su: pg.Pool;
let norte: string;
let userId: string;

beforeAll(async () => {
  db = await startTestDatabase();
  app = createDatabase({ connectionString: db.appUrl, max: 3 });
  su = new pg.Pool({ connectionString: db.superuserUrl, max: 1 });
  norte = db.tenants.find((t) => t.slug === 'exemplo-norte')!.id;
  userId = (
    await su.query<{ id: string }>(
      `select id from core.users where email = 'fiscal.tecnico@norte.exemplo.invalid'`,
    )
  ).rows[0]!.id;
}, 180_000);

afterAll(async () => {
  await app?.pool.end();
  await su?.end();
  await db?.stop();
});

async function pendingFile(content: string) {
  const id = randomUUID();
  await su.query(
    `insert into core.files (id, tenant_id, bucket, object_key, original_name, mime_type,
       size_bytes, sha256, status, created_by, updated_by)
     values ($1, $2, 'b', $3, 'foto.jpg', 'image/jpeg', $4, null, 'pending', $5, $5)`,
    [id, norte, `${norte}/k/${id}`, content.length, userId],
  );
  return id;
}

function deps(objects: Map<string, string>): FileScanDeps & { deleted: string[] } {
  const deleted: string[] = [];
  return {
    deleted,
    getObject: async (_b, key) => Readable.from([Buffer.from(objects.get(key)!)]),
    deleteObject: async (_b, key) => {
      deleted.push(key);
    },
    scan: async (content) => {
      const chunks: Buffer[] = [];
      for await (const c of content) chunks.push(c as Buffer);
      return Buffer.concat(chunks).toString().includes(EICAR)
        ? { clean: false, signature: 'Eicar-Test-Signature' }
        : { clean: true };
    },
  };
}

const statusOf = async (id: string) =>
  (await su.query<{ status: string }>('select status from core.files where id = $1', [id])).rows[0]!
    .status;

describe('verificação de arquivos pendentes', () => {
  it('libera o arquivo limpo; repetir o job não refaz nada', async () => {
    const id = await pendingFile('conteúdo limpo');
    const d = deps(new Map([[`${norte}/k/${id}`, 'conteúdo limpo']]));
    expect(await processFileScan(app.pool, d, { tenantId: norte, fileId: id })).toEqual({
      outcome: 'stored',
    });
    expect(await statusOf(id)).toBe('stored');
    expect(await processFileScan(app.pool, d, { tenantId: norte, fileId: id })).toEqual({
      outcome: 'skipped',
    });
  });

  it('barra o infectado, apaga do bucket e avisa quem enviou', async () => {
    const id = await pendingFile(EICAR);
    const d = deps(new Map([[`${norte}/k/${id}`, EICAR]]));
    const out = await processFileScan(app.pool, d, { tenantId: norte, fileId: id });
    expect(out).toEqual({ outcome: 'rejected', signature: 'Eicar-Test-Signature' });
    expect(await statusOf(id)).toBe('rejected');
    expect(d.deleted).toEqual([`${norte}/k/${id}`]);
    const { rows } = await su.query<{ body: string }>(
      `select body from core.notifications
       where user_id = $1 and type = 'seguranca.arquivo_barrado'`,
      [userId],
    );
    expect(rows[0]!.body).toContain('Eicar-Test-Signature');
  });

  it('não enxerga arquivo de outro órgão', async () => {
    const id = await pendingFile('x');
    const sul = db.tenants.find((t) => t.slug === 'exemplo-sul')!.id;
    const d = deps(new Map());
    expect(await processFileScan(app.pool, d, { tenantId: sul, fileId: id })).toEqual({
      outcome: 'skipped',
    });
    expect(await statusOf(id)).toBe('pending');
  });
});

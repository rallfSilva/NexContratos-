import { connect } from 'node:net';
import type { Readable } from 'node:stream';
import type { Pool, PoolClient } from 'pg';
import { createInAppNotification } from './in-app.js';

export type ScanResult = { clean: true } | { clean: false; signature: string };

/**
 * Verifica um conteúdo no clamd pelo comando INSTREAM: blocos de até 64 KiB precedidos do
 * tamanho (4 bytes, big-endian) e um bloco vazio no fim. A resposta é "stream: OK" ou
 * "stream: <assinatura> FOUND". Qualquer outra coisa (erro, limite excedido) é falha.
 */
export function clamdScan(
  opts: { host: string; port: number; timeoutMs: number },
  content: Readable,
): Promise<ScanResult> {
  return new Promise((resolve, reject) => {
    const socket = connect({ host: opts.host, port: opts.port });
    const chunks: Buffer[] = [];
    let settled = false;
    const finish = (err: Error | null, result?: ScanResult) => {
      if (settled) return;
      settled = true;
      socket.destroy();
      content.destroy();
      if (err) reject(err);
      else resolve(result!);
    };
    socket.setTimeout(opts.timeoutMs, () => finish(new Error('antivírus não respondeu a tempo')));
    socket.on('error', (err) => finish(err));
    socket.on('data', (d: Buffer) => chunks.push(d));
    socket.on('end', () => {
      const reply = Buffer.concat(chunks).toString('utf8').replace(/\0/g, '').trim();
      try {
        finish(null, parseClamdReply(reply));
      } catch (err) {
        finish(err as Error);
      }
    });
    socket.on('connect', () => {
      socket.write('zINSTREAM\0');
      content.on('data', (chunk: Buffer) => {
        for (let o = 0; o < chunk.length; o += 65_536) {
          const part = chunk.subarray(o, o + 65_536);
          const size = Buffer.alloc(4);
          size.writeUInt32BE(part.length);
          if (!socket.write(Buffer.concat([size, part]))) {
            content.pause();
            socket.once('drain', () => content.resume());
          }
        }
      });
      content.on('end', () => socket.write(Buffer.alloc(4)));
      content.on('error', (err) => finish(err));
    });
  });
}

export function parseClamdReply(reply: string): ScanResult {
  if (/^stream: OK$/.test(reply)) return { clean: true };
  const found = reply.match(/^stream: (.+) FOUND$/);
  if (found) return { clean: false, signature: found[1]! };
  throw new Error(`resposta inesperada do antivírus: ${reply.slice(0, 200)}`);
}

export interface FileScanDeps {
  getObject(bucket: string, key: string): Promise<Readable>;
  deleteObject(bucket: string, key: string): Promise<void>;
  scan(content: Readable): Promise<ScanResult>;
}

export type FileScanOutcome = 'stored' | 'rejected' | 'skipped';

/**
 * Processa o pedido de verificação de um arquivo pendente: baixa do bucket, passa no antivírus e
 * libera (stored) ou barra (rejected). Arquivo barrado sai do bucket e quem enviou é avisado.
 * Repetir o job é seguro: só arquivos ainda pendentes são verificados.
 */
export async function processFileScan(
  pool: Pool,
  deps: FileScanDeps,
  job: { tenantId: string; fileId: string },
): Promise<{ outcome: FileScanOutcome; signature?: string }> {
  const file = await withTenant(pool, job.tenantId, async (client) => {
    const { rows } = await client.query<{
      bucket: string;
      object_key: string;
      original_name: string;
      status: string;
      created_by: string | null;
    }>(
      `select bucket, object_key, original_name, status, created_by from core.files
       where id = $1 and deleted_at is null`,
      [job.fileId],
    );
    return rows[0];
  });
  if (!file || file.status !== 'pending') return { outcome: 'skipped' };

  const result = await deps.scan(await deps.getObject(file.bucket, file.object_key));
  const status = result.clean ? 'stored' : 'rejected';
  const updated = await withTenant(pool, job.tenantId, async (client) => {
    const res = await client.query(
      `update core.files set status = $2 where id = $1 and status = 'pending'`,
      [job.fileId, status],
    );
    return res.rowCount === 1;
  });
  if (!updated) return { outcome: 'skipped' };
  if (result.clean) return { outcome: 'stored' };

  await deps.deleteObject(file.bucket, file.object_key);
  if (file.created_by) {
    await createInAppNotification(pool, {
      tenantId: job.tenantId,
      userId: file.created_by,
      type: 'seguranca.arquivo_barrado',
      title: 'Arquivo barrado pelo antivírus',
      body: `O arquivo "${file.original_name}" foi barrado pelo antivírus (${result.signature}) e não ficará disponível para download.`,
    });
  }
  return { outcome: 'rejected', signature: result.signature };
}

async function withTenant<T>(
  pool: Pool,
  tenantId: string,
  work: (client: PoolClient) => Promise<T>,
): Promise<T> {
  const client = await pool.connect();
  try {
    await client.query('begin');
    await client.query("select set_config('app.tenant_id', $1, true)", [tenantId]);
    const out = await work(client);
    await client.query('commit');
    return out;
  } catch (error) {
    await client.query('rollback').catch(() => undefined);
    throw error;
  } finally {
    client.release();
  }
}

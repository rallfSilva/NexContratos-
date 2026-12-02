import { createHash } from 'node:crypto';
import type { Readable } from 'node:stream';
import { Inject, Injectable } from '@nestjs/common';
import { type Transaction, sql } from '@nexmind/database';
import { uuidv7 } from '@nexmind/shared';
import { fieldError } from '../../common/problem/db-errors';
import { ProblemException } from '../../common/problem/problem.exception';
import type { TenantRequestContext } from '../auth/auth.types';
import { OBJECT_STORAGE, type ObjectStorage } from './object-storage';

/** Assinaturas dos formatos aceitos: o tipo vem do conteúdo, não do nome nem do navegador. */
const SIGNATURES: { mime: string; bytes: number[] }[] = [
  { mime: 'application/pdf', bytes: [0x25, 0x50, 0x44, 0x46, 0x2d] },
  { mime: 'image/png', bytes: [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a] },
  { mime: 'image/jpeg', bytes: [0xff, 0xd8, 0xff] },
];

export interface StoredFile {
  id: string;
  name: string;
  mimeType: string;
  sizeBytes: number;
  sha256: string;
}

/**
 * Arquivos do órgão: o conteúdo vai para o bucket (chave com o id do órgão) e os metadados para
 * `core.files`, com SHA-256 para provar a integridade. Quem chama decide a permissão.
 */
@Injectable()
export class FilesService {
  constructor(@Inject(OBJECT_STORAGE) private readonly storage: ObjectStorage) {}

  async store(
    tx: Transaction,
    tenant: TenantRequestContext,
    file: { buffer: Buffer; originalName: string },
    opts: { allowed: readonly string[]; maxBytes: number; field?: string },
  ): Promise<StoredFile> {
    const field = opts.field ?? 'arquivo';
    if (file.buffer.length === 0) fieldError(field, 'o arquivo está vazio');
    if (file.buffer.length > opts.maxBytes) {
      fieldError(field, `o arquivo passa de ${Math.round(opts.maxBytes / 1024 / 1024)} MB`);
    }
    const mime = SIGNATURES.find((s) => s.bytes.every((b, i) => file.buffer[i] === b))?.mime;
    if (!mime || !opts.allowed.includes(mime)) {
      fieldError(field, 'formato não aceito (envie PDF, PNG ou JPEG)');
    }
    const id = uuidv7();
    const sha256 = createHash('sha256').update(file.buffer).digest('hex');
    const name =
      [...file.originalName]
        .map((ch) => (ch === '/' || ch === '\\' || ch.charCodeAt(0) < 0x20 ? '_' : ch))
        .join('')
        .slice(0, 200) || 'arquivo';
    const key = `${tenant.tenantId}/${new Date().toISOString().slice(0, 7)}/${id}`;
    await this.storage.put(key, file.buffer, mime);
    await tx.execute(sql`
      insert into core.files (id, tenant_id, bucket, object_key, original_name, mime_type,
        size_bytes, sha256, status, created_by, updated_by)
      values (${id}, ${tenant.tenantId}, ${this.storage.bucket}, ${key}, ${name}, ${mime},
        ${file.buffer.length}, ${sha256}, 'stored', ${tenant.userId}, ${tenant.userId})`);
    return { id, name, mimeType: mime, sizeBytes: file.buffer.length, sha256 };
  }

  /** Abre o arquivo do órgão (o RLS garante que é deste órgão). */
  async open(
    tx: Transaction,
    fileId: string,
  ): Promise<{ stream: Readable; name: string; mimeType: string; sizeBytes: number }> {
    const { rows } = await tx.execute<{
      object_key: string;
      original_name: string;
      mime_type: string;
      size_bytes: string;
    }>(sql`
      select object_key, original_name, mime_type, size_bytes from core.files
      where id = ${fileId} and status = 'stored' and deleted_at is null`);
    const f = rows[0];
    if (!f) throw new ProblemException('notFound', 'Arquivo não encontrado.');
    return {
      stream: await this.storage.get(f.object_key),
      name: f.original_name,
      mimeType: f.mime_type,
      sizeBytes: Number(f.size_bytes),
    };
  }
}

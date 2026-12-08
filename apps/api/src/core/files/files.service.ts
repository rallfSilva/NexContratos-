import { createHash } from 'node:crypto';
import type { Readable } from 'node:stream';
import { Inject, Injectable } from '@nestjs/common';
import { type Transaction, sql } from '@nexmind/database';
import { uuidv7 } from '@nexmind/shared';
import { fieldError } from '../../common/problem/db-errors';
import { ProblemException } from '../../common/problem/problem.exception';
import type { TenantRequestContext } from '../auth/auth.types';
import { ENV } from '../../config/config.module';
import { EntitlementsService } from '../access/entitlements.service';
import type { Env } from '../../config/env';
import { OutboxService } from '../outbox/outbox.service';
import { detectFileType, mimeLabel } from './file-type';
import { OBJECT_STORAGE, type ObjectStorage } from './object-storage';

/** Evento que pede ao worker a verificação antivírus de um arquivo pendente. */
export const FILE_SCAN_REQUESTED = 'core.file.scan_requested';

export type FileStatus = 'pending' | 'stored' | 'rejected';

export interface StoredFile {
  id: string;
  name: string;
  mimeType: string;
  sizeBytes: number;
  sha256: string;
  /** Hash do arquivo como chegou (difere de `sha256` quando o conteúdo foi tratado). */
  receivedSha256: string;
  status: FileStatus;
}

export interface StoreOptions {
  allowed: readonly string[];
  maxBytes: number;
  field?: string;
  /**
   * Tratamento do conteúdo antes de guardar (ex.: retirar a localização de uma foto). Recebe o
   * tipo reconhecido; o que devolve é o que vai para o bucket.
   */
  prepare?: (buffer: Buffer, mime: string) => Buffer | Promise<Buffer>;
  /**
   * Quem enviou: servidor do órgão (padrão) ou pessoa externa (Portal do Contratado). Envio externo
   * em produção exige `ANTIVIRUS_MODE=worker`: o arquivo fica pendente até o ClamAV liberar.
   */
  origin?: 'internal' | 'external';
}

const sha256Of = (buf: Buffer) => createHash('sha256').update(buf).digest('hex');

/**
 * Arquivos do órgão: o conteúdo vai para o bucket (chave com o id do órgão) e os metadados para
 * `core.files`, com SHA-256 para provar a integridade. Quem chama decide a permissão.
 */
@Injectable()
export class FilesService {
  constructor(
    @Inject(OBJECT_STORAGE) private readonly storage: ObjectStorage,
    @Inject(ENV) private readonly env: Env,
    private readonly outbox: OutboxService,
    private readonly entitlements: EntitlementsService,
  ) {}

  /** Reconhece o formato pelo conteúdo e recusa o que não está na lista (ou traz macros). */
  detect(buffer: Buffer, allowed: readonly string[], field = 'arquivo'): string {
    if (buffer.length === 0) fieldError(field, 'o arquivo está vazio');
    const type = detectFileType(buffer);
    if ('rejected' in type && type.rejected === 'macro') {
      fieldError(field, `${type.label ?? 'documento'} com macros não é aceito; salve sem macros`);
    }
    if (!('mime' in type) || !allowed.includes(type.mime)) {
      fieldError(field, `formato não aceito (envie ${allowed.map(mimeLabel).join(', ')})`);
    }
    return type.mime;
  }

  async store(
    tx: Transaction,
    tenant: TenantRequestContext,
    file: { buffer: Buffer; originalName: string },
    opts: StoreOptions,
  ): Promise<StoredFile> {
    const field = opts.field ?? 'arquivo';
    if (
      opts.origin === 'external' &&
      this.env.ANTIVIRUS_MODE === 'off' &&
      this.env.NODE_ENV === 'production'
    ) {
      // A configuração já impede subir assim; esta checagem protege contra uso indevido.
      throw new ProblemException(
        'unavailable',
        'O envio de arquivos pela contratada exige o antivírus ligado (ANTIVIRUS_MODE=worker).',
      );
    }
    if (file.buffer.length > opts.maxBytes) {
      fieldError(field, `o arquivo passa de ${Math.round(opts.maxBytes / 1024 / 1024)} MB`);
    }
    const mime = this.detect(file.buffer, opts.allowed, field);
    const receivedSha256 = sha256Of(file.buffer);
    const content = opts.prepare ? await opts.prepare(file.buffer, mime) : file.buffer;
    const sha256 = content === file.buffer ? receivedSha256 : sha256Of(content);
    const status: FileStatus = this.env.ANTIVIRUS_MODE === 'worker' ? 'pending' : 'stored';
    const id = uuidv7();
    const name =
      [...file.originalName]
        .map((ch) => (ch === '/' || ch === '\\' || ch.charCodeAt(0) < 0x20 ? '_' : ch))
        .join('')
        .slice(0, 200) || 'arquivo';
    const key = `${tenant.tenantId}/${new Date().toISOString().slice(0, 7)}/${id}`;
    // Armazenamento contratado: recusa só o arquivo novo, nunca o que já está guardado.
    await this.entitlements.assertLimit(tx, tenant.tenantId, 'storage_bytes', content.length);
    await this.storage.put(key, content, mime);
    await tx.execute(sql`
      insert into core.files (id, tenant_id, bucket, object_key, original_name, mime_type,
        size_bytes, sha256, status, created_by, updated_by)
      values (${id}, ${tenant.tenantId}, ${this.storage.bucket}, ${key}, ${name}, ${mime},
        ${content.length}, ${sha256}, ${status}, ${tenant.userId}, ${tenant.userId})`);
    if (status === 'pending')
      await this.outbox.publish(tx, tenant, FILE_SCAN_REQUESTED, { fileId: id });
    return { id, name, mimeType: mime, sizeBytes: content.length, sha256, receivedSha256, status };
  }

  /**
   * Abre o arquivo do órgão (o RLS garante que é deste órgão). Pendente de antivírus dá 409;
   * barrado pelo antivírus nunca é entregue.
   */
  async open(
    tx: Transaction,
    fileId: string,
  ): Promise<{ stream: Readable; name: string; mimeType: string; sizeBytes: number }> {
    const { rows } = await tx.execute<{
      object_key: string;
      original_name: string;
      mime_type: string;
      size_bytes: string;
      status: FileStatus;
    }>(sql`
      select object_key, original_name, mime_type, size_bytes, status from core.files
      where id = ${fileId} and deleted_at is null`);
    const f = rows[0];
    if (!f) throw new ProblemException('notFound', 'Arquivo não encontrado.');
    if (f.status === 'pending') {
      throw new ProblemException(
        'invalidState',
        'O arquivo ainda está em verificação antivírus. Tente de novo em instantes.',
      );
    }
    if (f.status === 'rejected') {
      throw new ProblemException(
        'invalidState',
        'O antivírus barrou este arquivo; ele não pode ser baixado.',
      );
    }
    return {
      stream: await this.storage.get(f.object_key),
      name: f.original_name,
      mimeType: f.mime_type,
      sizeBytes: Number(f.size_bytes),
    };
  }
}

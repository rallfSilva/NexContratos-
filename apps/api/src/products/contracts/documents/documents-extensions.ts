import { Injectable, type OnModuleInit } from '@nestjs/common';
import { DOCUMENT_SOURCES, type SearchHit } from '@nexmind/contracts';
import { sql } from '@nexmind/database';
import {
  type ExtensionContext,
  ExtensionRegistry,
} from '../../../core/extensions/extension-registry';
import { DOCUMENT_READ, DocumentAccess } from './document-access.service';
import {
  SUMMARY_COLUMNS,
  SUMMARY_JOINS,
  type SummaryRow,
  textMatch,
  tsQuery,
} from './document-query';

/** Desfaz o padrão ILIKE da busca global (`%texto%` com curingas escapados). */
export const unpattern = (pattern: string) => pattern.slice(1, -1).replace(/\\([%_\\])/g, '$1');

/**
 * Provedor "documentos" da busca global: protocolo, número, título, descrição, etiquetas e texto
 * extraído, com o mesmo predicado de acesso da central (órgão, módulo de origem e nível de
 * acesso). Restritos e sigilosos fora do alcance não aparecem nem pelo título.
 */
@Injectable()
export class DocumentsExtensions implements OnModuleInit {
  constructor(
    private readonly registry: ExtensionRegistry,
    private readonly access: DocumentAccess,
  ) {}

  onModuleInit(): void {
    this.registry.registerSearch({
      type: 'documentos',
      allowed: async ({ tx, permissions }) => {
        if (!permissions.has(DOCUMENT_READ)) return false;
        const { rows } = await tx.execute<{ ok: boolean }>(
          sql`select core.module_enabled('contracts.documents') as ok`,
        );
        return rows[0]?.ok === true;
      },
      run: (ctx, pattern, limit) => this.search(ctx, unpattern(pattern), limit),
    });
  }

  private async search(
    { tx, tenant }: ExtensionContext,
    q: string,
    limit: number,
  ): Promise<SearchHit[]> {
    const where = await this.access.visibility(tx, tenant);
    const { rows } = await tx.execute<SummaryRow>(sql`
      select ${SUMMARY_COLUMNS}
      from contracts.document_index i ${SUMMARY_JOINS}
      where i.is_current and ${where} and ${textMatch(q)}
      order by ts_rank(i.search_vector, ${tsQuery(q)}) desc, i.received_on desc
      limit ${limit}`);
    return rows.map((r) => ({
      type: 'documentos',
      id: r.id,
      title: `${r.protocol} · ${r.title}`,
      subtitle: [DOCUMENT_SOURCES[r.source], r.category_name, r.contract_number ?? r.supplier_name]
        .filter(Boolean)
        .join(' · '),
      href: `/documentos/${r.id}`,
    }));
  }
}

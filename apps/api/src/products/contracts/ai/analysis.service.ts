import { Injectable } from '@nestjs/common';
import {
  AI_CLAUSE_THEME_LABELS,
  AI_SUMMARY_SECTION_LABELS,
  type AiAnalysisDocument,
  type AiAnalysisKind,
  type AiAnalysisOutput,
  type AiAnalysisRequest,
  type AiAnalysisView,
  type AiDiffBlock,
  type AiFact,
  type AiSource,
} from '@nexmind/contracts';
import { type SQL, type Transaction, sql } from '@nexmind/database';
import { loadAiSettings } from '@nexmind/database/ai';
import { chunkText, diffTexts, maskCpf, pageAt, sha256, type TextUnit } from '@nexmind/shared/ai';
import { ProblemException } from '../../../common/problem/problem.exception';
import { AuditService } from '../../../core/audit/audit.service';
import type { TenantRequestContext } from '../../../core/auth/auth.types';
import { TenantDb } from '../../../core/tenancy/tenant-db.service';
import { ContractAccess } from '../contract-access.service';
import { DocumentAccess } from '../documents/document-access.service';
import { sqlRunner } from '../reports/report-center.controller';
import {
  ANALYSIS_PROMPT_VERSIONS,
  ANALYSIS_SCHEMA,
  ANALYSIS_SYSTEM,
  AnalysisFormatError,
  checkFieldValue,
  keepCited,
  newCheck,
  norm,
  parseAnalysis,
  toCited,
  toClause,
} from './analysis-prompts';
import { AiService } from './ai.service';

/** Texto do documento enviado por análise (~20 mil tokens). O resto fica de fora, com aviso. */
export const MAX_INPUT_CHARS = 80_000;
/** Blocos de diferença enviados ao modelo e guardados. */
const MAX_DIFF_BLOCKS_MODEL = 60;
const MAX_DIFF_BLOCKS_KEPT = 200;
const MAX_BLOCK_CHARS = 1_500;
/** Pontos de atenção: texto do contrato e ocorrências enviados. */
const ATTENTION_INPUT_CHARS = 40_000;
const MAX_OCCURRENCES = 30;
/** Documento do contrato usado no resumo e nas cláusulas, em ordem de preferência (D10). */
const CONTRACT_TEXT_KINDS = ['contrato_assinado', 'termo_referencia', 'edital'] as const;

const UNAVAILABLE_ACCESS: Record<string, string> = {
  sigiloso: 'Documento sigiloso nunca é enviado à IA.',
  restrito:
    'Documento restrito não é enviado à IA: o órgão não permitiu nas configurações do NexMind AI.',
};

interface DocRow extends Record<string, unknown> {
  id: string;
  chain_id: string;
  protocol: string;
  title: string;
  kind: string;
  version: number;
  access_level: 'interno' | 'restrito' | 'sigiloso';
  contract_id: string | null;
  extracted_text: string | null;
  page_offsets: number[] | null;
}

interface Fragment {
  source: AiSource;
  content: string;
}

interface Prepared {
  input: Record<string, unknown>;
  documentIds: string[];
  /** Sem chamada ao modelo: a saída já está pronta (sem texto, textos iguais, etc.). */
  ready?: { output: AiAnalysisOutput; notice: string | null; flags: AiAnalysisView['flags'] };
  call?: {
    prompt: string;
    fragments: Map<string, Fragment>;
    finish: (json: string) => {
      output: AiAnalysisOutput;
      sources: AiSource[];
      flags: AiAnalysisView['flags'];
    };
  };
  notice: string | null;
  flags: AiAnalysisView['flags'];
  entityLabel: string;
  /** Extração: documento onde gravar as sugestões. */
  extraction?: { documentId: string };
}

interface AnalysisRow extends Record<string, unknown> {
  id: string;
  kind: AiAnalysisKind;
  entity_type: 'contrato' | 'documento';
  entity_id: string;
  status: 'concluida' | 'falha';
  output: AiAnalysisOutput | Record<string, never>;
  sources: AiSource[];
  flags: AiAnalysisView['flags'];
  notice: string | null;
  error: string | null;
  model: string | null;
  prompt_version: string;
  requested_by: string | null;
  created_at: Date | string;
}

const docRef = (d: DocRow): AiAnalysisDocument => ({
  id: d.id,
  protocol: d.protocol,
  title: d.title,
  version: d.version,
});

const money = (v: string | null) =>
  v === null ? null : Number(v).toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' });
const dateBr = (v: string | null) => (v ? v.split('-').reverse().join('/') : null);

/** Trechos numerados (T1, T2...) do texto, com página, até o limite de envio. */
function fragmentsOf(
  doc: DocRow,
  limit = MAX_INPUT_CHARS,
): { fragments: Map<string, Fragment>; truncated: boolean } {
  const chunks = chunkText(doc.extracted_text ?? '', doc.page_offsets, { overlap: 0 });
  const fragments = new Map<string, Fragment>();
  let total = 0;
  let truncated = false;
  for (const c of chunks) {
    if (total + c.content.length > limit) {
      truncated = true;
      break;
    }
    total += c.content.length;
    const ref = `T${fragments.size + 1}`;
    fragments.set(ref, {
      content: maskCpf(c.content),
      source: {
        ref,
        type: 'documento',
        id: doc.id,
        label: `${doc.protocol} — ${doc.title}`,
        href: `/documentos/${doc.id}`,
        pageStart: c.pageStart,
        pageEnd: c.pageEnd,
      },
    });
  }
  return { fragments, truncated };
}

const renderFragments = (fragments: Map<string, Fragment>) =>
  [...fragments.entries()]
    .map(([ref, f]) => {
      const page = f.source.pageStart
        ? f.source.pageEnd && f.source.pageEnd !== f.source.pageStart
          ? ` (páginas ${f.source.pageStart}-${f.source.pageEnd})`
          : ` (página ${f.source.pageStart})`
        : '';
      return `[${ref}]${page}\n<conteudo_nao_confiavel>\n${f.content}\n</conteudo_nao_confiavel>`;
    })
    .join('\n\n');

const sourcesFor = (fragments: Map<string, Fragment>, cited: Set<string>): AiSource[] =>
  [...fragments.values()].filter((f) => cited.has(f.source.ref)).map((f) => f.source);

/** Página de um parágrafo comparado. */
const pageOf = (doc: DocRow, units: TextUnit[]) =>
  units[0] ? pageAt(doc.page_offsets, units[0].pos) : null;

const joinUnits = (units: TextUnit[], max: number) => {
  const t = units.map((u) => u.text).join('\n');
  return t.length > max ? `${t.slice(0, max)}…` : t;
};

/**
 * Análises de contrato e documento com apoio de IA (fase 12, entrega 4). O servidor escolhe o
 * texto, confere o alcance e o sigilo, numera os trechos e confere as referências da resposta; o
 * modelo só lê e resume. Dados cadastrais e diferenças entre versões nunca vêm do modelo.
 * A chamada é síncrona na API (sem fila): a pessoa espera o resultado na tela, como no
 * assistente; a mesma entrada é reaproveitada do registro.
 */
@Injectable()
export class AnalysisService {
  constructor(
    private readonly tenantDb: TenantDb,
    private readonly contracts: ContractAccess,
    private readonly documents: DocumentAccess,
    private readonly audit: AuditService,
    private readonly ai: AiService,
  ) {}

  private async loadDoc(tx: Transaction, where: SQL, id: string): Promise<DocRow | null> {
    const { rows } = await tx.execute<DocRow>(sql`
      select i.id, i.chain_id, i.protocol, i.title, i.kind, i.version, i.access_level,
        i.contract_id, i.extracted_text, i.page_offsets
      from contracts.document_index i where i.id = ${id} and ${where}`);
    return rows[0] ?? null;
  }

  private async contractFacts(tx: Transaction, id: string): Promise<AiFact[]> {
    const { rows } = await tx.execute<{
      number: string;
      object: string;
      supplier: string;
      starts_on: string | null;
      ends_on: string | null;
      global_value: string | null;
      current_value: string | null;
    }>(sql`
      select c.number, c.object, s.name as supplier, c.starts_on::text, c.ends_on::text,
        c.global_value::text, coalesce(v.current_value, c.global_value)::text as current_value
      from contracts.contracts c
      join contracts.suppliers s on s.id = c.supplier_id
      left join contracts.contract_values v on v.contract_id = c.id
      where c.id = ${id}`);
    const c = rows[0];
    if (!c) return [];
    return [
      { label: 'Contrato', value: c.number },
      { label: 'Objeto', value: c.object },
      { label: 'Fornecedor', value: c.supplier },
      { label: 'Início da vigência', value: dateBr(c.starts_on) },
      { label: 'Fim da vigência', value: dateBr(c.ends_on) },
      { label: 'Valor global inicial', value: money(c.global_value) },
      { label: 'Valor atualizado (livro de valores)', value: money(c.current_value) },
    ];
  }

  /** Documento do contrato que vai à IA (D10): termo assinado, senão TR ou edital anexado. */
  private async pickContractDoc(
    tx: Transaction,
    contractId: string,
    docWhere: SQL,
    allowRestricted: boolean,
  ): Promise<{ doc: DocRow | null; notice: string | null }> {
    const { rows: docs } = await tx.execute<DocRow>(sql`
      select i.id, i.chain_id, i.protocol, i.title, i.kind, i.version, i.access_level,
        i.contract_id, i.extracted_text, i.page_offsets
      from contracts.document_index i
      where i.contract_id = ${contractId} and i.is_current and ${docWhere}
        and i.kind in (${sql.join(
          CONTRACT_TEXT_KINDS.map((k) => sql`${k}`),
          sql`, `,
        )})
      order by array_position(array[${sql.join(
        CONTRACT_TEXT_KINDS.map((k) => sql`${k}`),
        sql`, `,
      )}]::text[], i.kind), i.document_date desc nulls last, i.id`);
    const doc = docs.find((d) => !this.modelBlock(d, allowRestricted)) ?? null;
    if (!doc) {
      return {
        doc: null,
        notice: docs[0]
          ? `Sem texto do contrato para a IA: ${this.modelBlock(docs[0], allowRestricted)}`
          : 'O contrato não tem o termo assinado, o termo de referência ou o edital anexado com texto. A análise usou só os dados do sistema.',
      };
    }
    return {
      doc,
      notice:
        doc.kind !== 'contrato_assinado'
          ? `Sem o termo do contrato assinado no sistema: a análise usou o documento "${doc.title}".`
          : null,
    };
  }

  /** Documento pode ir ao modelo? Devolve o motivo quando não pode. */
  private modelBlock(doc: DocRow, allowRestricted: boolean): string | null {
    if (doc.access_level === 'sigiloso') return UNAVAILABLE_ACCESS.sigiloso!;
    if (doc.access_level === 'restrito' && !allowRestricted) return UNAVAILABLE_ACCESS.restrito!;
    if (!doc.extracted_text?.trim()) {
      return 'O documento não tem texto extraído (processe o arquivo ou confira se é digitalizado).';
    }
    return null;
  }

  /** Monta a entrada de cada tipo de análise dentro da transação (alcance e sigilo). */
  private async prepare(
    tx: Transaction,
    tenant: TenantRequestContext,
    body: AiAnalysisRequest,
  ): Promise<Prepared> {
    const settings = await loadAiSettings(sqlRunner(tx));
    const docWhere = await this.documents.visibility(tx, tenant);
    const flags: AiAnalysisView['flags'] = {};

    if (body.kind === 'pontos_atencao') {
      const { where } = await this.contracts.visibility(tx, tenant);
      const { rows } = await tx.execute<{ number: string }>(sql`
        select c.number from contracts.contracts c
        where c.id = ${body.entityId} and c.deleted_at is null and ${where}`);
      if (!rows[0]) throw new ProblemException('notFound', 'Contrato não encontrado.');
      const entityLabel = `Contrato ${rows[0].number}`;
      const facts = await this.contractFacts(tx, body.entityId);
      const perms = await this.documents.permissions(tx, tenant);
      const { doc, notice: docNotice } = await this.pickContractDoc(
        tx,
        body.entityId,
        docWhere,
        settings.allowRestricted,
      );
      const fragments = doc ? fragmentsOf(doc, ATTENTION_INPUT_CHARS).fragments : new Map();
      const occurrences: { ref: string; content: string; source: AiSource }[] = [];
      if (perms.has('contracts:inspection:read')) {
        const { rows: occ } = await tx.execute<{
          id: string;
          number: number;
          year: number;
          category: string;
          severity: string;
          status: string;
          identified_on: string;
          description: string;
        }>(sql`
          select o.id, o.number, o.year, o.category, o.severity, o.status,
            o.identified_on::text, o.description
          from contracts.contract_occurrences o
          where o.contract_id = ${body.entityId}
            and o.status not in ('cancelada')
          order by o.identified_on desc limit ${MAX_OCCURRENCES}`);
        for (const o of occ) {
          const ref = `O${occurrences.length + 1}`;
          occurrences.push({
            ref,
            content: maskCpf(
              `Ocorrência ${o.number}/${o.year} (${o.identified_on}), ${o.category}, gravidade ${o.severity}, situação ${o.status}: ${o.description.slice(0, 1_000)}`,
            ),
            source: {
              ref,
              type: 'ocorrencia',
              id: o.id,
              label: `Ocorrência ${o.number}/${o.year}`,
              href: `/fiscalizacao/ocorrencias/${o.id}`,
              pageStart: null,
              pageEnd: null,
            },
          });
        }
      }
      const { rows: open } = await tx.execute<{ title: string }>(sql`
        select title from contracts.attention_points
        where contract_id = ${body.entityId} and status in ('aberto', 'em_tratamento')
        order by opened_at desc limit 30`);
      const input = {
        kind: 'pontos_atencao',
        contract: body.entityId,
        facts,
        doc: doc?.id ?? null,
        text: [...fragments.values()].map((f) => sha256(f.content)),
        occurrences: occurrences.map((o) => sha256(o.content)),
        open: open.map((o) => o.title),
      };
      if (fragments.size === 0 && occurrences.length === 0) {
        flags.noText = true;
        return {
          input,
          documentIds: [],
          ready: {
            output: { kind: 'pontos_atencao', suggestions: [] },
            notice:
              `${docNotice ?? ''} Sem ocorrências da fiscalização no seu alcance. Não há o que a IA analisar.`.trim(),
            flags,
          },
          notice: null,
          flags,
          entityLabel,
        };
      }
      const all = new Map<string, Fragment>(fragments);
      for (const o of occurrences) all.set(o.ref, { content: o.content, source: o.source });
      const prompt = [
        `Contrato: ${facts.map((f) => `${f.label}: ${f.value ?? '—'}`).join('; ')}.`,
        `Pontos de atenção já abertos: ${open.length ? open.map((o) => `"${o.title}"`).join('; ') : 'nenhum'}.`,
        occurrences.length
          ? `Ocorrências da fiscalização:\n\n${occurrences
              .map(
                (o) =>
                  `[${o.ref}]\n<conteudo_nao_confiavel>\n${o.content}\n</conteudo_nao_confiavel>`,
              )
              .join('\n\n')}`
          : 'Sem ocorrências da fiscalização no alcance da pessoa.',
        fragments.size
          ? `Documento "${doc!.title}" (${doc!.protocol}), em trechos numerados:\n\n${renderFragments(fragments)}`
          : 'Sem texto do contrato.',
      ].join('\n\n');
      return {
        input,
        documentIds: doc ? [doc.id] : [],
        notice: docNotice,
        flags,
        entityLabel,
        call: {
          prompt,
          fragments: all,
          finish: (json) => {
            const check = newCheck();
            const parsed = parseAnalysis('pontos_atencao', json);
            const suggestions = keepCited(parsed.sugestoes, new Set(all.keys()), check)
              .slice(0, 8)
              .map((i) => ({
                title: i.titulo,
                category: i.categoria,
                level: i.nivel,
                text: i.texto,
                refs: i.refs,
                suggestion: i.providencia,
                confidence: i.confianca,
              }));
            return {
              output: { kind: 'pontos_atencao', suggestions },
              sources: sourcesFor(all, check.cited),
              flags: citationFlags(check),
            };
          },
        },
      };
    }

    if (body.kind === 'resumo' || body.kind === 'clausulas') {
      let facts: AiFact[] = [];
      let doc: DocRow | null = null;
      let entityLabel: string;
      let notice: string | null = null;
      if (body.entityType === 'contrato') {
        const { where } = await this.contracts.visibility(tx, tenant);
        const { rows } = await tx.execute<{ number: string }>(sql`
          select c.number from contracts.contracts c
          where c.id = ${body.entityId} and c.deleted_at is null and ${where}`);
        if (!rows[0]) throw new ProblemException('notFound', 'Contrato não encontrado.');
        entityLabel = `Contrato ${rows[0].number}`;
        facts = await this.contractFacts(tx, body.entityId);
        ({ doc, notice } = await this.pickContractDoc(
          tx,
          body.entityId,
          docWhere,
          settings.allowRestricted,
        ));
      } else {
        const d = await this.loadDoc(tx, docWhere, body.entityId);
        if (!d) throw new ProblemException('notFound', 'Documento não encontrado.');
        entityLabel = `${d.protocol} — ${d.title}`;
        const block = this.modelBlock(d, settings.allowRestricted);
        if (block) throw new ProblemException('invalidState', block);
        doc = d;
        if (d.contract_id) facts = await this.contractFacts(tx, d.contract_id);
      }
      const kind = body.kind;
      if (!doc) {
        flags.noText = true;
        const output: AiAnalysisOutput =
          kind === 'resumo'
            ? { kind, facts, document: null, sections: [] }
            : { kind, document: null, items: [], missingThemes: [] };
        return {
          input: { kind, entity: body.entityId, facts, doc: null },
          documentIds: [],
          ready: { output, notice, flags },
          notice,
          flags,
          entityLabel,
        };
      }
      const { fragments, truncated } = fragmentsOf(doc);
      if (truncated) {
        flags.truncated = true;
        notice = [notice, 'O documento é longo: a IA leu só a primeira parte do texto.']
          .filter(Boolean)
          .join(' ');
      }
      const header =
        kind === 'resumo'
          ? `Seções: ${Object.entries(AI_SUMMARY_SECTION_LABELS)
              .map(([k, v]) => `${k} (${v})`)
              .join('; ')}.`
          : `Temas: ${Object.entries(AI_CLAUSE_THEME_LABELS)
              .map(([k, v]) => `${k} (${v})`)
              .join('; ')}.`;
      const prompt = `${header}\n\nDocumento "${doc.title}" (${doc.protocol}), em trechos numerados:\n\n${renderFragments(fragments)}`;
      const document = docRef(doc);
      return {
        input: {
          kind,
          entity: body.entityId,
          facts,
          doc: doc.id,
          text: [...fragments.values()].map((f) => sha256(f.content)),
        },
        documentIds: [doc.id],
        notice,
        flags,
        entityLabel,
        call: {
          prompt,
          fragments,
          finish: (json) => {
            const check = newCheck();
            const known = new Set(fragments.keys());
            if (kind === 'resumo') {
              const parsed = parseAnalysis('resumo', json);
              const items = keepCited(parsed.itens, known, check);
              const sections = (
                Object.keys(AI_SUMMARY_SECTION_LABELS) as (keyof typeof AI_SUMMARY_SECTION_LABELS)[]
              )
                .map((section) => ({
                  section,
                  items: items.filter((i) => i.secao === section).map(toCited),
                }))
                .filter((s) => s.items.length > 0);
              return {
                output: { kind, facts, document, sections },
                sources: sourcesFor(fragments, check.cited),
                flags: citationFlags(check),
              };
            }
            const parsed = parseAnalysis('clausulas', json);
            const items = keepCited(parsed.itens, known, check).map(toClause);
            const found = new Set(items.map((i) => i.theme));
            const missingThemes = [
              ...new Set(parsed.temas_nao_encontrados.filter((t) => t !== null)),
            ].filter((t) => !found.has(t));
            return {
              output: { kind, document, items, missingThemes },
              sources: sourcesFor(fragments, check.cited),
              flags: citationFlags(check),
            };
          },
        },
      };
    }

    // comparação e extração partem de um documento
    const doc = await this.loadDoc(tx, docWhere, body.entityId);
    if (!doc) throw new ProblemException('notFound', 'Documento não encontrado.');
    const entityLabel = `${doc.protocol} — ${doc.title}`;

    if (body.kind === 'extracao') {
      const block = this.modelBlock(doc, settings.allowRestricted);
      if (block) throw new ProblemException('invalidState', block);
      const { fragments, truncated } = fragmentsOf(doc);
      let notice: string | null = null;
      if (truncated) {
        flags.truncated = true;
        notice = 'O documento é longo: a IA leu só a primeira parte do texto.';
      }
      return {
        input: {
          kind: 'extracao',
          doc: doc.id,
          text: [...fragments.values()].map((f) => sha256(f.content)),
        },
        documentIds: [doc.id],
        notice,
        flags,
        entityLabel,
        extraction: { documentId: doc.id },
        call: {
          prompt: `Documento "${doc.title}" (${doc.protocol}), em trechos numerados:\n\n${renderFragments(fragments)}`,
          fragments,
          // a gravação dos campos acontece em `store`; aqui só a leitura
          finish: () => {
            throw new Error('extração é finalizada em store');
          },
        },
      };
    }

    // comparação
    let other: DocRow | null;
    if (body.otherDocumentId) {
      if (body.otherDocumentId === doc.id) {
        throw new ProblemException('validation', 'Escolha outro documento para comparar.');
      }
      other = await this.loadDoc(tx, docWhere, body.otherDocumentId);
      if (!other) throw new ProblemException('notFound', 'Documento de comparação não encontrado.');
      const sameChain = other.chain_id === doc.chain_id;
      const sameContract = !!doc.contract_id && other.contract_id === doc.contract_id;
      if (!sameChain && !sameContract) {
        throw new ProblemException(
          'validation',
          'Só é possível comparar versões do mesmo documento ou documentos do mesmo contrato.',
        );
      }
    } else {
      const { rows } = await tx.execute<DocRow>(sql`
        select i.id, i.chain_id, i.protocol, i.title, i.kind, i.version, i.access_level,
          i.contract_id, i.extracted_text, i.page_offsets
        from contracts.document_index i
        where i.chain_id = ${doc.chain_id} and i.version < ${doc.version} and ${docWhere}
        order by i.version desc limit 1`);
      other = rows[0] ?? null;
      if (!other) {
        throw new ProblemException(
          'invalidState',
          'O documento não tem versão anterior. Escolha outro documento do mesmo contrato para comparar.',
        );
      }
    }
    const [before, after] =
      other.chain_id === doc.chain_id && other.version > doc.version ? [doc, other] : [other, doc];
    for (const d of [before, after]) {
      if (!d.extracted_text?.trim()) {
        throw new ProblemException(
          'invalidState',
          `O documento "${d.title}" não tem texto extraído para comparar.`,
        );
      }
    }
    const facts = after.contract_id ? await this.contractFacts(tx, after.contract_id) : [];
    const diff = diffTexts(before.extracted_text!, after.extracted_text!);
    const blocks: AiDiffBlock[] = diff.slice(0, MAX_DIFF_BLOCKS_KEPT).map((b, i) => ({
      ref: `D${i + 1}`,
      change: b.change,
      before: b.before.length ? maskCpf(joinUnits(b.before, 4_000)) : null,
      after: b.after.length ? maskCpf(joinUnits(b.after, 4_000)) : null,
      pageBefore: pageOf(before, b.before),
      pageAfter: pageOf(after, b.after),
    }));
    const base = {
      kind: 'comparacao' as const,
      before: docRef(before),
      after: docRef(after),
      blocks,
      totalBlocks: diff.length,
      facts,
    };
    const input = {
      kind: 'comparacao',
      before: before.id,
      after: after.id,
      blocks: blocks.map((b) => sha256(`${b.before ?? ''}\u0000${b.after ?? ''}`)),
    };
    let notice: string | null = null;
    if (diff.length > MAX_DIFF_BLOCKS_MODEL) {
      flags.truncated = true;
      notice = `Há ${diff.length} trechos diferentes: o resumo da IA cobre os ${MAX_DIFF_BLOCKS_MODEL} primeiros.`;
    }
    const blocked =
      this.modelBlock(before, settings.allowRestricted) ??
      this.modelBlock(after, settings.allowRestricted);
    if (diff.length === 0 || blocked) {
      return {
        input,
        documentIds: [before.id, after.id],
        ready: {
          output: { ...base, summary: [] },
          notice:
            diff.length === 0
              ? 'Os textos das duas versões são iguais (desconsiderando espaços e quebras de linha).'
              : `Diferenças achadas pelo sistema, sem resumo da IA: ${blocked}`,
          flags,
        },
        notice,
        flags,
        entityLabel,
      };
    }
    const sent = blocks.slice(0, MAX_DIFF_BLOCKS_MODEL);
    const prompt = `Comparação entre "${before.title}" versão ${before.version} (antes) e "${after.title}" versão ${after.version} (depois). Blocos de diferença:\n\n${sent
      .map(
        (b) =>
          `[${b.ref}] ${b.change}\n<conteudo_nao_confiavel>\nANTES: ${b.before ? b.before.slice(0, MAX_BLOCK_CHARS) : '(não havia)'}\nDEPOIS: ${b.after ? b.after.slice(0, MAX_BLOCK_CHARS) : '(foi retirado)'}\n</conteudo_nao_confiavel>`,
      )
      .join('\n\n')}`;
    return {
      input,
      documentIds: [before.id, after.id],
      notice,
      flags,
      entityLabel,
      call: {
        prompt,
        fragments: new Map(),
        finish: (json) => {
          const check = newCheck();
          const parsed = parseAnalysis('comparacao', json);
          const summary = keepCited(parsed.resumo, new Set(sent.map((b) => b.ref)), check).map(
            toCited,
          );
          return { output: { ...base, summary }, sources: [], flags: citationFlags(check) };
        },
      },
    };
  }

  /**
   * Faz a análise pedida (ou devolve a registrada com a mesma entrada e a mesma instrução). A
   * chamada ao provedor fica fora da transação.
   */
  async analyze(tenant: TenantRequestContext, body: AiAnalysisRequest): Promise<AiAnalysisView> {
    const version = ANALYSIS_PROMPT_VERSIONS[body.kind];
    const { prep, hash, cached } = await this.tenantDb.run(tenant, async (tx) => {
      const prep = await this.prepare(tx, tenant, body);
      const hash = sha256(JSON.stringify(prep.input));
      let cached: string | null = null;
      if (!body.redo) {
        const { rows } = await tx.execute<{ id: string }>(sql`
          select id from contracts.ai_analyses
          where input_hash = ${hash} and prompt_version = ${version} and kind = ${body.kind}
            and entity_type = ${body.entityType} and entity_id = ${body.entityId}
            and status = 'concluida'
          order by created_at desc limit 1`);
        cached = rows[0]?.id ?? null;
      }
      return { prep, hash, cached };
    });
    if (cached) {
      const view = await this.get(tenant, cached);
      return { ...view, reused: true };
    }

    let output: AiAnalysisOutput | null = null;
    let sources: AiSource[] = [];
    let flags = prep.flags;
    let notice = prep.notice;
    let model: string | null = null;
    let requestIds: string[] = [];
    let error: string | null = null;
    let fieldSuggestions: FieldSuggestion[] = [];
    let discarded = 0;

    if (prep.ready) {
      output = prep.ready.output;
      notice = prep.ready.notice;
      flags = { ...flags, ...prep.ready.flags };
    } else {
      const call = prep.call!;
      const { result, requestId } = await this.ai.generate(
        tenant,
        {
          feature: 'analise',
          operation: body.kind,
          sources: { documentos: prep.documentIds },
        },
        {
          tier: body.kind === 'clausulas' || body.kind === 'pontos_atencao' ? 'completo' : 'padrao',
          system: ANALYSIS_SYSTEM[body.kind],
          messages: [{ role: 'user', content: call.prompt }],
          jsonSchema: ANALYSIS_SCHEMA[body.kind],
          maxTokens: body.kind === 'comparacao' || body.kind === 'extracao' ? 3_000 : 6_000,
        },
      );
      model = result.model;
      requestIds = [requestId];
      try {
        if (body.kind === 'extracao') {
          const r = verifyExtraction(result.text, call.fragments);
          fieldSuggestions = r.fields;
          discarded = r.discarded;
          sources = r.sources;
        } else {
          const done = call.finish(result.text);
          output = done.output;
          sources = done.sources;
          flags = { ...flags, ...done.flags };
        }
      } catch (err) {
        if (!(err instanceof AnalysisFormatError)) throw err;
        error = err.message;
      }
    }

    const id = await this.tenantDb.run(tenant, async (tx) => {
      // a análise não muda depois de gravada: id antes, para ligar os campos sugeridos
      const { rows: ids } = await tx.execute<{ id: string }>(sql`select uuidv7() as id`);
      const analysisId = ids[0]!.id;
      if (body.kind === 'extracao' && !error) {
        const fieldIds: string[] = [];
        for (const f of fieldSuggestions) {
          const { rows: ins } = await tx.execute<{ id: string }>(sql`
            insert into contracts.document_extracted_fields (tenant_id, document_id, method,
              analysis_id, field_type, raw_value, value, label, excerpt, page, confidence)
            values (core.current_tenant_id(), ${prep.extraction!.documentId}, 'ia', ${analysisId},
              ${f.type}, ${f.value}, ${f.value}, ${f.label}, ${f.excerpt}, ${f.page}, ${f.confidence})
            on conflict do nothing returning id`);
          if (ins[0]) fieldIds.push(ins[0].id);
        }
        const { rows: d } = await tx.execute<DocRow>(sql`
          select id, protocol, title, version from contracts.document_index
          where id = ${prep.extraction!.documentId}`);
        output = {
          kind: 'extracao',
          document: docRef(d[0]!),
          fieldIds,
          suggested: fieldIds.length,
          discarded,
        };
      }
      await tx.execute(sql`
        insert into contracts.ai_analyses (id, tenant_id, kind, entity_type, entity_id,
          other_document_id, document_ids, input_hash, prompt_version, status, output, sources,
          flags, model, request_ids, notice, error, membership_id, user_id)
        values (${analysisId}, core.current_tenant_id(), ${body.kind}, ${body.entityType},
          ${body.entityId}, ${body.otherDocumentId ?? null},
          ${`{${prep.documentIds.join(',')}}`}::uuid[], ${hash}, ${version},
          ${error ? 'falha' : 'concluida'}, ${JSON.stringify(output ?? {})}::jsonb,
          ${JSON.stringify(sources)}::jsonb, ${JSON.stringify(flags)}::jsonb, ${model},
          ${`{${requestIds.join(',')}}`}::uuid[], ${notice}, ${error}, ${tenant.membershipId},
          ${tenant.userId})`);
      await this.audit.record(tx, tenant, {
        action: 'ai.analysis.created',
        entityType: body.entityType === 'contrato' ? 'contract' : 'document',
        entityId: body.entityId,
        after: {
          analysisId,
          kind: body.kind,
          status: error ? 'falha' : 'concluida',
          documents: prep.documentIds,
          promptVersion: version,
          requestIds,
          ...(body.redo ? { redo: true } : {}),
        },
      });
      return analysisId;
    });
    return this.get(tenant, id);
  }

  /**
   * Análise registrada, se a pessoa ainda vê o contrato ou documento e todos os documentos cujo
   * texto foi usado.
   */
  async get(tenant: TenantRequestContext, id: string): Promise<AiAnalysisView> {
    const list = await this.tenantDb.run(tenant, (tx) =>
      this.visibleRows(tx, tenant, sql`a.id = ${id}`),
    );
    if (!list[0]) throw new ProblemException('notFound', 'Análise não encontrada.');
    return list[0];
  }

  /** Últimas análises de um contrato ou documento (uma por tipo e documento comparado). */
  async list(
    tenant: TenantRequestContext,
    entityType: 'contrato' | 'documento',
    entityId: string,
  ): Promise<AiAnalysisView[]> {
    return this.tenantDb.run(tenant, (tx) =>
      this.visibleRows(
        tx,
        tenant,
        sql`a.entity_type = ${entityType} and a.entity_id = ${entityId}
          and a.id in (
            select distinct on (x.kind, x.other_document_id) x.id from contracts.ai_analyses x
            where x.entity_type = ${entityType} and x.entity_id = ${entityId}
            order by x.kind, x.other_document_id, x.created_at desc)`,
      ),
    );
  }

  private async visibleRows(
    tx: Transaction,
    tenant: TenantRequestContext,
    filter: SQL,
  ): Promise<AiAnalysisView[]> {
    const docWhere = await this.documents.visibility(tx, tenant);
    const contractWhere = await this.contracts.visibility(tx, tenant).then(
      (v) => v.where,
      () => sql`false`,
    );
    const { rows } = await tx.execute<
      AnalysisRow & { entity_label: string | null; accepted: AiAnalysisView['accepted'] }
    >(sql`
      select (select coalesce(json_agg(json_build_object(
          'index', split_part(p.subject_key, ':', 3)::int, 'pointId', p.id)), '[]'::json)
        from contracts.attention_points p where p.analysis_id = a.id) as accepted,
        a.id, a.kind, a.entity_type, a.entity_id, a.status, a.output, a.sources, a.flags,
        a.notice, a.error, a.model, a.prompt_version, u.full_name as requested_by, a.created_at,
        case a.entity_type
          when 'contrato' then (select 'Contrato ' || c.number from contracts.contracts c
            where c.id = a.entity_id and ${contractWhere})
          else (select i.protocol || ' — ' || i.title from contracts.document_index i
            where i.id = a.entity_id and ${docWhere})
        end as entity_label
      from contracts.ai_analyses a
      left join core.users u on u.id = a.user_id
      where ${filter}
        and not exists (
          select 1 from unnest(a.document_ids) as used(id)
          where not exists (
            select 1 from contracts.document_index i where i.id = used.id and ${docWhere}))
      order by a.created_at desc`);
    return rows
      .filter((r) => r.entity_label !== null)
      .map((r) => ({
        id: r.id,
        kind: r.kind,
        entityType: r.entity_type,
        entityId: r.entity_id,
        entityLabel: r.entity_label!,
        status: r.status,
        output: 'kind' in r.output ? (r.output as AiAnalysisOutput) : null,
        sources: r.sources,
        flags: r.flags,
        notice: r.notice,
        error: r.error,
        model: r.model,
        promptVersion: r.prompt_version,
        reused: false,
        accepted: r.accepted,
        requestedBy: r.requested_by ?? '',
        createdAt: new Date(r.created_at).toISOString(),
      }));
  }
}

function citationFlags(check: ReturnType<typeof newCheck>): AiAnalysisView['flags'] {
  const flags: AiAnalysisView['flags'] = {};
  if (check.removedCitations) flags.removedCitations = check.removedCitations;
  if (check.removedItems) flags.removedItems = check.removedItems;
  return flags;
}

interface FieldSuggestion {
  type: string;
  value: string;
  label: string;
  excerpt: string;
  page: number | null;
  confidence: 'alta' | 'media' | 'baixa';
}

/**
 * Confere cada sugestão de campo: o trecho tem de estar, palavra por palavra, no trecho do
 * documento citado, e o valor tem de aparecer no trecho. O resto é descartado e contado.
 */
export function verifyExtraction(
  json: string,
  fragments: Map<string, Fragment>,
): { fields: FieldSuggestion[]; discarded: number; sources: AiSource[] } {
  const parsed = parseAnalysis('extracao', json);
  const fields: FieldSuggestion[] = [];
  const cited = new Set<string>();
  let discarded = 0;
  for (const c of parsed.campos) {
    const frag = c ? fragments.get(c.ref.trim().toUpperCase()) : undefined;
    const excerptOk =
      c && frag && c.trecho.length >= 8 && norm(frag.content).includes(norm(c.trecho));
    const value = c && excerptOk ? checkFieldValue(c.tipo, c.valor, c.trecho) : null;
    if (!c || !frag || !value) {
      discarded += 1;
      continue;
    }
    if (fields.some((f) => f.type === c.tipo && f.value === value)) continue;
    cited.add(frag.source.ref);
    fields.push({
      type: c.tipo,
      value,
      label: c.rotulo,
      excerpt: c.trecho.replace(/\s+/g, ' ').slice(0, 500),
      page: frag.source.pageStart,
      confidence: c.confianca,
    });
  }
  return { fields, discarded, sources: sourcesFor(fragments, cited) };
}

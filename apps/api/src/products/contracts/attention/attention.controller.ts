import { Body, Controller, Get, Param, ParseUUIDPipe, Post, Query } from '@nestjs/common';
import { ApiTags } from '@nestjs/swagger';
import {
  type AiAttentionOutput,
  type AttentionDashboard,
  type AttentionPage,
  type AttentionPointDetail,
  type AttentionPointSummary,
  attentionAcceptSchema,
  attentionActionSchema,
  attentionDashboardQuerySchema,
  attentionListQuerySchema,
} from '@nexmind/contracts';
import { type SQL, type Transaction, sql } from '@nexmind/database';
import { ZodBody } from '../../../common/openapi/openapi';
import { RequireModule, RequirePermission } from '../../../common/policy/access-policy.decorators';
import { ProblemException } from '../../../common/problem/problem.exception';
import { parseBody, parseQuery } from '../../../common/validation/zod';
import { AccessService } from '../../../core/access/access.service';
import { AuditService } from '../../../core/audit/audit.service';
import type { TenantRequestContext } from '../../../core/auth/auth.types';
import { CurrentTenant } from '../../../core/tenancy/current-tenant.decorator';
import { TenantDb } from '../../../core/tenancy/tenant-db.service';
import { AnalysisService } from '../ai/analysis.service';
import { ContractAccess } from '../contract-access.service';

export const ATTENTION_READ = 'contracts:attention:read';
export const ATTENTION_MANAGE = 'contracts:attention:manage';

/** Mínimo de pontos resolvidos para mostrar o tempo médio de tratamento. */
export const MIN_TREATED_FOR_AVERAGE = 5;

const OPEN = sql`p.status in ('aberto', 'em_tratamento')`;

interface PointRow extends Record<string, unknown> {
  id: string;
  origin: AttentionPointSummary['origin'];
  rule_code: string;
  entity_type: string;
  category: AttentionPointSummary['category'];
  level: AttentionPointSummary['level'];
  status: AttentionPointSummary['status'];
  title: string;
  contract_id: string | null;
  contract_number: string | null;
  supplier_id: string | null;
  supplier_name: string | null;
  responsible_id: string | null;
  responsible_name: string | null;
  due_on: string | null;
  opened_at: string | Date;
  closed_at: string | Date | null;
}

const SELECT = sql`
  select p.id, p.origin, p.rule_code, p.entity_type, p.category, p.level, p.status, p.title,
    p.contract_id, c.number as contract_number, p.supplier_id, s.name as supplier_name,
    p.responsible_membership_id as responsible_id, ru.full_name as responsible_name,
    p.due_on::text as due_on, p.opened_at, p.closed_at`;
const FROM = sql`
  from contracts.attention_points p
  left join contracts.contracts c on c.id = p.contract_id
  left join contracts.suppliers s on s.id = p.supplier_id
  left join core.memberships rm on rm.id = p.responsible_membership_id
  left join core.users ru on ru.id = rm.user_id`;

const LEVEL_ORDER = sql`array_position(array['critico', 'alto', 'moderado', 'baixo', 'informativo']::text[], p.level)`;

function hrefOf(r: PointRow): string | null {
  if (r.entity_type === 'certidao' && r.supplier_id) return `/fornecedores/${r.supplier_id}`;
  if (r.contract_id) return `/contratos/${r.contract_id}`;
  return null;
}

const toSummary = (r: PointRow): AttentionPointSummary => ({
  id: r.id,
  origin: r.origin,
  ruleCode: r.rule_code,
  category: r.category,
  level: r.level,
  status: r.status,
  title: r.title,
  contract: r.contract_id ? { id: r.contract_id, number: r.contract_number ?? '' } : null,
  supplier: r.supplier_id ? { id: r.supplier_id, name: r.supplier_name ?? '' } : null,
  responsible: r.responsible_id ? { id: r.responsible_id, name: r.responsible_name ?? '' } : null,
  dueOn: r.due_on,
  openedAt: new Date(r.opened_at).toISOString(),
  closedAt: r.closed_at ? new Date(r.closed_at).toISOString() : null,
  href: hrefOf(r),
});

/**
 * Pontos de atenção (fase 12, entrega 5): lista, detalhe com histórico, tratamento e painel. A
 * rotina diária abre e encerra os pontos por regra e projeção; aqui a pessoa assume, define
 * responsável e prazo, comenta, resolve ou descarta com justificativa, e aceita sugestão da IA.
 * O alcance é o do contrato; ponto de certidão segue a leitura de fornecedores e ponto de
 * carteira (concentração de vencimentos) só aparece para quem vê todos os contratos.
 */
@ApiTags('pontos de atenção')
@Controller({ path: 'attention-points', version: '1' })
@RequireModule('contracts.risks')
export class AttentionController {
  constructor(
    private readonly tenantDb: TenantDb,
    private readonly access: AccessService,
    private readonly contracts: ContractAccess,
    private readonly audit: AuditService,
    private readonly analyses: AnalysisService,
  ) {}

  /** Condição de pontos visíveis (alias `p`). */
  private async visibility(tx: Transaction, tenant: TenantRequestContext): Promise<SQL> {
    const perms = new Set(await this.access.permissionCodes(tx, tenant.membershipId));
    const v = await this.contracts.visibility(tx, tenant).catch(() => null);
    const parts: SQL[] = [];
    if (v) {
      parts.push(sql`(p.contract_id is not null and exists (
        select 1 from contracts.contracts c where c.id = p.contract_id and ${v.where}))`);
      if (v.scope === 'all') parts.push(sql`(p.contract_id is null and p.supplier_id is null)`);
    }
    if (perms.has('contracts:supplier:read')) {
      parts.push(sql`(p.contract_id is null and p.supplier_id is not null)`);
    }
    return parts.length ? sql`(${sql.join(parts, sql` or `)})` : sql`false`;
  }

  private filters(q: {
    category?: string;
    contractId?: string;
    supplierId?: string;
    unitId?: string;
    from?: string;
    to?: string;
  }): SQL[] {
    const f: SQL[] = [];
    if (q.category) f.push(sql`p.category = ${q.category}`);
    if (q.contractId) f.push(sql`p.contract_id = ${q.contractId}`);
    if (q.supplierId) {
      f.push(sql`(p.supplier_id = ${q.supplierId} or c.supplier_id = ${q.supplierId})`);
    }
    if (q.unitId) f.push(sql`c.managing_unit_id = ${q.unitId}`);
    if (q.from) f.push(sql`p.opened_at >= ${q.from}::date`);
    if (q.to) f.push(sql`p.opened_at < ${q.to}::date + 1`);
    return f;
  }

  @Get()
  @RequirePermission(ATTENTION_READ)
  list(
    @CurrentTenant() tenant: TenantRequestContext,
    @Query() raw: unknown,
  ): Promise<AttentionPage> {
    const q = parseQuery(attentionListQuerySchema, raw);
    return this.tenantDb.run(tenant, async (tx) => {
      const where = [await this.visibility(tx, tenant), ...this.filters(q)];
      if (q.status === 'abertos') where.push(OPEN);
      else if (q.status !== 'todos') where.push(sql`p.status = ${q.status}`);
      if (q.level) where.push(sql`p.level = ${q.level}`);
      if (q.origin) where.push(sql`p.origin = ${q.origin}`);
      if (q.mine) where.push(sql`p.responsible_membership_id = ${tenant.membershipId}`);
      const cond = sql.join(where, sql` and `);
      const dir = q.dir === 'desc' ? sql`desc` : sql`asc`;
      const order =
        q.sort === 'level'
          ? sql`${LEVEL_ORDER} ${dir}, p.opened_at desc`
          : sql`p.opened_at ${dir}, ${LEVEL_ORDER}`;
      const { rows } = await tx.execute<PointRow>(sql`
        ${SELECT} ${FROM} where ${cond} order by ${order}, p.id
        limit ${q.pageSize} offset ${(q.page - 1) * q.pageSize}`);
      const { rows: total } = await tx.execute<{ n: number }>(sql`
        select count(*)::int as n ${FROM} where ${cond}`);
      return { items: rows.map(toSummary), total: total[0]!.n, page: q.page, pageSize: q.pageSize };
    });
  }

  @Get('dashboard')
  @RequirePermission(ATTENTION_READ)
  dashboard(
    @CurrentTenant() tenant: TenantRequestContext,
    @Query() raw: unknown,
  ): Promise<AttentionDashboard> {
    const q = parseQuery(attentionDashboardQuerySchema, raw);
    return this.tenantDb.run(tenant, async (tx) => {
      const cond = sql.join([await this.visibility(tx, tenant), ...this.filters(q)], sql` and `);
      const count = async <T extends Record<string, unknown>>(query: SQL) =>
        (await tx.execute<T>(query)).rows;
      const byCategory = await count<{
        category: AttentionDashboard['byCategory'][0]['category'];
        open: number;
      }>(sql`
        select p.category, count(*)::int as open ${FROM} where ${cond} and ${OPEN}
        group by 1 order by 2 desc`);
      const byLevel = await count<{
        level: AttentionDashboard['byLevel'][0]['level'];
        open: number;
      }>(sql`
        select p.level, count(*)::int as open ${FROM} where ${cond} and ${OPEN}
        group by 1 order by ${sql.raw(`array_position(array['critico', 'alto', 'moderado', 'baixo', 'informativo']::text[], p.level)`)}`);
      const byStatus = await count<{
        status: AttentionDashboard['byStatus'][0]['status'];
        total: number;
      }>(sql`
        select p.status, count(*)::int as total ${FROM} where ${cond} group by 1 order by 2 desc`);
      const evolution = await count<{ month: string; opened: number; closed: number }>(sql`
        with months as (
          select to_char(m, 'YYYY-MM') as month from generate_series(
            date_trunc('month', now()) - interval '11 months', date_trunc('month', now()),
            interval '1 month') m
        ),
        pts as (select p.opened_at, p.closed_at ${FROM} where ${cond})
        select months.month,
          (select count(*)::int from pts where to_char(pts.opened_at, 'YYYY-MM') = months.month) as opened,
          (select count(*)::int from pts where to_char(pts.closed_at, 'YYYY-MM') = months.month) as closed
        from months order by months.month`);
      const topContracts = await count<{ id: string; number: string; open: number }>(sql`
        select p.contract_id as id, c.number, count(*)::int as open ${FROM}
        where ${cond} and ${OPEN} and p.contract_id is not null
        group by 1, 2 order by 3 desc, 2 limit 5`);
      const [avg] = await count<{ n: number; days: string | null }>(sql`
        select count(*)::int as n,
          avg(extract(epoch from (p.closed_at - p.opened_at)) / 86400)::numeric(10, 1)::text as days
        ${FROM} where ${cond} and p.status = 'resolvido'`);
      return {
        open: byCategory.reduce((s, r) => s + r.open, 0),
        byCategory,
        byLevel,
        byStatus,
        evolution,
        topContracts,
        averageTreatmentDays:
          avg && avg.n >= MIN_TREATED_FOR_AVERAGE && avg.days !== null ? Number(avg.days) : null,
        treatedCount: avg?.n ?? 0,
      };
    });
  }

  @Get(':id')
  @RequirePermission(ATTENTION_READ)
  get(
    @CurrentTenant() tenant: TenantRequestContext,
    @Param('id', ParseUUIDPipe) id: string,
  ): Promise<AttentionPointDetail> {
    return this.tenantDb.run(tenant, (tx) => this.load(tx, tenant, id));
  }

  private async load(
    tx: Transaction,
    tenant: TenantRequestContext,
    id: string,
  ): Promise<AttentionPointDetail> {
    const vis = await this.visibility(tx, tenant);
    const { rows } = await tx.execute<
      PointRow & {
        criterion: string;
        evidence: Record<string, unknown>;
        suggestion: string | null;
        confidence: AttentionPointDetail['confidence'];
        sources: AttentionPointDetail['sources'];
        analysis_id: string | null;
      }
    >(sql`
      ${SELECT}, p.criterion, p.evidence, p.suggestion, p.confidence, p.sources, p.analysis_id
      ${FROM} where p.id = ${id} and ${vis}`);
    const r = rows[0];
    if (!r) throw new ProblemException('notFound', 'Ponto de atenção não encontrado.');
    const { rows: ev } = await tx.execute<{
      id: string;
      kind: AttentionPointDetail['events'][0]['kind'];
      note: string | null;
      by: string | null;
      created_at: string | Date;
    }>(sql`
      select e.id, e.kind, e.note, u.full_name as by, e.created_at
      from contracts.attention_point_events e left join core.users u on u.id = e.user_id
      where e.point_id = ${id} order by e.created_at, e.id`);
    const perms = new Set(await this.access.permissionCodes(tx, tenant.membershipId));
    return {
      ...toSummary(r),
      criterion: r.criterion,
      evidence: r.evidence,
      suggestion: r.suggestion,
      confidence: r.confidence,
      sources: r.sources,
      analysisId: r.analysis_id,
      events: ev.map((e) => ({
        id: e.id,
        kind: e.kind,
        note: e.note,
        by: e.by,
        createdAt: new Date(e.created_at).toISOString(),
      })),
      can: { manage: perms.has(ATTENTION_MANAGE) },
    };
  }

  private async event(
    tx: Transaction,
    tenant: TenantRequestContext,
    pointId: string,
    kind: string,
    note: string | null,
    data: Record<string, unknown> = {},
  ) {
    await tx.execute(sql`
      insert into contracts.attention_point_events (tenant_id, point_id, kind, note, data, user_id)
      values (core.current_tenant_id(), ${pointId}, ${kind}, ${note}, ${JSON.stringify(data)}::jsonb,
        ${tenant.userId})`);
  }

  /** Tratamento do ponto: assumir, responsável, prazo, comentário, resolver ou descartar. */
  @Post(':id/actions')
  @RequirePermission(ATTENTION_MANAGE)
  @ZodBody(attentionActionSchema)
  act(
    @CurrentTenant() tenant: TenantRequestContext,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() raw: unknown,
  ): Promise<AttentionPointDetail> {
    const body = parseBody(attentionActionSchema, raw);
    return this.tenantDb.run(tenant, async (tx) => {
      const vis = await this.visibility(tx, tenant);
      const { rows } = await tx.execute<{
        status: string;
        responsible_membership_id: string | null;
        due_on: string | null;
      }>(sql`
        select p.status, p.responsible_membership_id, p.due_on::text as due_on
        from contracts.attention_points p where p.id = ${id} and ${vis} for update of p`);
      const p = rows[0];
      if (!p) throw new ProblemException('notFound', 'Ponto de atenção não encontrado.');
      const open = p.status === 'aberto' || p.status === 'em_tratamento';
      if (!open && body.action !== 'comentar') {
        throw new ProblemException('invalidState', 'O ponto de atenção já está encerrado.');
      }
      const note = body.note?.trim() || null;
      switch (body.action) {
        case 'assumir':
          await tx.execute(sql`
            update contracts.attention_points
            set responsible_membership_id = ${tenant.membershipId}, status = 'em_tratamento'
            where id = ${id}`);
          await this.event(tx, tenant, id, 'assumido', note);
          break;
        case 'responsavel': {
          const { rows: m } = await tx.execute<{ id: string }>(sql`
            select id from core.memberships where id = ${body.membershipId} and status = 'active'`);
          if (!m[0]) throw new ProblemException('validation', 'Pessoa não encontrada no órgão.');
          await tx.execute(sql`
            update contracts.attention_points
            set responsible_membership_id = ${body.membershipId}, status = 'em_tratamento'
            where id = ${id}`);
          await this.event(tx, tenant, id, 'responsavel', note, {
            membershipId: body.membershipId,
          });
          break;
        }
        case 'prazo':
          await tx.execute(sql`
            update contracts.attention_points set due_on = ${body.dueOn}::date where id = ${id}`);
          await this.event(tx, tenant, id, 'prazo', note, { before: p.due_on, after: body.dueOn });
          break;
        case 'comentar':
          await this.event(tx, tenant, id, 'comentario', note);
          break;
        case 'resolver':
        case 'descartar': {
          const status = body.action === 'resolver' ? 'resolvido' : 'descartado';
          await tx.execute(sql`
            update contracts.attention_points set status = ${status}, closed_at = now()
            where id = ${id}`);
          await this.event(tx, tenant, id, status, note);
          break;
        }
      }
      await this.audit.record(tx, tenant, {
        action: `attention_point.${body.action}`,
        entityType: 'attention_point',
        entityId: id,
        before: { status: p.status, responsible: p.responsible_membership_id, dueOn: p.due_on },
        after: { action: body.action },
        reason: body.action === 'descartar' ? (note ?? undefined) : undefined,
      });
      return this.load(tx, tenant, id);
    });
  }

  /**
   * Aceita uma sugestão da IA (análise "pontos de atenção" do contrato): vira ponto com origem
   * "ia", confiança e trechos citados. Sem aceite, a sugestão não é ponto de atenção.
   */
  @Post('accept')
  @RequirePermission(ATTENTION_MANAGE)
  @ZodBody(attentionAcceptSchema)
  async accept(
    @CurrentTenant() tenant: TenantRequestContext,
    @Body() raw: unknown,
  ): Promise<AttentionPointDetail> {
    const body = parseBody(attentionAcceptSchema, raw);
    const analysis = await this.analyses.get(tenant, body.analysisId);
    const out = analysis.output as AiAttentionOutput | null;
    const s = out?.kind === 'pontos_atencao' ? out.suggestions[body.index] : undefined;
    if (!s || analysis.entityType !== 'contrato') {
      throw new ProblemException('notFound', 'Sugestão não encontrada.');
    }
    const subject = `ia:${analysis.id}:${body.index}`;
    return this.tenantDb.run(tenant, async (tx) => {
      const { rows: dup } = await tx.execute<{ id: string }>(sql`
        select id from contracts.attention_points
        where rule_code = 'ia_sugestao' and subject_key = ${subject}`);
      if (dup[0]) throw new ProblemException('conflict', 'Esta sugestão já foi aceita.');
      const sources = analysis.sources.filter((src) => s.refs.includes(src.ref));
      const { rows } = await tx.execute<{ id: string }>(sql`
        insert into contracts.attention_points (tenant_id, origin, rule_code, subject_key,
          entity_type, entity_id, contract_id, category, level, title, criterion, evidence,
          suggestion, confidence, sources, analysis_id, created_by)
        values (core.current_tenant_id(), 'ia', 'ia_sugestao', ${subject}, 'contrato',
          ${analysis.entityId}, ${analysis.entityId}, ${s.category}, ${s.level}, ${s.title},
          ${'Sugestão da IA a partir dos documentos e ocorrências do contrato, aceita por uma pessoa.'},
          ${JSON.stringify({ descricao: s.text, analise: analysis.id, modelo: analysis.model })}::jsonb,
          ${s.suggestion || null}, ${s.confidence}, ${JSON.stringify(sources)}::jsonb,
          ${analysis.id}, ${tenant.userId})
        returning id`);
      const id = rows[0]!.id;
      await this.event(tx, tenant, id, 'aberto', 'Sugestão da IA aceita.', {
        analysisId: analysis.id,
        index: body.index,
      });
      await this.audit.record(tx, tenant, {
        action: 'attention_point.accepted_ai',
        entityType: 'attention_point',
        entityId: id,
        after: { analysisId: analysis.id, index: body.index, contractId: analysis.entityId },
      });
      // o ponto aceito segue o alcance normal do contrato
      return this.load(tx, tenant, id);
    });
  }
}

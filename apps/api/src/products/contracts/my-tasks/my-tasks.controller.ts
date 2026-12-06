import { Controller, Get, HttpCode, Param, ParseUUIDPipe, Post, Query } from '@nestjs/common';
import { ApiTags } from '@nestjs/swagger';
import {
  MY_TASK_CLAIM_SOURCES,
  MY_TASK_GROUPS,
  type MyTask,
  type MyTaskGroup,
  type MyTaskList,
  type MyTaskSource,
  myTaskQuerySchema,
} from '@nexmind/contracts';
import { type SQL, type Transaction, sql } from '@nexmind/database';
import { AnyMember } from '../../../common/policy/access-policy.decorators';
import { ProblemException } from '../../../common/problem/problem.exception';
import { parseQuery } from '../../../common/validation/zod';
import { AccessService } from '../../../core/access/access.service';
import type { TenantRequestContext } from '../../../core/auth/auth.types';
import { CurrentTenant } from '../../../core/tenancy/current-tenant.decorator';
import { TenantDb } from '../../../core/tenancy/tenant-db.service';
import { ContractAccess, uuidList } from '../contract-access.service';
import { TODAY } from '../documents/document-query';
import {
  type SourceContext,
  type SourceRow,
  TASK_SOURCES,
  type TaskSource,
} from './my-task-sources';

const LIMIT_PER_SOURCE = 200;
const iso = (d: Date | string | null) => (d ? new Date(d).toISOString() : null);

interface ClaimRow extends Record<string, unknown> {
  source: string;
  entity_id: string;
  step_key: string;
  membership_id: string;
  name: string;
}

/**
 * Minhas tarefas (fase 10, §10): pendências de quem está logado em todos os módulos ativos.
 * Cada fonte só é lida com a permissão de leitura do próprio módulo e o mesmo alcance das telas
 * de origem; a ação acontece na tela do módulo (`href`). "Assumir" trava pendências de perfil,
 * unidade ou designação contra dois usuários ao mesmo tempo.
 */
@ApiTags('Minhas tarefas')
@Controller({ version: '1' })
export class MyTasksController {
  constructor(
    private readonly tenantDb: TenantDb,
    private readonly access: AccessService,
    private readonly contracts: ContractAccess,
  ) {}

  @Get('my-tasks')
  @AnyMember()
  list(@CurrentTenant() tenant: TenantRequestContext, @Query() raw: unknown): Promise<MyTaskList> {
    const q = parseQuery(myTaskQuerySchema, raw);
    return this.tenantDb.run(tenant, async (tx) => {
      const ctx = await this.context(tx, tenant);
      const sources = await this.readable(ctx);
      const today = await this.today(tx);
      const items: MyTask[] = [];
      for (const src of sources) {
        if (q.source && q.source !== src.source) continue;
        const open = await src.open(ctx);
        const done = await src.done(ctx);
        const claims = await this.claims(tx, src.source, open);
        const openIds = new Set(open.map((r) => r.id));
        for (const r of open) items.push(this.toTask(src, r, tenant, today, claims));
        for (const r of done) {
          if (!openIds.has(r.id)) items.push(this.toTask(src, r, tenant, today, claims));
        }
      }
      const visible = items.filter((t) => {
        // Pendência de perfil assumida por outra pessoa sai da lista de quem não assumiu.
        if (t.claimedBy && t.claimedBy.membershipId !== tenant.membershipId) return false;
        if (!q.q) return true;
        const term = q.q.toLocaleLowerCase('pt-BR');
        return [t.title, t.stage, t.contract?.number ?? '', t.assigneeLabel].some((s) =>
          s.toLocaleLowerCase('pt-BR').includes(term),
        );
      });
      const counts = Object.fromEntries(Object.keys(MY_TASK_GROUPS).map((g) => [g, 0])) as Record<
        MyTaskGroup,
        number
      >;
      for (const t of visible) counts[t.group] += 1;
      const filtered = q.group ? visible.filter((t) => t.group === q.group) : visible;
      filtered.sort(byUrgency);
      return {
        items: filtered,
        counts,
        sources: sources.map((s) => s.source),
        limitPerSource: LIMIT_PER_SOURCE,
      };
    });
  }

  @Post('my-tasks/:source/:id/claim')
  @AnyMember()
  @HttpCode(200)
  claim(
    @CurrentTenant() tenant: TenantRequestContext,
    @Param('source') source: string,
    @Param('id', ParseUUIDPipe) id: string,
  ): Promise<MyTask> {
    return this.tenantDb.run(tenant, async (tx) => {
      const { src, row, ctx } = await this.findOpen(tx, tenant, source, id);
      if (row.assignment === 'pessoa') {
        throw new ProblemException('invalidState', 'Pendência de pessoa não precisa ser assumida.');
      }
      const { rows } = await tx.execute<{ membership_id: string }>(sql`
        insert into contracts.task_claims (tenant_id, source, entity_id, step_key, membership_id)
        values (${tenant.tenantId}, ${src.source}, ${id}, ${row.step_key}, ${tenant.membershipId})
        on conflict (tenant_id, source, entity_id) do update
          set step_key = excluded.step_key, membership_id = excluded.membership_id,
            claimed_at = now()
          where contracts.task_claims.step_key <> excluded.step_key
            or contracts.task_claims.membership_id = excluded.membership_id
        returning membership_id`);
      if (!rows[0]) {
        throw new ProblemException('conflict', 'Outra pessoa já assumiu esta pendência.');
      }
      const claims = await this.claims(tx, src.source, [row]);
      return this.toTask(src, row, tenant, await this.today(ctx.tx), claims);
    });
  }

  @Post('my-tasks/:source/:id/release')
  @AnyMember()
  @HttpCode(204)
  release(
    @CurrentTenant() tenant: TenantRequestContext,
    @Param('source') source: string,
    @Param('id', ParseUUIDPipe) id: string,
  ): Promise<void> {
    return this.tenantDb.run(tenant, async (tx) => {
      this.claimSource(source);
      const { rows } = await tx.execute<{ membership_id: string }>(sql`
        select membership_id from contracts.task_claims
        where source = ${source} and entity_id = ${id} for update`);
      const claim = rows[0];
      if (!claim) return;
      if (claim.membership_id !== tenant.membershipId) {
        throw new ProblemException('forbidden', 'Só quem assumiu libera a pendência.');
      }
      await tx.execute(sql`
        delete from contracts.task_claims where source = ${source} and entity_id = ${id}`);
    });
  }

  // -------------------------------------------------------------------------------------------

  private claimSource(source: string): Exclude<MyTaskSource, 'fluxo'> {
    if (source === 'fluxo') {
      throw new ProblemException(
        'invalidState',
        'Tarefa do fluxo genérico é assumida na própria tarefa (workflow-tasks/:id/claim).',
      );
    }
    if (!(MY_TASK_CLAIM_SOURCES as string[]).includes(source)) {
      throw new ProblemException('notFound', 'Tipo de pendência desconhecido.');
    }
    return source as Exclude<MyTaskSource, 'fluxo'>;
  }

  private async findOpen(
    tx: Transaction,
    tenant: TenantRequestContext,
    source: string,
    id: string,
  ): Promise<{ src: TaskSource; row: SourceRow; ctx: SourceContext }> {
    const code = this.claimSource(source);
    const ctx = await this.context(tx, tenant);
    const src = (await this.readable(ctx)).find((s) => s.source === code);
    if (!src) throw new ProblemException('notFound', 'Pendência não encontrada.');
    const rows = await src.open({ ...ctx, onlyId: id });
    const row = rows[0];
    if (!row) throw new ProblemException('notFound', 'Pendência não encontrada entre as suas.');
    return { src, row, ctx };
  }

  private async context(tx: Transaction, tenant: TenantRequestContext): Promise<SourceContext> {
    const perms = new Set(await this.access.permissionCodes(tx, tenant.membershipId));
    let contractWhere: SQL | null = null;
    if (perms.has('contracts:contract:read') || perms.has('contracts:contract:read_assigned')) {
      contractWhere = (await this.contracts.visibility(tx, tenant)).where;
    }
    return { tx, tenant, perms, access: this.access, contractWhere, limit: LIMIT_PER_SOURCE };
  }

  private async readable(ctx: SourceContext): Promise<TaskSource[]> {
    const modules = [...new Set(TASK_SOURCES.map((s) => s.module))];
    const { rows } = await ctx.tx.execute<{ code: string; ok: boolean }>(sql`
      select m.code, core.module_enabled(m.code) as ok
      from unnest(string_to_array(${modules.join(',')}, ',')) as m(code)`);
    const enabled = new Set(rows.filter((r) => r.ok).map((r) => r.code));
    return TASK_SOURCES.filter((s) => enabled.has(s.module) && s.readable(ctx));
  }

  private async today(tx: Transaction): Promise<string> {
    const { rows } = await tx.execute<{ d: string }>(sql`select ${TODAY}::text as d`);
    return rows[0]!.d;
  }

  private async claims(
    tx: Transaction,
    source: MyTaskSource,
    rows: SourceRow[],
  ): Promise<Map<string, ClaimRow>> {
    if (source === 'fluxo' || rows.length === 0) return new Map();
    const { rows: claims } = await tx.execute<ClaimRow>(sql`
      select tc.source, tc.entity_id, tc.step_key, tc.membership_id, u.full_name as name
      from contracts.task_claims tc
      join core.memberships m on m.id = tc.membership_id
      join core.users u on u.id = m.user_id
      where tc.source = ${source} and tc.entity_id = any(${uuidList(rows.map((r) => r.id))})`);
    return new Map(claims.map((c) => [c.entity_id, c]));
  }

  private toTask(
    src: TaskSource,
    r: SourceRow,
    tenant: TenantRequestContext,
    today: string,
    claims: Map<string, ClaimRow>,
  ): MyTask {
    let claimedBy: MyTask['claimedBy'] = null;
    if (r.claimed_membership_id) {
      claimedBy = { membershipId: r.claimed_membership_id, name: r.claimed_name ?? '' };
    } else if (!r.done) {
      // A trava só vale para a etapa em que foi feita.
      const c = claims.get(r.id);
      if (c && c.step_key === r.step_key) {
        claimedBy = { membershipId: c.membership_id, name: c.name };
      }
    }
    const overdue = !r.done && r.due_on !== null && r.due_on < today;
    const mineClaimed = claimedBy?.membershipId === tenant.membershipId;
    const group: MyTaskGroup = r.done
      ? 'concluidas'
      : overdue
        ? 'vencidas'
        : r.waiting
          ? 'aguardando_terceiros'
          : r.returned
            ? 'devolvidas'
            : r.started || mineClaimed
              ? 'em_andamento'
              : 'pendentes';
    return {
      key: `${src.source}:${r.id}`,
      source: src.source,
      id: r.id,
      title: r.title,
      contract: r.contract_id ? { id: r.contract_id, number: r.contract_number ?? '' } : null,
      stage: src.stageLabel(r),
      status: r.status,
      assignment: r.assignment,
      assigneeLabel: r.assignee_label,
      claimable: !r.done && r.assignment !== 'pessoa' && !claimedBy,
      claimedBy,
      dueOn: r.due_on,
      overdue,
      priority: r.priority,
      receivedAt: iso(r.received_at)!,
      group,
      lastEvent: r.last_at ? { at: iso(r.last_at)!, by: r.last_by, text: r.last_text } : null,
      href: r.href,
    };
  }
}

const PRIORITY_RANK = { urgente: 0, alta: 1, media: 2, baixa: 3 } as const;

/** Vencidas e com prazo mais curto primeiro; depois prioridade e ordem de chegada. */
function byUrgency(a: MyTask, b: MyTask): number {
  if (a.group === 'concluidas' || b.group === 'concluidas') {
    return a.group === b.group
      ? b.receivedAt.localeCompare(a.receivedAt)
      : a.group === 'concluidas'
        ? 1
        : -1;
  }
  const due = (a.dueOn ?? '9999-12-31').localeCompare(b.dueOn ?? '9999-12-31');
  if (due !== 0) return due;
  const p = PRIORITY_RANK[a.priority] - PRIORITY_RANK[b.priority];
  if (p !== 0) return p;
  return a.receivedAt.localeCompare(b.receivedAt);
}

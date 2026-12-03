import { ApiTags } from '@nestjs/swagger';
import {
  Body,
  Controller,
  Get,
  Headers,
  Param,
  ParseUUIDPipe,
  Patch,
  Post,
  Put,
  Query,
} from '@nestjs/common';
import {
  checklistDuplicateSchema,
  checklistItemsReplaceSchema,
  checklistListQuerySchema,
  checklistNewVersionSchema,
  checklistTemplateCreateSchema,
  checklistTemplateUpdateSchema,
  type ChecklistItem,
  type ChecklistItemInput,
  type ChecklistResponseType,
  type ChecklistTemplateDetail,
  type ChecklistTemplateSummary,
  type ChecklistVersion,
  type ChecklistVersionStatus,
  type ObjectType,
} from '@nexmind/contracts';
import { type SQL, type Transaction, sql } from '@nexmind/database';
import { RequireModule, RequirePermission } from '../../../common/policy/access-policy.decorators';
import { ProblemException } from '../../../common/problem/problem.exception';
import { parseBody, parseQuery } from '../../../common/validation/zod';
import { AuditService } from '../../../core/audit/audit.service';
import type { TenantRequestContext } from '../../../core/auth/auth.types';
import { CurrentTenant } from '../../../core/tenancy/current-tenant.decorator';
import { TenantDb } from '../../../core/tenancy/tenant-db.service';
import { isUniqueViolation } from '../shared';
import { IdempotencyService } from './idempotency.service';
import { iso, recordHistory } from './record-history';

const READ = 'contracts:inspection:read';
const MANAGE = 'contracts:inspection:checklist_manage';

interface TemplateRow extends Record<string, unknown> {
  id: string;
  code: string | null;
  name: string;
  description: string | null;
  object_types: ObjectType[];
  is_system: boolean;
  active: boolean;
  duplicated_from_id: string | null;
  published_id: string | null;
  published_number: number | null;
  published_items: number | null;
  draft_id: string | null;
  draft_number: number | null;
}

interface ItemRow extends Record<string, unknown> {
  id: string;
  position: number;
  section: string | null;
  question: string;
  criterion: string | null;
  response_type: ChecklistResponseType;
  required: boolean;
  allow_not_applicable: boolean;
  evidence_on_non_conformity: boolean;
  number_unit: string | null;
}

const TEMPLATE_SELECT = sql`
  select t.id, t.code, t.name, t.description, t.object_types, t.is_system, t.active,
    t.duplicated_from_id,
    pv.id as published_id, pv.version_number as published_number,
    (select count(*)::int from contracts.checklist_template_items it
      where it.template_version_id = pv.id) as published_items,
    dv.id as draft_id, dv.version_number as draft_number
  from contracts.checklist_templates t
  left join lateral (
    select v.id, v.version_number from contracts.checklist_template_versions v
    where v.template_id = t.id and v.status = 'publicada'
    order by v.version_number desc limit 1) pv on true
  left join contracts.checklist_template_versions dv
    on dv.template_id = t.id and dv.status = 'rascunho'`;

const toSummary = (r: TemplateRow): ChecklistTemplateSummary => ({
  id: r.id,
  code: r.code,
  name: r.name,
  description: r.description,
  objectTypes: r.object_types,
  isSystem: r.is_system,
  active: r.active,
  duplicatedFromId: r.duplicated_from_id,
  publishedVersion:
    r.published_id && r.published_number !== null
      ? { id: r.published_id, versionNumber: r.published_number, items: r.published_items ?? 0 }
      : null,
  draftVersion:
    r.draft_id && r.draft_number !== null
      ? { id: r.draft_id, versionNumber: r.draft_number }
      : null,
});

const toItem = (r: ItemRow): ChecklistItem => ({
  id: r.id,
  position: r.position,
  section: r.section,
  question: r.question,
  criterion: r.criterion,
  responseType: r.response_type,
  required: r.required,
  allowNotApplicable: r.allow_not_applicable,
  evidenceOnNonConformity: r.evidence_on_non_conformity,
  numberUnit: r.number_unit,
});

/**
 * Modelos de checklist do órgão (fase 05). Cada modelo tem versões: o rascunho é editado à
 * vontade; publicada, a versão fica imutável (o banco recusa) e é ela que a inspeção usa. Para
 * mudar um modelo publicado, cria-se uma nova versão (cópia das perguntas) e publica-se de novo,
 * sem alterar o que já foi respondido. Os modelos são do órgão, não de um contrato.
 */
@ApiTags('Fiscalização')
@Controller({ version: '1' })
@RequireModule('contracts.inspection')
export class ChecklistTemplatesController {
  constructor(
    private readonly tenantDb: TenantDb,
    private readonly audit: AuditService,
    private readonly idempotency: IdempotencyService,
  ) {}

  @Get('checklist-templates')
  @RequirePermission(READ)
  list(@CurrentTenant() tenant: TenantRequestContext, @Query() raw: unknown) {
    const q = parseQuery(checklistListQuerySchema, raw);
    return this.tenantDb.run(tenant, async (tx) => {
      const where: SQL[] = [sql`true`];
      if (q.objectType) {
        where.push(sql`(t.object_types = '{}' or ${q.objectType} = any(t.object_types))`);
      }
      if (q.active) where.push(sql`t.active = ${q.active === 'true'}`);
      const { rows } = await tx.execute<TemplateRow>(sql`
        ${TEMPLATE_SELECT}
        where ${sql.join(where, sql` and `)}
        order by t.active desc, t.name`);
      return { items: rows.map(toSummary) };
    });
  }

  @Get('checklist-templates/:id')
  @RequirePermission(READ)
  detail(@CurrentTenant() tenant: TenantRequestContext, @Param('id', ParseUUIDPipe) id: string) {
    return this.tenantDb.run(tenant, async (tx): Promise<ChecklistTemplateDetail> => {
      const template = await this.loadTemplate(tx, id);
      const { rows } = await tx.execute<{
        id: string;
        version_number: number;
        status: ChecklistVersionStatus;
        published_at: Date | null;
      }>(sql`
        select id, version_number, status, published_at
        from contracts.checklist_template_versions
        where template_id = ${id} order by version_number desc`);
      return {
        ...toSummary(template),
        versions: rows.map((r) => ({
          id: r.id,
          versionNumber: r.version_number,
          status: r.status,
          publishedAt: iso(r.published_at),
        })),
      };
    });
  }

  @Get('checklist-templates/:id/history')
  @RequirePermission(READ)
  history(@CurrentTenant() tenant: TenantRequestContext, @Param('id', ParseUUIDPipe) id: string) {
    return this.tenantDb.run(tenant, async (tx) => {
      await this.loadTemplate(tx, id);
      const { rows } = await tx.execute<{ id: string }>(
        sql`select id from contracts.checklist_template_versions where template_id = ${id}`,
      );
      return { items: await recordHistory(tx, [id, ...rows.map((r) => r.id)]) };
    });
  }

  @Get('checklist-template-versions/:id')
  @RequirePermission(READ)
  version(@CurrentTenant() tenant: TenantRequestContext, @Param('id', ParseUUIDPipe) id: string) {
    return this.tenantDb.run(tenant, (tx) => this.loadVersion(tx, id));
  }

  @Post('checklist-templates')
  @RequirePermission(MANAGE)
  create(
    @CurrentTenant() tenant: TenantRequestContext,
    @Headers('idempotency-key') key: string | undefined,
    @Body() raw: unknown,
  ) {
    const body = parseBody(checklistTemplateCreateSchema, raw);
    return this.tenantDb.run(tenant, (tx) =>
      this.idempotency.run(tx, tenant, key, 'checklist-template', body, async () => {
        const { rows } = await tx.execute<{ id: string }>(sql`
          insert into contracts.checklist_templates
            (tenant_id, name, description, object_types, created_by, updated_by)
          values (${tenant.tenantId}, ${body.name}, ${body.description ?? null},
            ${textArray(body.objectTypes)}, ${tenant.userId}, ${tenant.userId})
          returning id`);
        const id = rows[0]!.id;
        const versionId = await this.insertDraft(tx, tenant, id, 1, null);
        await this.insertItems(tx, tenant, versionId, body.items);
        await this.audit.record(tx, tenant, {
          action: 'checklist_template.created',
          entityType: 'checklist_template',
          entityId: id,
          after: { name: body.name, objectTypes: body.objectTypes, items: body.items.length },
        });
        return { id, versionId };
      }),
    );
  }

  @Patch('checklist-templates/:id')
  @RequirePermission(MANAGE)
  update(
    @CurrentTenant() tenant: TenantRequestContext,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() raw: unknown,
  ) {
    const body = parseBody(checklistTemplateUpdateSchema, raw);
    return this.tenantDb.run(tenant, async (tx) => {
      const before = await this.loadTemplate(tx, id);
      const set: SQL[] = [];
      if (body.name !== undefined) set.push(sql`name = ${body.name}`);
      if (body.description !== undefined) set.push(sql`description = ${body.description}`);
      if (body.objectTypes !== undefined) {
        set.push(sql`object_types = ${textArray(body.objectTypes)}`);
      }
      if (body.active !== undefined) set.push(sql`active = ${body.active}`);
      if (set.length === 0) return { id };
      await tx.execute(sql`
        update contracts.checklist_templates
        set ${sql.join(set, sql`, `)}, updated_by = ${tenant.userId}
        where id = ${id}`);
      await this.audit.record(tx, tenant, {
        action: 'checklist_template.updated',
        entityType: 'checklist_template',
        entityId: id,
        before: {
          name: before.name,
          description: before.description,
          objectTypes: before.object_types,
          active: before.active,
        },
        after: body,
      });
      return { id };
    });
  }

  /** Nova versão em rascunho, copiando as perguntas da última publicada. */
  @Post('checklist-templates/:id/versions')
  @RequirePermission(MANAGE)
  newVersion(
    @CurrentTenant() tenant: TenantRequestContext,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() raw: unknown,
  ) {
    const body = parseBody(checklistNewVersionSchema, raw);
    return this.tenantDb.run(tenant, async (tx) => {
      const template = await this.loadTemplate(tx, id);
      if (template.draft_id) {
        throw new ProblemException(
          'invalidState',
          'Este modelo já tem uma versão em rascunho; edite-a ou publique-a.',
        );
      }
      const next = (template.published_number ?? 0) + 1;
      const versionId = await this.insertDraft(tx, tenant, id, next, body.changeNotes ?? null);
      if (template.published_id) await this.copyItems(tx, tenant, template.published_id, versionId);
      await this.audit.record(tx, tenant, {
        action: 'checklist_template.version_created',
        entityType: 'checklist_template',
        entityId: id,
        after: { versionId, versionNumber: next },
      });
      return { id: versionId, versionNumber: next };
    });
  }

  /** Substitui todas as perguntas da versão em rascunho, na ordem enviada. */
  @Put('checklist-template-versions/:id/items')
  @RequirePermission(MANAGE)
  replaceItems(
    @CurrentTenant() tenant: TenantRequestContext,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() raw: unknown,
  ) {
    const body = parseBody(checklistItemsReplaceSchema, raw);
    return this.tenantDb.run(tenant, async (tx) => {
      const version = await this.loadVersion(tx, id);
      if (version.status !== 'rascunho') {
        throw new ProblemException(
          'invalidState',
          'Versão publicada não muda; crie uma nova versão do modelo.',
        );
      }
      await tx.execute(
        sql`delete from contracts.checklist_template_items where template_version_id = ${id}`,
      );
      await this.insertItems(tx, tenant, id, body.items);
      await this.audit.record(tx, tenant, {
        action: 'checklist_template.items_replaced',
        entityType: 'checklist_template_version',
        entityId: id,
        before: { items: version.items.length },
        after: { items: body.items.length },
      });
      return { id, items: body.items.length };
    });
  }

  @Post('checklist-template-versions/:id/publish')
  @RequirePermission(MANAGE)
  publish(@CurrentTenant() tenant: TenantRequestContext, @Param('id', ParseUUIDPipe) id: string) {
    return this.tenantDb.run(tenant, async (tx) => {
      const version = await this.loadVersion(tx, id);
      if (version.status !== 'rascunho') {
        throw new ProblemException('invalidState', 'Esta versão já está publicada.');
      }
      if (version.items.length === 0) {
        throw new ProblemException('validation', 'Verifique os campos informados.', {
          errors: [{ field: 'items', message: 'inclua pelo menos uma pergunta antes de publicar' }],
        });
      }
      await tx.execute(sql`
        update contracts.checklist_template_versions
        set status = 'publicada', published_at = now(), published_by = ${tenant.userId},
          updated_by = ${tenant.userId}
        where id = ${id}`);
      await this.audit.record(tx, tenant, {
        action: 'checklist_template.published',
        entityType: 'checklist_template_version',
        entityId: id,
        after: { templateId: version.templateId, versionNumber: version.versionNumber },
      });
      return { id, status: 'publicada' };
    });
  }

  /** Cópia do modelo (última versão publicada, ou o rascunho se nunca foi publicado). */
  @Post('checklist-templates/:id/duplicate')
  @RequirePermission(MANAGE)
  duplicate(
    @CurrentTenant() tenant: TenantRequestContext,
    @Param('id', ParseUUIDPipe) id: string,
    @Headers('idempotency-key') key: string | undefined,
    @Body() raw: unknown,
  ) {
    const body = parseBody(checklistDuplicateSchema, raw);
    return this.tenantDb.run(tenant, (tx) =>
      this.idempotency.run(tx, tenant, key, `checklist-duplicate:${id}`, body, async () => {
        const source = await this.loadTemplate(tx, id);
        const { rows } = await tx.execute<{ id: string }>(sql`
          insert into contracts.checklist_templates
            (tenant_id, name, description, object_types, duplicated_from_id, created_by, updated_by)
          values (${tenant.tenantId}, ${body.name}, ${source.description},
            ${textArray(source.object_types)}, ${id}, ${tenant.userId}, ${tenant.userId})
          returning id`);
        const newId = rows[0]!.id;
        const versionId = await this.insertDraft(tx, tenant, newId, 1, `Cópia de "${source.name}"`);
        const from = source.published_id ?? source.draft_id;
        if (from) await this.copyItems(tx, tenant, from, versionId);
        await this.audit.record(tx, tenant, {
          action: 'checklist_template.duplicated',
          entityType: 'checklist_template',
          entityId: newId,
          after: { name: body.name, duplicatedFromId: id },
        });
        return { id: newId, versionId };
      }),
    );
  }

  // -----------------------------------------------------------------------------------------

  private async loadTemplate(tx: Transaction, id: string): Promise<TemplateRow> {
    const { rows } = await tx.execute<TemplateRow>(sql`${TEMPLATE_SELECT} where t.id = ${id}`);
    if (!rows[0]) throw new ProblemException('notFound', 'Modelo de checklist não encontrado.');
    return rows[0];
  }

  private async loadVersion(tx: Transaction, id: string): Promise<ChecklistVersion> {
    const { rows } = await tx.execute<{
      id: string;
      template_id: string;
      version_number: number;
      status: ChecklistVersionStatus;
      change_notes: string | null;
      published_at: Date | null;
    }>(sql`
      select id, template_id, version_number, status, change_notes, published_at
      from contracts.checklist_template_versions where id = ${id}`);
    const v = rows[0];
    if (!v) throw new ProblemException('notFound', 'Versão do checklist não encontrada.');
    const { rows: items } = await tx.execute<ItemRow>(sql`
      select id, position, section, question, criterion, response_type, required,
        allow_not_applicable, evidence_on_non_conformity, number_unit
      from contracts.checklist_template_items
      where template_version_id = ${id} order by position`);
    return {
      id: v.id,
      templateId: v.template_id,
      versionNumber: v.version_number,
      status: v.status,
      changeNotes: v.change_notes,
      publishedAt: iso(v.published_at),
      items: items.map(toItem),
    };
  }

  private async insertDraft(
    tx: Transaction,
    tenant: TenantRequestContext,
    templateId: string,
    versionNumber: number,
    changeNotes: string | null,
  ): Promise<string> {
    try {
      const { rows } = await tx.execute<{ id: string }>(sql`
        insert into contracts.checklist_template_versions
          (tenant_id, template_id, version_number, change_notes, created_by, updated_by)
        values (${tenant.tenantId}, ${templateId}, ${versionNumber}, ${changeNotes},
          ${tenant.userId}, ${tenant.userId})
        returning id`);
      return rows[0]!.id;
    } catch (error) {
      if (
        isUniqueViolation(error, 'checklist_template_versions_draft_key') ||
        isUniqueViolation(error, 'checklist_template_versions_number_key')
      ) {
        throw new ProblemException(
          'invalidState',
          'Este modelo já tem uma versão em rascunho; edite-a ou publique-a.',
        );
      }
      throw error;
    }
  }

  private async insertItems(
    tx: Transaction,
    tenant: TenantRequestContext,
    versionId: string,
    items: ChecklistItemInput[],
  ): Promise<void> {
    let position = 0;
    for (const it of items) {
      position += 1;
      await tx.execute(sql`
        insert into contracts.checklist_template_items
          (tenant_id, template_version_id, position, section, question, criterion, response_type,
           required, allow_not_applicable, evidence_on_non_conformity, number_unit,
           created_by, updated_by)
        values (${tenant.tenantId}, ${versionId}, ${position}, ${it.section ?? null},
          ${it.question}, ${it.criterion ?? null}, ${it.responseType}, ${it.required},
          ${it.allowNotApplicable}, ${it.evidenceOnNonConformity}, ${it.numberUnit ?? null},
          ${tenant.userId}, ${tenant.userId})`);
    }
  }

  private async copyItems(
    tx: Transaction,
    tenant: TenantRequestContext,
    fromVersionId: string,
    toVersionId: string,
  ): Promise<void> {
    await tx.execute(sql`
      insert into contracts.checklist_template_items
        (tenant_id, template_version_id, position, section, question, criterion, response_type,
         required, allow_not_applicable, evidence_on_non_conformity, number_unit,
         created_by, updated_by)
      select tenant_id, ${toVersionId}, position, section, question, criterion, response_type,
        required, allow_not_applicable, evidence_on_non_conformity, number_unit,
        ${tenant.userId}, ${tenant.userId}
      from contracts.checklist_template_items
      where template_version_id = ${fromVersionId}
      order by position`);
  }
}

/** Lista de textos como `text[]` num único parâmetro (valores já validados pelo schema). */
const textArray = (values: string[]) => sql`string_to_array(${values.join(',')}, ',')::text[]`;

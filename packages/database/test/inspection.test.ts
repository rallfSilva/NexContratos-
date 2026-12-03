import { uuidv7 } from '@nexmind/shared';
import { and, eq } from 'drizzle-orm';
import pg from 'pg';
import { afterAll, beforeAll, describe, expect, inject, it } from 'vitest';
import {
  createDatabase,
  withTenantContext,
  type Database,
  type Transaction,
} from '../src/client.js';
import * as s from '../src/schema/index.js';

const tenants = inject('tenants');
const NORTE = tenants.find((t) => t.slug === 'exemplo-norte')!.id;
const SUL = tenants.find((t) => t.slug === 'exemplo-sul')!.id;
const ACTOR = uuidv7();

let app: { db: Database; pool: pg.Pool };
let superuser: pg.Pool;

const norte = <T>(work: (tx: Transaction) => Promise<T>) =>
  withTenantContext(app.db, { tenantId: NORTE }, work);
const sul = <T>(work: (tx: Transaction) => Promise<T>) =>
  withTenantContext(app.db, { tenantId: SUL }, work);

async function dbError(work: Promise<unknown>): Promise<string> {
  const error = await work.then(
    () => undefined,
    (e: unknown) => e,
  );
  expect(error, 'a operação deveria ter falhado').toBeInstanceOf(Error);
  const cause = (error as { cause?: { message?: string; constraint?: string } }).cause;
  return [(error as Error).message, cause?.message, cause?.constraint].filter(Boolean).join(' | ');
}

let contractA: string;
let contractB: string;
let itemA: string;
let membership: string;

/** Contrato vigente no órgão do norte, com um item. */
async function newContract(number: string): Promise<{ id: string; itemId: string }> {
  return norte(async (tx) => {
    const [org] = await tx.select().from(s.organizations).limit(1);
    const [supplier] = await tx.select().from(s.suppliers).limit(1);
    const [category] = await tx
      .select()
      .from(s.contractCategories)
      .where(eq(s.contractCategories.code, 'servico_continuo'));
    const id = uuidv7();
    await tx.insert(s.contractRecords).values({
      id,
      tenantId: NORTE,
      organizationId: org!.id,
      supplierId: supplier!.id,
      number,
      object: '[FICTÍCIO] teste da fiscalização',
      year: 2026,
      categoryId: category!.id,
      procurementOrigin: 'dispensa',
      startsOn: '2026-01-01',
      endsOn: '2026-12-31',
      globalValue: '1200.00',
    });
    const [item] = await tx
      .insert(s.contractItems)
      .values({
        tenantId: NORTE,
        contractId: id,
        position: 1,
        description: 'Serviço mensal',
        unit: 'mês',
        quantity: '12',
        unitPrice: '100',
      })
      .returning({ id: s.contractItems.id });
    await tx
      .update(s.contractRecords)
      .set({ status: 'active', approvedAt: new Date() })
      .where(eq(s.contractRecords.id, id));
    return { id, itemId: item!.id };
  });
}

async function publishedChecklist(tx: Transaction, code: string) {
  const [row] = await tx
    .select({ versionId: s.checklistTemplateVersions.id })
    .from(s.checklistTemplateVersions)
    .innerJoin(
      s.checklistTemplates,
      eq(s.checklistTemplates.id, s.checklistTemplateVersions.templateId),
    )
    .where(
      and(eq(s.checklistTemplates.code, code), eq(s.checklistTemplateVersions.status, 'publicada')),
    );
  const items = await tx
    .select()
    .from(s.checklistTemplateItems)
    .where(eq(s.checklistTemplateItems.templateVersionId, row!.versionId))
    .orderBy(s.checklistTemplateItems.position);
  return { versionId: row!.versionId, items };
}

async function newInspection(
  tx: Transaction,
  contractId: string,
  extra: Partial<typeof s.inspections.$inferInsert> = {},
) {
  const [row] = await tx
    .insert(s.inspections)
    .values({
      tenantId: NORTE,
      contractId,
      kind: 'presencial',
      scheduledStart: new Date('2026-06-10T13:00:00Z'),
      responsibleMembershipId: membership,
      objective: 'Verificar a rotina do serviço',
      createdBy: ACTOR,
      ...extra,
    })
    .returning();
  return row!;
}

async function newOccurrence(
  tx: Transaction,
  contractId: string,
  extra: Partial<typeof s.contractOccurrences.$inferInsert> = {},
) {
  const [row] = await tx
    .insert(s.contractOccurrences)
    .values({
      tenantId: NORTE,
      contractId,
      type: 'nao_conformidade',
      category: 'qualidade_inadequada',
      description: 'Limpeza do bloco B não realizada',
      identifiedOn: '2026-06-10',
      severity: 'media',
      createdBy: ACTOR,
      ...extra,
    })
    .returning();
  return row!;
}

beforeAll(async () => {
  app = createDatabase({ connectionString: inject('appUrl'), max: 1 });
  superuser = new pg.Pool({ connectionString: inject('superuserUrl'), max: 1 });
  const a = await newContract('FISC-A/2026');
  const b = await newContract('FISC-B/2026');
  contractA = a.id;
  itemA = a.itemId;
  contractB = b.id;
  membership = await norte(async (tx) => {
    const [m] = await tx.select().from(s.memberships).limit(1);
    return m!.id;
  });
});

afterAll(async () => {
  await app.pool.end();
  await superuser.end();
});

describe('fiscalização (fase 05) no banco', () => {
  it('cada órgão recebe os checklists padrão publicados, isolados do outro órgão', async () => {
    const norteTemplates = await norte((tx) =>
      tx.select().from(s.checklistTemplates).where(eq(s.checklistTemplates.isSystem, true)),
    );
    const sulTemplates = await sul((tx) =>
      tx.select().from(s.checklistTemplates).where(eq(s.checklistTemplates.isSystem, true)),
    );
    expect(norteTemplates.map((t) => t.code).sort()).toEqual([
      'fornecimento_bens_recebimento',
      'mao_obra_dedicada_administrativa',
      'obra_vistoria',
      'servico_continuo_rotina',
      'tecnologia_informacao_servicos',
    ]);
    expect(norteTemplates.every((t) => t.tenantId === NORTE)).toBe(true);
    expect(sulTemplates).toHaveLength(5);
    expect(sulTemplates.every((t) => t.tenantId === SUL)).toBe(true);

    const versions = await norte((tx) => tx.select().from(s.checklistTemplateVersions));
    expect(versions.filter((v) => v.status === 'publicada')).toHaveLength(5);
    const checklist = await norte((tx) => publishedChecklist(tx, 'servico_continuo_rotina'));
    expect(checklist.items.length).toBeGreaterThanOrEqual(6);

    // a função é idempotente
    await superuser.query('select contracts.seed_default_checklists($1)', [NORTE]);
    const again = await norte((tx) => tx.select().from(s.checklistTemplates));
    expect(again.filter((t) => t.isSystem)).toHaveLength(5);
  });

  it('checklist publicado não muda e só é publicado com perguntas', async () => {
    const { versionId } = await norte((tx) => publishedChecklist(tx, 'obra_vistoria'));
    expect(
      await dbError(
        norte((tx) =>
          tx
            .update(s.checklistTemplateVersions)
            .set({ changeNotes: 'mudança silenciosa' })
            .where(eq(s.checklistTemplateVersions.id, versionId)),
        ),
      ),
    ).toMatch(/checklist_template_versions_locked/);
    expect(
      await dbError(
        norte((tx) =>
          tx.insert(s.checklistTemplateItems).values({
            tenantId: NORTE,
            templateVersionId: versionId,
            position: 99,
            question: 'Pergunta incluída depois',
            responseType: 'yes_no',
          }),
        ),
      ),
    ).toMatch(/checklist_template_items_parent_locked/);

    const emptyPublish = norte(async (tx) => {
      const [tpl] = await tx
        .insert(s.checklistTemplates)
        .values({ tenantId: NORTE, name: 'Modelo vazio' })
        .returning();
      const [v] = await tx
        .insert(s.checklistTemplateVersions)
        .values({ tenantId: NORTE, templateId: tpl!.id, versionNumber: 1 })
        .returning();
      await tx
        .update(s.checklistTemplateVersions)
        .set({ status: 'publicada', publishedAt: new Date() })
        .where(eq(s.checklistTemplateVersions.id, v!.id));
    });
    expect(await dbError(emptyPublish)).toMatch(/checklist_template_versions_items_required/);
  });

  it('a inspeção usa só checklist publicado e guarda as respostas da versão aplicada', async () => {
    const draftVersion = norte(async (tx) => {
      const [tpl] = await tx
        .insert(s.checklistTemplates)
        .values({ tenantId: NORTE, name: 'Modelo em elaboração' })
        .returning();
      const [v] = await tx
        .insert(s.checklistTemplateVersions)
        .values({ tenantId: NORTE, templateId: tpl!.id, versionNumber: 1 })
        .returning();
      await newInspection(tx, contractA, { checklistVersionId: v!.id });
    });
    expect(await dbError(draftVersion)).toMatch(/inspections_checklist_published/);

    // respostas só com a inspeção em andamento (agendada ainda não aceita)
    const scheduled = norte(async (tx) => {
      const rotina = await publishedChecklist(tx, 'servico_continuo_rotina');
      const insp = await newInspection(tx, contractA, { checklistVersionId: rotina.versionId });
      await tx.insert(s.inspectionChecklistResponses).values({
        tenantId: NORTE,
        inspectionId: insp.id,
        templateItemId: rotina.items[0]!.id,
        conformity: 'conforme',
      });
    });
    expect(await dbError(scheduled)).toMatch(/inspection_checklist_responses_parent_locked/);

    const flow = await norte(async (tx) => {
      const rotina = await publishedChecklist(tx, 'servico_continuo_rotina');
      const insp = await newInspection(tx, contractA, { checklistVersionId: rotina.versionId });
      await tx
        .update(s.inspections)
        .set({ status: 'em_andamento', startedAt: new Date() })
        .where(eq(s.inspections.id, insp.id));
      await tx.insert(s.inspectionChecklistResponses).values({
        tenantId: NORTE,
        inspectionId: insp.id,
        templateItemId: rotina.items[0]!.id,
        conformity: 'nao_conforme',
        observation: 'Rotina não cumprida no bloco B',
      });
      await tx
        .update(s.inspections)
        .set({ status: 'concluida', completedAt: new Date(), result: 'nao_conforme' })
        .where(eq(s.inspections.id, insp.id));
      return { inspectionId: insp.id, rotina };
    });

    // pergunta de outro checklist
    const wrongItem = norte(async (tx) => {
      const rotina = await publishedChecklist(tx, 'servico_continuo_rotina');
      const outro = await publishedChecklist(tx, 'obra_vistoria');
      const insp = await newInspection(tx, contractA, { checklistVersionId: rotina.versionId });
      await tx
        .update(s.inspections)
        .set({ status: 'em_andamento', startedAt: new Date() })
        .where(eq(s.inspections.id, insp.id));
      await tx.insert(s.inspectionChecklistResponses).values({
        tenantId: NORTE,
        inspectionId: insp.id,
        templateItemId: outro.items[0]!.id,
        conformity: 'conforme',
      });
    });
    expect(await dbError(wrongItem)).toMatch(/inspection_checklist_responses_item_match/);

    // inspeção concluída não aceita resposta nova nem mudança
    expect(
      await dbError(
        norte((tx) =>
          tx.insert(s.inspectionChecklistResponses).values({
            tenantId: NORTE,
            inspectionId: flow.inspectionId,
            templateItemId: flow.rotina.items[1]!.id,
            conformity: 'conforme',
          }),
        ),
      ),
    ).toMatch(/inspection_checklist_responses_parent_locked/);
    expect(
      await dbError(
        norte((tx) =>
          tx
            .update(s.inspections)
            .set({ observations: 'acréscimo depois de concluída' })
            .where(eq(s.inspections.id, flow.inspectionId)),
        ),
      ),
    ).toMatch(/inspections_locked/);
  });

  it('uma resposta guarda um único valor', async () => {
    const work = norte(async (tx) => {
      const rotina = await publishedChecklist(tx, 'servico_continuo_rotina');
      const insp = await newInspection(tx, contractA, { checklistVersionId: rotina.versionId });
      await tx
        .update(s.inspections)
        .set({ status: 'em_andamento', startedAt: new Date() })
        .where(eq(s.inspections.id, insp.id));
      await tx.insert(s.inspectionChecklistResponses).values({
        tenantId: NORTE,
        inspectionId: insp.id,
        templateItemId: rotina.items[0]!.id,
        conformity: 'conforme',
        booleanValue: true,
      });
    });
    expect(await dbError(work)).toMatch(/single_value_check/);
  });

  it('inspeções são numeradas por contrato e ano, e o número não muda', async () => {
    const numbers = await norte(async (tx) => {
      const a1 = await newInspection(tx, contractB);
      const a2 = await newInspection(tx, contractB);
      return [a1, a2];
    });
    expect(numbers[1]!.number).toBe(numbers[0]!.number + 1);
    expect(numbers[0]!.year).toBeGreaterThanOrEqual(2026);
    expect(
      await dbError(
        norte((tx) =>
          tx.update(s.inspections).set({ number: 999 }).where(eq(s.inspections.id, numbers[0]!.id)),
        ),
      ),
    ).toMatch(/inspections_identity_locked/);
  });

  it('reagendar e cancelar inspeção exigem justificativa e geram histórico', async () => {
    const insp = await norte((tx) => newInspection(tx, contractB));
    expect(
      await dbError(
        norte((tx) =>
          tx
            .update(s.inspections)
            .set({ scheduledStart: new Date('2026-06-20T13:00:00Z') })
            .where(eq(s.inspections.id, insp.id)),
        ),
      ),
    ).toMatch(/inspections_reason_required/);
    await norte((tx) =>
      tx
        .update(s.inspections)
        .set({
          scheduledStart: new Date('2026-06-20T13:00:00Z'),
          statusReason: 'Fornecedor pediu nova data por falta de energia',
          updatedBy: ACTOR,
        })
        .where(eq(s.inspections.id, insp.id)),
    );
    expect(
      await dbError(
        norte((tx) =>
          tx
            .update(s.inspections)
            .set({ status: 'concluida', completedAt: new Date(), result: 'conforme' })
            .where(eq(s.inspections.id, insp.id)),
        ),
      ),
    ).toMatch(/inspections_transition/);
    await norte((tx) =>
      tx
        .update(s.inspections)
        .set({ status: 'cancelada', statusReason: 'Contrato suspenso no período' })
        .where(eq(s.inspections.id, insp.id)),
    );
    const history = await norte((tx) =>
      tx
        .select()
        .from(s.inspectionRecordHistory)
        .where(eq(s.inspectionRecordHistory.recordId, insp.id))
        .orderBy(s.inspectionRecordHistory.occurredAt, s.inspectionRecordHistory.id),
    );
    expect(history.map((h) => h.action)).toEqual(['created', 'updated', 'updated']);
    expect(history[1]!.reason).toBe('Fornecedor pediu nova data por falta de energia');
    expect(Object.keys(history[1]!.changes as object)).toContain('scheduled_start');
    expect(history[1]!.actorUserId).toBe(ACTOR);
    expect(history[2]).toMatchObject({
      fromStatus: 'agendada',
      toStatus: 'cancelada',
      reason: 'Contrato suspenso no período',
    });
  });

  it('ocorrências: numeração, descrição imutável, encerramento justificado e reabertura', async () => {
    const [o1, o2] = await norte(async (tx) => [
      await newOccurrence(tx, contractA, { contractItemId: itemA }),
      await newOccurrence(tx, contractA),
    ]);
    expect(o2!.number).toBe(o1!.number + 1);
    const other = await norte((tx) => newOccurrence(tx, contractB));
    expect(other.number).toBe(1);

    expect(
      await dbError(
        norte((tx) =>
          tx
            .update(s.contractOccurrences)
            .set({ description: 'texto reescrito' })
            .where(eq(s.contractOccurrences.id, o1!.id)),
        ),
      ),
    ).toMatch(/contract_occurrences_locked/);

    // reclassificar a gravidade exige justificativa
    expect(
      await dbError(
        norte((tx) =>
          tx
            .update(s.contractOccurrences)
            .set({ severity: 'critica' })
            .where(eq(s.contractOccurrences.id, o1!.id)),
        ),
      ),
    ).toMatch(/contract_occurrences_reason_required/);
    await norte((tx) =>
      tx
        .update(s.contractOccurrences)
        .set({ severity: 'critica', statusReason: 'Risco à segurança dos usuários' })
        .where(eq(s.contractOccurrences.id, o1!.id)),
    );

    // encerrar sem responsável ou sem justificativa
    expect(
      await dbError(
        norte((tx) =>
          tx
            .update(s.contractOccurrences)
            .set({ status: 'encerrada', statusReason: 'Resolvida pelo fornecedor' })
            .where(eq(s.contractOccurrences.id, o1!.id)),
        ),
      ),
    ).toMatch(/contract_occurrences_closed_check/);
    await norte((tx) =>
      tx
        .update(s.contractOccurrences)
        .set({
          status: 'encerrada',
          statusReason: 'Limpeza refeita e conferida',
          closedAt: new Date(),
          closedBy: ACTOR,
        })
        .where(eq(s.contractOccurrences.id, o1!.id)),
    );
    // encerrada só volta por reabertura justificada
    expect(
      await dbError(
        norte((tx) =>
          tx
            .update(s.contractOccurrences)
            .set({ status: 'em_tratamento' })
            .where(eq(s.contractOccurrences.id, o1!.id)),
        ),
      ),
    ).toMatch(/contract_occurrences_transition/);
    await norte((tx) =>
      tx
        .update(s.contractOccurrences)
        .set({ status: 'reaberta', statusReason: 'Problema voltou a ocorrer' })
        .where(eq(s.contractOccurrences.id, o1!.id)),
    );

    // cancelada é definitiva
    await norte((tx) =>
      tx
        .update(s.contractOccurrences)
        .set({
          status: 'cancelada',
          statusReason: 'Registrada em duplicidade',
          closedAt: new Date(),
          closedBy: ACTOR,
        })
        .where(eq(s.contractOccurrences.id, o2!.id)),
    );
    expect(
      await dbError(
        norte((tx) =>
          tx
            .update(s.contractOccurrences)
            .set({ status: 'reaberta', statusReason: 'tentativa' })
            .where(eq(s.contractOccurrences.id, o2!.id)),
        ),
      ),
    ).toMatch(/contract_occurrences_transition/);

    const history = await norte((tx) =>
      tx
        .select()
        .from(s.inspectionRecordHistory)
        .where(eq(s.inspectionRecordHistory.recordId, o1!.id))
        .orderBy(s.inspectionRecordHistory.occurredAt, s.inspectionRecordHistory.id),
    );
    expect(history.map((h) => h.toStatus)).toEqual(['aberta', 'aberta', 'encerrada', 'reaberta']);
    expect(history.map((h) => h.reason)).toEqual([
      null,
      'Risco à segurança dos usuários',
      'Limpeza refeita e conferida',
      'Problema voltou a ocorrer',
    ]);
  });

  it('o histórico e as ocorrências não são apagados nem editados pela aplicação', async () => {
    const occ = await norte((tx) => newOccurrence(tx, contractA));
    expect(
      await dbError(
        norte((tx) => tx.delete(s.contractOccurrences).where(eq(s.contractOccurrences.id, occ.id))),
      ),
    ).toMatch(/permission denied/);
    expect(
      await dbError(
        norte((tx) =>
          tx
            .update(s.inspectionRecordHistory)
            .set({ reason: 'reescrito' })
            .where(eq(s.inspectionRecordHistory.recordId, occ.id)),
        ),
      ),
    ).toMatch(/permission denied/);
    // defesa em profundidade: nem o superusuário altera o histórico
    await expect(
      superuser.query('delete from contracts.inspection_record_history where record_id = $1', [
        occ.id,
      ]),
    ).rejects.toThrow(/somente de inserção/);
  });

  it('registros ligados precisam ser do mesmo contrato e do mesmo órgão', async () => {
    const insp = await norte((tx) => newInspection(tx, contractB));
    expect(
      await dbError(norte((tx) => newOccurrence(tx, contractA, { inspectionId: insp.id }))),
    ).toMatch(/contract_occurrences_same_contract/);

    // o outro órgão não enxerga nem referencia o contrato daqui
    const crossTenant = sul((tx) =>
      tx.insert(s.contractOccurrences).values({
        tenantId: SUL,
        contractId: contractA,
        type: 'ocorrencia',
        category: 'outro',
        description: 'tentativa entre órgãos',
        identifiedOn: '2026-06-10',
        severity: 'baixa',
      }),
    );
    expect(await dbError(crossTenant)).toMatch(/foreign key|violates/);
    const seen = await sul((tx) => tx.select().from(s.contractOccurrences));
    expect(seen.filter((o) => o.contractId === contractA)).toHaveLength(0);
  });

  it('planos: versão nova exige motivo, aprovada não muda e o plano aponta só versão aprovada', async () => {
    const { planId, v1 } = await norte(async (tx) => {
      const [plan] = await tx
        .insert(s.inspectionPlans)
        .values({
          tenantId: NORTE,
          contractId: contractA,
          title: 'Plano de fiscalização da limpeza',
          objectType: 'servico_continuo',
        })
        .returning();
      const [version] = await tx
        .insert(s.inspectionPlanVersions)
        .values({
          tenantId: NORTE,
          planId: plan!.id,
          versionNumber: 1,
          objectives: 'Garantir a rotina diária',
          scope: 'Blocos A e B',
          periodicity: 'mensal',
          startsOn: '2026-01-01',
        })
        .returning();
      await tx.insert(s.inspectionPlanResponsibles).values({
        tenantId: NORTE,
        planVersionId: version!.id,
        membershipId: membership,
        responsibility: 'Fiscal técnico',
      });
      return { planId: plan!.id, v1: version!.id };
    });

    // aponta versão ainda não aprovada
    expect(
      await dbError(
        norte((tx) =>
          tx
            .update(s.inspectionPlans)
            .set({ currentVersionId: v1 })
            .where(eq(s.inspectionPlans.id, planId)),
        ),
      ),
    ).toMatch(/inspection_plans_current_version_match/);
    // aprovar sem passar por "aguardando aprovação"
    expect(
      await dbError(
        norte((tx) =>
          tx
            .update(s.inspectionPlanVersions)
            .set({ status: 'aprovada', decidedAt: new Date(), decidedBy: ACTOR })
            .where(eq(s.inspectionPlanVersions.id, v1)),
        ),
      ),
    ).toMatch(/inspection_plan_versions_transition/);

    await norte(async (tx) => {
      await tx
        .update(s.inspectionPlanVersions)
        .set({ status: 'aguardando_aprovacao', submittedAt: new Date(), submittedBy: ACTOR })
        .where(eq(s.inspectionPlanVersions.id, v1));
      await tx
        .update(s.inspectionPlanVersions)
        .set({ status: 'aprovada', decidedAt: new Date(), decidedBy: ACTOR })
        .where(eq(s.inspectionPlanVersions.id, v1));
      await tx
        .update(s.inspectionPlans)
        .set({ status: 'vigente', currentVersionId: v1 })
        .where(eq(s.inspectionPlans.id, planId));
    });

    expect(
      await dbError(
        norte((tx) =>
          tx
            .update(s.inspectionPlanVersions)
            .set({ scope: 'Todos os blocos' })
            .where(eq(s.inspectionPlanVersions.id, v1)),
        ),
      ),
    ).toMatch(/inspection_plan_versions_locked/);
    expect(
      await dbError(
        norte((tx) =>
          tx
            .delete(s.inspectionPlanResponsibles)
            .where(eq(s.inspectionPlanResponsibles.planVersionId, v1)),
        ),
      ),
    ).toMatch(/inspection_plan_responsibles_parent_locked/);
    expect(
      await dbError(
        norte((tx) =>
          tx.insert(s.inspectionPlanVersions).values({
            tenantId: NORTE,
            planId,
            versionNumber: 2,
            objectives: 'Incluir o bloco C',
            scope: 'Blocos A, B e C',
            periodicity: 'quinzenal',
            startsOn: '2026-07-01',
          }),
        ),
      ),
    ).toMatch(/inspection_plan_versions_reason_check/);
  });

  it('evidência liga exatamente um registro e só guarda localização com consentimento', async () => {
    const fileId = await norte(async (tx) => {
      const [f] = await tx
        .insert(s.files)
        .values({
          tenantId: NORTE,
          bucket: 'teste',
          objectKey: `${NORTE}/teste/${uuidv7()}`,
          originalName: 'foto.jpg',
          mimeType: 'image/jpeg',
          sizeBytes: 10,
          sha256: 'a'.repeat(64),
          status: 'stored',
        })
        .returning({ id: s.files.id });
      return f!.id;
    });
    const [insp, occ] = await norte(async (tx) => [
      await newInspection(tx, contractA),
      await newOccurrence(tx, contractA),
    ]);
    const base = {
      tenantId: NORTE,
      contractId: contractA,
      fileId,
      receivedSha256: 'b'.repeat(64),
    };

    expect(
      await dbError(
        norte((tx) =>
          tx
            .insert(s.inspectionEvidences)
            .values({ ...base, inspectionId: insp!.id, occurrenceId: occ!.id }),
        ),
      ),
    ).toMatch(/inspection_evidences_target_check/);
    expect(
      await dbError(
        norte((tx) =>
          tx.insert(s.inspectionEvidences).values({
            ...base,
            inspectionId: insp!.id,
            latitude: '-2.819700',
            longitude: '-60.673300',
          }),
        ),
      ),
    ).toMatch(/inspection_evidences_location_check/);

    const ev = await norte(async (tx) => {
      const [row] = await tx
        .insert(s.inspectionEvidences)
        .values({
          ...base,
          inspectionId: insp!.id,
          locationConsent: true,
          latitude: '-2.819700',
          longitude: '-60.673300',
        })
        .returning();
      return row!;
    });
    expect(
      await dbError(
        norte((tx) =>
          tx
            .update(s.inspectionEvidences)
            .set({ latitude: '0' })
            .where(eq(s.inspectionEvidences.id, ev.id)),
        ),
      ),
    ).toMatch(/inspection_evidences_locked/);
    expect(
      await dbError(
        norte((tx) =>
          tx
            .update(s.inspectionEvidences)
            .set({ status: 'cancelada' })
            .where(eq(s.inspectionEvidences.id, ev.id)),
        ),
      ),
    ).toMatch(/inspection_evidences_cancel_check/);
  });

  it('comunicação distingue aprovação, envio e recebimento', async () => {
    const comm = await norte(async (tx) => {
      const [row] = await tx
        .insert(s.occurrenceCommunications)
        .values({
          tenantId: NORTE,
          contractId: contractA,
          kind: 'notificacao_providencias',
          recipientName: 'Preposto do fornecedor',
          subject: 'Refazer a limpeza do bloco B',
          body: 'Solicitamos providências em 5 dias.',
          responseDays: 5,
        })
        .returning();
      return row!;
    });
    expect(comm.number).toBeGreaterThan(0);

    // não se envia uma minuta sem aprovação
    expect(
      await dbError(
        norte((tx) =>
          tx
            .update(s.occurrenceCommunications)
            .set({ status: 'enviada', sentAt: new Date(), sentBy: ACTOR, sendChannel: 'oficio' })
            .where(eq(s.occurrenceCommunications.id, comm.id)),
        ),
      ),
    ).toMatch(/occurrence_communications_transition/);

    await norte(async (tx) => {
      const set = (v: Partial<typeof s.occurrenceCommunications.$inferInsert>) =>
        tx
          .update(s.occurrenceCommunications)
          .set(v)
          .where(eq(s.occurrenceCommunications.id, comm.id));
      await set({ status: 'aguardando_aprovacao', submittedAt: new Date(), submittedBy: ACTOR });
      await set({ status: 'aprovada', approvedAt: new Date(), approvedBy: ACTOR });
      await set({ status: 'enviada', sentAt: new Date(), sentBy: ACTOR, sendChannel: 'oficio' });
    });
    // o conteúdo aprovado e enviado não muda
    expect(
      await dbError(
        norte((tx) =>
          tx
            .update(s.occurrenceCommunications)
            .set({ body: 'texto alterado depois do envio' })
            .where(eq(s.occurrenceCommunications.id, comm.id)),
        ),
      ),
    ).toMatch(/occurrence_communications_locked/);
    expect(
      await dbError(
        norte((tx) =>
          tx
            .update(s.occurrenceCommunications)
            .set({ status: 'recebida' })
            .where(eq(s.occurrenceCommunications.id, comm.id)),
        ),
      ),
    ).toMatch(/occurrence_communications_received_check/);
  });

  it('providência: prazo alterado e reabertura exigem justificativa', async () => {
    const occ = await norte((tx) => newOccurrence(tx, contractA));
    const action = await norte(async (tx) => {
      const [row] = await tx
        .insert(s.correctiveActions)
        .values({
          tenantId: NORTE,
          contractId: contractA,
          occurrenceId: occ.id,
          description: 'Refazer a limpeza',
          requiredAction: 'Executar a limpeza completa do bloco B',
          responsibleName: 'Preposto do fornecedor',
          dueOn: '2026-06-15',
        })
        .returning();
      return row!;
    });
    expect(
      await dbError(
        norte((tx) =>
          tx
            .update(s.correctiveActions)
            .set({ dueOn: '2026-06-30' })
            .where(eq(s.correctiveActions.id, action.id)),
        ),
      ),
    ).toMatch(/corrective_actions_reason_required/);
    await norte(async (tx) => {
      await tx
        .update(s.correctiveActions)
        .set({ dueOn: '2026-06-30', statusReason: 'Prazo ampliado por chuva' })
        .where(eq(s.correctiveActions.id, action.id));
      await tx
        .update(s.correctiveActions)
        .set({ status: 'concluida', completedOn: '2026-06-20', statusReason: 'Limpeza conferida' })
        .where(eq(s.correctiveActions.id, action.id));
    });
    expect(
      await dbError(
        norte((tx) =>
          tx
            .update(s.correctiveActions)
            .set({ status: 'em_andamento', completedOn: null })
            .where(eq(s.correctiveActions.id, action.id)),
        ),
      ),
    ).toMatch(/corrective_actions_reason_required/);
    expect(
      await dbError(
        norte((tx) =>
          tx.insert(s.correctiveActions).values({
            tenantId: NORTE,
            contractId: contractA,
            description: 'Sem origem',
            requiredAction: 'Nada',
            responsibleName: 'Alguém',
            dueOn: '2026-06-15',
          }),
        ),
      ),
    ).toMatch(/corrective_actions_origin_check/);
  });

  it('medição: atesto exige manifestação e trava os itens; quantidades coerentes', async () => {
    const m = await norte(async (tx) => {
      const [row] = await tx
        .insert(s.contractMeasurements)
        .values({
          tenantId: NORTE,
          contractId: contractA,
          periodStart: '2026-06-01',
          periodEnd: '2026-06-30',
        })
        .returning();
      await tx.insert(s.measurementItems).values({
        tenantId: NORTE,
        measurementId: row!.id,
        contractItemId: itemA,
        description: 'Serviço mensal',
        reportedQuantity: '1',
        acceptedQuantity: '1',
      });
      return row!;
    });
    expect(
      await dbError(
        norte((tx) =>
          tx.insert(s.measurementItems).values({
            tenantId: NORTE,
            measurementId: m.id,
            description: 'Quantidade incoerente',
            reportedQuantity: '1',
            acceptedQuantity: '1',
            rejectedQuantity: '1',
          }),
        ),
      ),
    ).toMatch(/measurement_items_quantities_check/);
    const otherItem = await norte(async (tx) => {
      const [i] = await tx
        .select()
        .from(s.contractItems)
        .where(eq(s.contractItems.contractId, contractB));
      return i!.id;
    });
    expect(
      await dbError(
        norte((tx) =>
          tx.insert(s.measurementItems).values({
            tenantId: NORTE,
            measurementId: m.id,
            contractItemId: otherItem,
            description: 'Item de outro contrato',
            reportedQuantity: '1',
          }),
        ),
      ),
    ).toMatch(/measurement_items_same_contract/);

    // registrar sem manifestação técnica
    expect(
      await dbError(
        norte((tx) =>
          tx
            .update(s.contractMeasurements)
            .set({ status: 'registrada', registeredAt: new Date(), registeredBy: ACTOR })
            .where(eq(s.contractMeasurements.id, m.id)),
        ),
      ),
    ).toMatch(/contract_measurements_registered_check/);
    await norte((tx) =>
      tx
        .update(s.contractMeasurements)
        .set({
          status: 'registrada',
          registeredAt: new Date(),
          registeredBy: ACTOR,
          technicalOpinion: 'Serviço executado conforme o contrato',
        })
        .where(eq(s.contractMeasurements.id, m.id)),
    );
    // atestar sem manifestação de quem atesta
    expect(
      await dbError(
        norte((tx) =>
          tx
            .update(s.contractMeasurements)
            .set({ status: 'atestada', decidedAt: new Date(), decidedBy: uuidv7() })
            .where(eq(s.contractMeasurements.id, m.id)),
        ),
      ),
    ).toMatch(/contract_measurements_decided_check/);
    // itens travados depois do registro
    expect(
      await dbError(
        norte((tx) =>
          tx
            .update(s.measurementItems)
            .set({ acceptedQuantity: '0' })
            .where(eq(s.measurementItems.measurementId, m.id)),
        ),
      ),
    ).toMatch(/measurement_items_parent_locked/);
  });

  it('relatório emitido tem código de verificação e não é refeito por cima', async () => {
    const insp = await norte((tx) => newInspection(tx, contractA));
    expect(
      await dbError(
        norte((tx) =>
          tx.insert(s.inspectionReports).values({
            tenantId: NORTE,
            kind: 'inspecao',
            title: 'Relatório sem inspeção',
            contractId: contractA,
            verificationCode: 'ABCD-EFGH-JKLM-NPQR',
          }),
        ),
      ),
    ).toMatch(/inspection_reports_target_check/);
    const report = await norte(async (tx) => {
      const [row] = await tx
        .insert(s.inspectionReports)
        .values({
          tenantId: NORTE,
          kind: 'inspecao',
          title: 'Relatório de inspeção',
          contractId: contractA,
          inspectionId: insp.id,
          verificationCode: 'ABCD-EFGH-JKLM-NPQ2',
        })
        .returning();
      await tx
        .update(s.inspectionReports)
        .set({ status: 'falhou', statusReason: 'erro ao gerar o PDF' })
        .where(eq(s.inspectionReports.id, row!.id));
      return row!;
    });
    expect(
      await dbError(
        norte((tx) =>
          tx
            .update(s.inspectionReports)
            .set({ status: 'pendente' })
            .where(eq(s.inspectionReports.id, report.id)),
        ),
      ),
    ).toMatch(/inspection_reports_transition/);
  });

  it('as permissões da fiscalização existem no módulo contracts.inspection', async () => {
    const { rows } = await superuser.query<{ code: string; module_code: string }>(
      `select code, module_code from core.permissions
       where code ~ '^contracts:(inspection|occurrence|communication|corrective_action|measurement|inspection_report):'`,
    );
    expect(rows).toHaveLength(15);
    expect(new Set(rows.map((r) => r.module_code))).toEqual(new Set(['contracts.inspection']));
    // segregação: nenhum perfil padrão registra e atesta medição
    const { rows: both } = await superuser.query(
      `select r.code from core.roles r
       where r.tenant_id = $1 and r.is_system
         and exists (select 1 from core.role_permissions rp join core.permissions p on p.id = rp.permission_id
                     where rp.role_id = r.id and p.code = 'contracts:measurement:create')
         and exists (select 1 from core.role_permissions rp join core.permissions p on p.id = rp.permission_id
                     where rp.role_id = r.id and p.code = 'contracts:measurement:attest')`,
      [NORTE],
    );
    expect(both).toHaveLength(0);
  });
});

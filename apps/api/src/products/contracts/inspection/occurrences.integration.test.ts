import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { type InspectionTestApp, startInspectionTestApp } from './testing/app';

/** Fase 05, entrega 4a: ocorrências, providências e comunicações. */
const GESTOR = 'gestor.saude@norte.exemplo.invalid';
const FISCAL = 'fiscal.tecnico@norte.exemplo.invalid';
const FISCAL_ADM = 'fiscal.adm@norte.exemplo.invalid';
const CONTRATOS = 'contratos@norte.exemplo.invalid';
const JURIDICO = 'juridico@norte.exemplo.invalid';

let t: InspectionTestApp;
let merenda = '';
let limpeza = '';

const today = () =>
  new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Sao_Paulo' }).format(new Date());
const plusDays = (n: number) => {
  const d = new Date(`${today()}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().slice(0, 10);
};

const occurrence = (extra: object = {}) => ({
  type: 'nao_conformidade',
  category: 'entrega_incompleta',
  description: 'Entrega de arroz com 20 kg a menos que a nota fiscal',
  identifiedOn: today(),
  location: 'Escola Municipal Rio Branco',
  severity: 'alta',
  ...extra,
});

beforeAll(async () => {
  t = await startInspectionTestApp();
  merenda = await t.contractOf('014/2026');
  limpeza = await t.contractOf('001/2026');
}, 180_000);

afterAll(async () => {
  await t?.stop();
});

const events = async (contractId: string) =>
  (await t.get(CONTRATOS, `/v1/contracts/${contractId}/events?limit=200`)).body.items as {
    type: string;
    data: Record<string, unknown>;
  }[];

describe('ocorrências', () => {
  let id = '';

  it('o fiscal designado registra; a mesma chave de idempotência não duplica', async () => {
    const key = randomUUID();
    const res = await t.post(
      FISCAL,
      `/v1/contracts/${merenda}/occurrences`,
      occurrence({ severity: 'critica' }),
      {
        'idempotency-key': key,
      },
    );
    expect(res.status).toBe(201);
    expect(res.body.number).toBeGreaterThan(0);
    id = res.body.id;
    const again = await t.post(
      FISCAL,
      `/v1/contracts/${merenda}/occurrences`,
      occurrence({ severity: 'critica' }),
      {
        'idempotency-key': key,
      },
    );
    expect(again.body.id).toBe(id);

    const critical = await t.one<{ n: string }>(
      `select count(*) as n from core.outbox_events
       where event_type = 'contracts.occurrence.critical_registered' and payload->>'occurrenceId' = $1`,
      [id],
    );
    expect(Number(critical.n)).toBe(1);
    expect(
      (await events(merenda)).some(
        (e) => e.type === 'occurrence_registered' && e.data.occurrenceId === id,
      ),
    ).toBe(true);

    const detail = await t.get(JURIDICO, `/v1/occurrences/${id}`);
    expect(detail.status).toBe(200);
    expect(detail.body).toMatchObject({
      status: 'aberta',
      severity: 'critica',
      correctiveActions: [],
      communications: [],
      evidences: [],
    });
  });

  it('recusa quem não é designado e vínculos de outro contrato', async () => {
    expect(
      (await t.post(CONTRATOS, `/v1/contracts/${merenda}/occurrences`, occurrence())).status,
    ).toBe(403);
    expect(
      (await t.post(FISCAL_ADM, `/v1/contracts/${merenda}/occurrences`, occurrence())).status,
    ).toBe(404);
    const other = await t.post(FISCAL_ADM, `/v1/contracts/${limpeza}/occurrences`, occurrence());
    expect(other.status).toBe(201);
    const wrong = await t.post(
      FISCAL,
      `/v1/contracts/${merenda}/occurrences`,
      occurrence({ correctsId: other.body.id }),
    );
    expect(wrong.status).toBe(422);
    expect(wrong.body.errors[0].field).toBe('correctsId');
    const noInspection = await t.post(
      FISCAL,
      `/v1/contracts/${merenda}/occurrences`,
      occurrence({ checklistItemId: randomUUID() }),
    );
    expect(noInspection.status).toBe(422);
  });

  it('o texto original não muda: corrige-se com nova ocorrência que aponta a anterior', async () => {
    const fix = await t.post(
      FISCAL,
      `/v1/contracts/${merenda}/occurrences`,
      occurrence({ correctsId: id, description: 'Correção: faltaram 25 kg, não 20 kg' }),
    );
    expect(fix.status).toBe(201);
    const detail = await t.get(FISCAL, `/v1/occurrences/${id}`);
    expect(detail.body.correctedBy.map((c: { id: string }) => c.id)).toEqual([fix.body.id]);
    const raw = await t.one<{ ok: boolean }>(
      `select true as ok from contracts.contract_occurrences where id = $1`,
      [id],
    );
    expect(raw.ok).toBe(true);
    await expect(
      t.owner.query(`update contracts.contract_occurrences set description = 'x' where id = $1`, [
        id,
      ]),
    ).rejects.toThrow(/não pode mudar/);
  });

  it('mudar a gravidade exige justificativa e entra no histórico', async () => {
    const noReason = await t.patch(FISCAL, `/v1/occurrences/${id}`, { severity: 'alta' });
    expect(noReason.status).toBe(422);
    expect(noReason.body.errors[0].field).toBe('reason');
    const ok = await t.patch(FISCAL, `/v1/occurrences/${id}`, {
      severity: 'alta',
      reason: 'Reposição feita no mesmo dia pela empresa',
    });
    expect(ok.status).toBe(200);
    const detail = await t.get(FISCAL, `/v1/occurrences/${id}`);
    const change = (
      detail.body.history as { changes: Record<string, unknown>; reason: string }[]
    ).find((h) => h.changes.severity);
    expect(change?.reason).toBe('Reposição feita no mesmo dia pela empresa');
  });

  it('fiscal move o andamento, mas não encerra', async () => {
    expect(
      (await t.post(FISCAL, `/v1/occurrences/${id}/status`, { status: 'em_analise' })).status,
    ).toBe(201);
    expect(
      (
        await t.post(FISCAL, `/v1/occurrences/${id}/close`, {
          reason: 'Problema resolvido pela empresa',
        })
      ).status,
    ).toBe(403);
  });

  describe('providências', () => {
    let action = '';

    it('nasce da ocorrência e leva a ocorrência para tratamento', async () => {
      const res = await t.post(FISCAL, `/v1/occurrences/${id}/corrective-actions`, {
        description: 'Repor a diferença de arroz',
        requiredAction: 'Entregar 25 kg de arroz na escola',
        responsibleName: 'Preposto da empresa',
        dueOn: plusDays(-1),
        priority: 'alta',
      });
      expect(res.status).toBe(201);
      action = res.body.id;
      const list = await t.get(FISCAL, `/v1/corrective-actions?overdue=true&contractId=${merenda}`);
      expect(list.body.items.map((a: { id: string }) => a.id)).toContain(action);
      expect(
        (await events(merenda)).some(
          (e) => e.type === 'corrective_action_registered' && e.data.correctiveActionId === action,
        ),
      ).toBe(true);
      expect(
        (await t.post(FISCAL, `/v1/occurrences/${id}/corrective-actions`, { description: 'x' }))
          .status,
      ).toBe(422);
    });

    it('prorrogar exige motivo; concluir não aceita data futura', async () => {
      expect(
        (await t.patch(FISCAL, `/v1/corrective-actions/${action}`, { dueOn: plusDays(5) })).status,
      ).toBe(422);
      expect(
        (
          await t.patch(FISCAL, `/v1/corrective-actions/${action}`, {
            dueOn: plusDays(5),
            reason: 'Fornecedor pediu prazo para o próximo lote',
          })
        ).status,
      ).toBe(200);
      expect((await t.post(FISCAL, `/v1/corrective-actions/${action}/start`)).status).toBe(201);
      expect(
        (
          await t.post(FISCAL, `/v1/corrective-actions/${action}/complete`, {
            completedOn: plusDays(2),
            reason: 'Arroz entregue e conferido',
          })
        ).status,
      ).toBe(422);
    });

    it('o gestor não encerra a ocorrência com providência pendente', async () => {
      const blocked = await t.post(GESTOR, `/v1/occurrences/${id}/close`, {
        reason: 'Situação resolvida com a reposição',
      });
      expect(blocked.status).toBe(409);
      expect(
        (
          await t.post(FISCAL, `/v1/corrective-actions/${action}/complete`, {
            completedOn: today(),
            reason: 'Arroz entregue e conferido pela diretora',
          })
        ).status,
      ).toBe(201);
      const detail = await t.get(FISCAL, `/v1/corrective-actions/${action}`);
      expect(detail.body).toMatchObject({
        status: 'concluida',
        completedOn: today(),
        overdue: false,
      });
    });
  });

  describe('comunicações', () => {
    let comm = '';

    it('o fiscal elabora e envia para aprovação; o gestor aprova', async () => {
      const res = await t.post(FISCAL, `/v1/contracts/${merenda}/communications`, {
        kind: 'notificacao_providencias',
        occurrenceId: id,
        recipientName: 'Empresa de alimentos',
        recipientEmail: 'contato@empresa.exemplo.invalid',
        subject: 'Diferença na entrega de arroz',
        body: 'Solicitamos a reposição da diferença verificada na entrega.',
        responseDays: 10,
      });
      expect(res.status).toBe(201);
      comm = res.body.id;
      expect(
        (await t.post(FISCAL, `/v1/communications/${comm}/send`, { channel: 'oficio' })).status,
      ).toBe(409);
      expect((await t.post(FISCAL, `/v1/communications/${comm}/submit`)).status).toBe(201);
      expect(
        (await t.patch(FISCAL, `/v1/communications/${comm}`, { subject: 'Outro' })).status,
      ).toBe(409);
      expect(
        (await t.post(FISCAL, `/v1/communications/${comm}/decision`, { decision: 'aprovar' }))
          .status,
      ).toBe(403);
      expect(
        (await t.post(GESTOR, `/v1/communications/${comm}/decision`, { decision: 'devolver' }))
          .status,
      ).toBe(422);
      const approved = await t.post(GESTOR, `/v1/communications/${comm}/decision`, {
        decision: 'aprovar',
      });
      expect(approved.status).toBe(201);
      expect(approved.body.status).toBe('aprovada');
    });

    it('o gestor não aprova o que ele mesmo enviou', async () => {
      const own = await t.post(GESTOR, `/v1/contracts/${merenda}/communications`, {
        kind: 'solicitacao_documentos',
        recipientName: 'Empresa de alimentos',
        subject: 'Documentos',
        body: 'Envie as notas fiscais do mês.',
      });
      await t.post(GESTOR, `/v1/communications/${own.body.id}/submit`);
      const res = await t.post(GESTOR, `/v1/communications/${own.body.id}/decision`, {
        decision: 'aprovar',
      });
      expect(res.status).toBe(403);
      expect(res.body.rule).toBe('request_vs_approve');
    });

    it('o envio pelo sistema sai pelo worker, conta o prazo e aguarda a manifestação', async () => {
      const sent = await t.post(FISCAL, `/v1/communications/${comm}/send`, {
        channel: 'email_sistema',
      });
      expect(sent.status).toBe(201);
      expect(sent.body.responseDueOn).toBe(plusDays(10));
      const mail = await t.one<{ payload: { to: string; subject: string } }>(
        `select payload from core.outbox_events
         where event_type = 'core.notification.email_requested'
           and payload->>'to' = 'contato@empresa.exemplo.invalid'`,
      );
      expect(mail.payload.subject).toContain('Notificação para providências');
      expect((await t.get(FISCAL, `/v1/occurrences/${id}`)).body.status).toBe(
        'aguardando_manifestacao',
      );
      expect(
        (
          await t.post(FISCAL, `/v1/communications/${comm}/cancel`, {
            reason: 'Enviada por engano',
          })
        ).status,
      ).toBe(409);
      expect(
        (await events(merenda)).some(
          (e) => e.type === 'communication_sent' && e.data.communicationId === comm,
        ),
      ).toBe(true);

      const answered = await t.post(FISCAL, `/v1/communications/${comm}/response`, {
        responseText: 'A empresa repôs o arroz em 03/12.',
        responseReceivedAt: new Date().toISOString(),
      });
      expect(answered.status).toBe(201);
      const detail = await t.get(JURIDICO, `/v1/communications/${comm}`);
      expect(detail.body).toMatchObject({
        status: 'respondida',
        sendChannel: 'email_sistema',
        approvedBy: expect.any(String),
        responseText: 'A empresa repôs o arroz em 03/12.',
      });
      expect((await t.get(FISCAL, `/v1/occurrences/${id}`)).body.status).toBe('em_analise');
    });

    it('envio por ofício registra a data informada e a referência', async () => {
      const draft = await t.post(FISCAL, `/v1/contracts/${merenda}/communications`, {
        kind: 'solicitacao_esclarecimento',
        recipientName: 'Empresa de alimentos',
        subject: 'Esclarecimento',
        body: 'Esclareça o atraso.',
        responseDays: 5,
      });
      await t.post(FISCAL, `/v1/communications/${draft.body.id}/submit`);
      await t.post(GESTOR, `/v1/communications/${draft.body.id}/decision`, { decision: 'aprovar' });
      expect(
        (
          await t.post(FISCAL, `/v1/communications/${draft.body.id}/send`, {
            channel: 'email_sistema',
          })
        ).status,
      ).toBe(422);
      const sentAt = new Date(Date.now() - 2 * 86_400_000).toISOString();
      const res = await t.post(FISCAL, `/v1/communications/${draft.body.id}/send`, {
        channel: 'oficio',
        sentAt,
        reference: 'Ofício nº 12/2026',
      });
      expect(res.status).toBe(201);
      expect(res.body.responseDueOn).toBe(plusDays(3));
      const detail = await t.get(FISCAL, `/v1/communications/${draft.body.id}`);
      expect(detail.body.statusReason).toBe('Ofício nº 12/2026');
    });
  });

  it('o gestor encerra, e reabre com motivo', async () => {
    const closed = await t.post(GESTOR, `/v1/occurrences/${id}/close`, {
      reason: 'Situação resolvida com a reposição',
    });
    expect(closed.status).toBe(201);
    expect(
      (await events(merenda)).some(
        (e) => e.type === 'occurrence_closed' && e.data.occurrenceId === id,
      ),
    ).toBe(true);
    expect((await t.patch(FISCAL, `/v1/occurrences/${id}`, { location: 'outro' })).status).toBe(
      409,
    );
    expect((await t.post(GESTOR, `/v1/occurrences/${id}/reopen`, {})).status).toBe(422);
    const reopened = await t.post(GESTOR, `/v1/occurrences/${id}/reopen`, {
      reason: 'Nova falta identificada no lote seguinte',
    });
    expect(reopened.status).toBe(201);
    const detail = await t.get(FISCAL, `/v1/occurrences/${id}`);
    expect(detail.body).toMatchObject({ status: 'reaberta', closedAt: null });
    expect(
      (await t.get(FISCAL, `/v1/occurrences?contractId=${merenda}&open=true`)).body.items.map(
        (o: { id: string }) => o.id,
      ),
    ).toContain(id);
  });
});

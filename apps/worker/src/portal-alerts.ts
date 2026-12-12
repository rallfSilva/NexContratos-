import type { PoolClient } from 'pg';
import { contractRecipients, deliver } from './alerts.js';

/** Padrão de `warningDays` das opções do portal (`contracts.portal` em `tenant_settings`). */
const DEFAULT_WARNING_DAYS = 5;

export interface PortalAlertOptions {
  /** Chave do órgão `contratos.alertas.email`. */
  email: boolean;
  /** E-mail de aviso do portal ligado neste ambiente (`PORTAL_EMAIL_ENABLED`). */
  portalEmail: boolean;
  /** Endereço do portal para os links; sem ele, nenhum e-mail à contratada. */
  portalUrl?: string | undefined;
  appUrl: string;
}

const br = (iso: string) => iso.split('-').reverse().join('/');

interface Due {
  kind: 'solicitacao' | 'comunicacao' | 'obrigacao';
  id: string;
  contract_id: string;
  contract_number: string;
  code: string;
  due_on: string;
}

/**
 * Avisos de prazo do portal (fase 13, entrega 6):
 * - à contratada, prazo próximo (dias de aviso das opções do portal) de solicitação aberta,
 *   resposta a comunicação enviada pelo portal e obrigação pendente; uma vez por prazo;
 * - a gestor e fiscais, solicitação à contratada com prazo vencido; uma vez por prazo.
 */
export async function runPortalAlerts(
  client: PoolClient,
  tenantId: string,
  today: string,
  opts: PortalAlertOptions,
): Promise<{ notifications: number; emails: number }> {
  const out = { notifications: 0, emails: 0 };
  const { rows: cfg } = await client.query<{ days: number | null }>(
    `select case when jsonb_typeof(value -> 'warningDays') = 'number'
       then (value ->> 'warningDays')::int end as days
     from core.tenant_settings where key = 'contracts.portal'`,
  );
  const warn = cfg[0]?.days ?? DEFAULT_WARNING_DAYS;
  const { rows: due } = await client.query<Due>(
    `select 'solicitacao' as kind, r.id, r.contract_id, c.number as contract_number,
         'SOL-' || r.number as code, r.due_on::text
       from contracts.contractor_requests r join contracts.contracts c on c.id = r.contract_id
       where r.status in ('aguardando_envio', 'complementacao')
         and r.due_on between $1::date and $1::date + $2::int
     union all
     select 'comunicacao', m.id, m.contract_id, c.number, m.number || '/' || m.year,
         m.response_due_on::text
       from contracts.occurrence_communications m
       join contracts.contracts c on c.id = m.contract_id
       where m.origin = 'orgao' and m.send_channel = 'portal'
         and m.status in ('enviada', 'recebida')
         and m.response_due_on between $1::date and $1::date + $2::int
     union all
     select 'obrigacao', o.id, o.contract_id, c.number, 'OBR-' || o.number, o.due_on::text
       from contracts.contract_obligations o join contracts.contracts c on c.id = o.contract_id
       where o.status in ('pendente', 'em_andamento', 'aguardando_comprovacao', 'em_esclarecimento')
         and o.due_on between $1::date and $1::date + $2::int`,
    [today, warn],
  );
  const emailOn = opts.email && opts.portalEmail && Boolean(opts.portalUrl);
  const base = (opts.portalUrl ?? '').replace(/\/+$/, '');
  const what = {
    solicitacao: 'da solicitação',
    comunicacao: 'para responder à comunicação',
    obrigacao: 'da obrigação',
  };
  const path = {
    solicitacao: 'solicitacoes',
    comunicacao: 'comunicacoes',
    obrigacao: 'obrigacoes',
  };
  for (const d of due) {
    const title = `Prazo ${what[d.kind]} ${d.code} do contrato ${d.contract_number} termina em ${br(d.due_on)}`;
    const href = `/${path[d.kind]}/${d.id}`;
    const { rows } = await client.query<{ email: string; emailed: boolean }>(
      `with ins as (
         insert into contracts.portal_notifications
           (tenant_id, account_id, contract_id, category, title, href, dedupe_key, emailed)
         select $1, a.id, $2, 'prazo', $3, $4, $5,
           $6::boolean and not exists (
             select 1 from core.notification_preferences p
             where p.portal_account_id = a.id and p.category = 'prazo' and not p.email)
         from contracts.portal_accounts a
         where a.status = 'active' and contracts.portal_can_access(a.id, $2)
         on conflict (tenant_id, account_id, dedupe_key) do nothing
         returning account_id, emailed
       )
       select a.email, ins.emailed from ins
       join contracts.portal_accounts a on a.id = ins.account_id`,
      [tenantId, d.contract_id, title, href, `prazo:${d.kind}:${d.id}:${d.due_on}`, emailOn],
    );
    out.notifications += rows.length;
    for (const r of rows.filter((x) => x.emailed)) {
      await client.query(
        `insert into core.outbox_events (tenant_id, event_type, payload, correlation_id)
         values ($1, 'core.notification.email_requested', $2::jsonb, $3)`,
        [
          tenantId,
          JSON.stringify({
            to: r.email,
            subject: title.slice(0, 200),
            text: `${title}\n\nAcesse o Portal do Contratado para ver os detalhes: ${base}${href}\n\nEste e-mail é só um aviso. O conteúdo fica no portal.`,
          }),
          `portal:prazo:${d.kind}:${d.id}:${d.due_on}`,
        ],
      );
      out.emails += 1;
    }
  }

  // Interno: solicitação à contratada com prazo vencido, para gestor, fiscais e quem gerencia.
  const { rows: overdue } = await client.query<{
    id: string;
    contract_id: string;
    contract_number: string;
    organization_id: string;
    managing_unit_id: string | null;
    number: number;
    due_on: string;
  }>(
    `select r.id, r.contract_id, c.number as contract_number, c.organization_id,
       c.managing_unit_id, r.number, r.due_on::text
     from contracts.contractor_requests r join contracts.contracts c on c.id = r.contract_id
     where r.status in ('aguardando_envio', 'complementacao') and r.due_on < $1::date
       and c.deleted_at is null`,
    [today],
  );
  for (const r of overdue) {
    const recipients = await contractRecipients(
      client,
      {
        id: r.contract_id,
        organization_id: r.organization_id,
        managing_unit_id: r.managing_unit_id,
      },
      today,
    );
    for (const recipient of recipients) {
      const res = await deliver(client, tenantId, {
        kind: 'contractor_request_overdue',
        entityId: r.id,
        // Uma vez por prazo: um novo prazo (complementação) gera novo aviso.
        milestone: Number(r.due_on.replaceAll('-', '')),
        recipient,
        type: 'contratos.solicitacao_vencida',
        title: `Prazo da contratada vencido: SOL-${r.number} do contrato ${r.contract_number}`,
        body: `A contratada não respondeu até ${br(r.due_on)}. Decida no contrato se pede complementação ou registra como não atendida.`,
        href: `/contratos/${r.contract_id}/solicitacoes/${r.id}`,
        email: opts.email,
        appUrl: opts.appUrl,
      });
      if (res.delivered) out.notifications += 1;
      if (res.emailed) out.emails += 1;
    }
  }
  return out;
}

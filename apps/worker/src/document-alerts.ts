import type { PoolClient } from 'pg';
import { type Recipient, deliver, milestoneFor } from './alerts.js';
import { inScope } from './finance-alerts.js';

/**
 * Validade dos documentos do índice (fase 10): aviso genérico `document_expiry` com a antecedência
 * da categoria (30 dias sem categoria), 7 dias, no dia e depois de vencido, uma vez por marco e
 * pessoa. As certidões de fornecedor ficam de fora: já têm os avisos próprios
 * (`supplier_certificate` e `pr_supplier_certificate`). Garantias e certidões avulsas entram aqui.
 *
 * Recebe quem gerencia documentos no alcance da unidade (ou da entidade do contrato); sem nenhum
 * dos dois, quem gerencia documentos em qualquer alcance. Restrito vai só a quem vê restritos ou tem
 * concessão, sigiloso só a quem tem concessão, e o aviso traz o protocolo, não o título.
 */
export const DEFAULT_DOCUMENT_EXPIRY_DAYS = 30;

const formatDate = (iso: string) => iso.split('-').reverse().join('/');

export function documentExpiryText(
  d: { protocol: string; title: string; validUntil: string; restricted: boolean },
  days: number,
): { title: string; body: string } {
  const name = d.restricted ? `Documento ${d.protocol}` : `${d.title} (${d.protocol})`;
  const when = formatDate(d.validUntil);
  if (days < 0) {
    return {
      title: `Documento vencido em ${when}: ${name}`,
      body: 'A validade do documento terminou. Inclua a versão atualizada ou registre por que ela não é mais exigida.',
    };
  }
  const prazo = days === 0 ? 'vence hoje' : `vence em ${days} ${days === 1 ? 'dia' : 'dias'}`;
  return {
    title: `Documento ${prazo} (${when}): ${name}`,
    body: 'Providencie a renovação ou a versão atualizada antes do vencimento.',
  };
}

export async function runDocumentAlerts(
  client: PoolClient,
  tenantId: string,
  today: string,
  opts: { email: boolean; appUrl: string },
): Promise<{ notifications: number; emails: number }> {
  const out = { notifications: 0, emails: 0 };
  const { rows } = await client.query<{
    id: string;
    protocol: string;
    title: string;
    valid_until: string;
    days: number;
    alert_days: number;
    access_level: string;
    organization_id: string | null;
    unit_id: string | null;
  }>(
    `select i.id, i.protocol, i.title, i.valid_until::text, (i.valid_until - $1::date)::int as days,
       coalesce(cat.expiry_alert_days, $2) as alert_days, i.access_level,
       coalesce(u.organization_id, c.organization_id) as organization_id,
       coalesce(i.organizational_unit_id, c.managing_unit_id) as unit_id
     from contracts.document_index i
     left join contracts.document_categories cat on cat.id = i.category_id
     left join core.organizational_units u on u.id = i.organizational_unit_id
     left join contracts.contracts c on c.id = i.contract_id
     where i.is_current and i.origin_status = 'current' and i.lifecycle_status = 'ativo'
       and i.source <> 'fornecedor' and i.valid_until is not null
       and i.valid_until - $1::date <= greatest(coalesce(cat.expiry_alert_days, $2), 7)
       and i.valid_until - $1::date >= -30
     order by i.valid_until, i.id`,
    [today, DEFAULT_DOCUMENT_EXPIRY_DAYS],
  );
  const cache = new Map<string, Recipient[]>();
  for (const d of rows) {
    const milestone = milestoneFor(d.days, [d.alert_days, 7]);
    if (milestone === null) continue;
    const key = `${d.organization_id}:${d.unit_id}`;
    let recipients = cache.get(key);
    if (!recipients) {
      // sem unidade nem contrato, o documento é do órgão: recebe quem gerencia documentos
      // em qualquer alcance
      recipients = d.organization_id
        ? await inScope(client, 'contracts:document:manage', today, d.organization_id, d.unit_id)
        : await anyScope(client, 'contracts:document:manage', today);
      cache.set(key, recipients);
    }
    const restricted = d.access_level !== 'interno';
    if (restricted) {
      // restrito: quem vê restritos ou tem concessão; sigiloso: só concessão
      const { rows: allowed } = await client.query<{ user_id: string }>(
        `select m.user_id from core.memberships m
         where m.status = 'active' and (
           exists (
             select 1 from contracts.document_access_grants g
             join contracts.document_index i on i.chain_id = g.chain_id and i.id = $1
             where g.membership_id = m.id
               or g.organizational_unit_id = m.organizational_unit_id
               or g.role_id in (select ur.role_id from core.user_roles ur
                                where ur.membership_id = m.id
                                  and (ur.valid_until is null or ur.valid_until >= $3::date)))
           or ($2 = 'restrito' and exists (
             select 1 from core.user_roles ur
             join core.role_permissions rp on rp.tenant_id = ur.tenant_id and rp.role_id = ur.role_id
             join core.permissions p on p.id = rp.permission_id
             where ur.membership_id = m.id and p.code = 'contracts:document:restricted'
               and (ur.valid_until is null or ur.valid_until >= $3::date))))`,
        [d.id, d.access_level, today],
      );
      const ok = new Set(allowed.map((a) => a.user_id));
      recipients = recipients.filter((r) => ok.has(r.user_id));
    }
    const text = documentExpiryText(
      { protocol: d.protocol, title: d.title, validUntil: d.valid_until, restricted },
      d.days,
    );
    for (const recipient of recipients) {
      const r = await deliver(client, tenantId, {
        kind: 'document_expiry',
        entityId: d.id,
        milestone,
        recipient,
        type: d.days < 0 ? 'documentos.vencido' : 'documentos.vencimento',
        ...text,
        href: `/documentos/${d.id}`,
        email: opts.email,
        appUrl: opts.appUrl,
      });
      if (r.delivered) out.notifications += 1;
      if (r.emailed) out.emails += 1;
    }
  }
  return out;
}

async function anyScope(
  client: PoolClient,
  permission: string,
  today: string,
): Promise<Recipient[]> {
  const { rows } = await client.query<Recipient>(
    `select distinct u.id as user_id, u.email
     from core.memberships m join core.users u on u.id = m.user_id
     where m.status = 'active' and exists (
       select 1 from core.user_roles ur
       join core.role_permissions rp on rp.tenant_id = ur.tenant_id and rp.role_id = ur.role_id
       join core.permissions p on p.id = rp.permission_id
       where ur.membership_id = m.id and p.code = $1
         and (ur.valid_from is null or ur.valid_from <= $2::date)
         and (ur.valid_until is null or ur.valid_until >= $2::date))`,
    [permission, today],
  );
  return rows;
}

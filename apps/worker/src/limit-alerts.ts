import type { PoolClient } from 'pg';
import { deliver } from './alerts.js';

/**
 * Avisos de limite contratado (fase 14, entrega 3): a 80% e a 100% do limite de usuários, de
 * armazenamento ou do teto mensal do NexMind AI, o administrador do órgão recebe uma notificação.
 * Uma vez por limite, por marco e por mês (`contracts.alert_deliveries`). Nada é bloqueado aqui:
 * a API só recusa o que é novo quando o limite é atingido.
 */

export const LIMIT_ALERT_CODES = ['users', 'storage_bytes', 'ai_monthly_cents'] as const;
type LimitCode = (typeof LIMIT_ALERT_CODES)[number];

const LABEL: Record<LimitCode, string> = {
  users: 'usuários',
  storage_bytes: 'armazenamento',
  ai_monthly_cents: 'teto mensal do NexMind AI',
};

/** Marco do mês: AAAAMM × 1000 + percentual (80 ou 100). */
export function limitMilestone(today: string, percent: number): number | null {
  const level = percent >= 100 ? 100 : percent >= 80 ? 80 : null;
  if (level === null) return null;
  return Number(today.slice(0, 4) + today.slice(5, 7)) * 1000 + level;
}

export function limitAlertText(code: LimitCode, percent: number, used: number, limit: number) {
  const what = LABEL[code];
  const fmt = (n: number) =>
    code === 'storage_bytes'
      ? `${(n / 1024 ** 3).toLocaleString('pt-BR', { maximumFractionDigits: 1 })} GB`
      : code === 'ai_monthly_cents'
        ? (n / 100).toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' })
        : n.toLocaleString('pt-BR');
  return percent >= 100
    ? {
        title: `Limite de ${what} atingido`,
        body: `O órgão usa ${fmt(used)} de ${fmt(limit)} contratados. Novos ${code === 'users' ? 'convites' : code === 'storage_bytes' ? 'arquivos' : 'pedidos ao NexMind AI'} serão recusados até a ampliação do contrato. Nada foi apagado.`,
      }
    : {
        title: `${what[0]!.toUpperCase()}${what.slice(1)}: 80% do contratado`,
        body: `O órgão usa ${fmt(used)} de ${fmt(limit)} contratados (${percent}%).`,
      };
}

export async function runLimitAlerts(
  client: PoolClient,
  tenantId: string,
  today: string,
  opts: { email: boolean; appUrl: string },
): Promise<{ notifications: number; emails: number }> {
  const out = { notifications: 0, emails: 0 };
  const { rows: limits } = await client.query<{
    code: LimitCode;
    lim: string | null;
    used: string;
  }>(
    `select c.code, core.effective_limit($1, c.code)::text as lim,
            core.limit_usage($1, c.code)::text as used
     from unnest($2::text[]) as c(code)`,
    [tenantId, [...LIMIT_ALERT_CODES]],
  );
  const due = limits
    .filter((l) => l.lim !== null && Number(l.lim) > 0)
    .map((l) => {
      const limit = Number(l.lim);
      const used = Number(l.used);
      const percent = Math.floor((used / limit) * 100);
      return { code: l.code, limit, used, percent, milestone: limitMilestone(today, percent) };
    })
    .filter((l) => l.milestone !== null);
  if (due.length === 0) return out;

  // Administradores do órgão com vínculo ativo.
  const { rows: admins } = await client.query<{ user_id: string; email: string }>(
    `select distinct u.id as user_id, u.email
     from core.memberships m
     join core.users u on u.id = m.user_id
     join core.user_roles ur on ur.membership_id = m.id
     join core.roles r on r.id = ur.role_id and r.tenant_id = ur.tenant_id
     where m.status = 'active' and r.code = 'tenant_admin'
       and (ur.valid_from is null or ur.valid_from <= $1::date)
       and (ur.valid_until is null or ur.valid_until >= $1::date)`,
    [today],
  );
  for (const l of due) {
    const text = limitAlertText(l.code, l.percent, l.used, l.limit);
    for (const admin of admins) {
      const r = await deliver(client, tenantId, {
        kind: `plan_limit_${l.code}`,
        entityId: tenantId,
        milestone: l.milestone!,
        recipient: admin,
        type: 'plano.limite',
        title: text.title,
        body: text.body,
        href: '/plano-e-uso',
        email: opts.email,
        appUrl: opts.appUrl,
      });
      if (r.delivered) out.notifications += 1;
      if (r.emailed) out.emails += 1;
    }
  }
  return out;
}

export const TENANT_STATUS: Record<
  string,
  { label: string; tone: 'ok' | 'info' | 'warn' | 'critical' }
> = {
  implementation: { label: 'Em implantação', tone: 'info' },
  trial: { label: 'Em avaliação', tone: 'info' },
  active: { label: 'Ativo', tone: 'ok' },
  suspended: { label: 'Suspenso (somente leitura)', tone: 'warn' },
  terminated: { label: 'Encerrado', tone: 'critical' },
};

export const SUBSCRIPTION_STATUS: Record<
  string,
  { label: string; tone: 'ok' | 'info' | 'warn' | 'critical' }
> = {
  trial: { label: 'Em avaliação', tone: 'info' },
  active: { label: 'Ativa', tone: 'ok' },
  irregular: { label: 'Em regularização', tone: 'warn' },
  suspended: { label: 'Suspensa', tone: 'warn' },
  cancelled: { label: 'Cancelada', tone: 'critical' },
  ended: { label: 'Encerrada', tone: 'critical' },
};

export const INVOICE_STATUS: Record<
  string,
  { label: string; tone: 'ok' | 'info' | 'warn' | 'critical' }
> = {
  issued: { label: 'Emitida', tone: 'info' },
  paid: { label: 'Paga', tone: 'ok' },
  overdue: { label: 'Em atraso', tone: 'critical' },
};

/** Valor em centavos como moeda; nulo quando o usuário não pode ver preços. */
export function formatCents(cents: number | null | undefined): string {
  if (cents === null || cents === undefined) return '—';
  return (cents / 100).toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' });
}

export const SPHERE: Record<string, string> = {
  municipal: 'Municipal',
  estadual: 'Estadual',
  federal: 'Federal',
  estatal: 'Estatal',
  consorcio: 'Consórcio',
};

export const LIMIT_LABEL: Record<string, string> = {
  users: 'Usuários',
  storage_bytes: 'Armazenamento (bytes)',
  ai_monthly_cents: 'NexMind AI por mês (centavos)',
};

export function formatBytes(bytes: number | null): string {
  if (bytes === null) return 'Ilimitado';
  const gb = bytes / 1024 ** 3;
  return gb >= 1
    ? `${gb.toLocaleString('pt-BR', { maximumFractionDigits: 1 })} GB`
    : `${Math.round(bytes / 1024 ** 2)} MB`;
}

export const formatDate = (isoDate: string) =>
  new Intl.DateTimeFormat('pt-BR', { dateStyle: 'short', timeZone: 'UTC' }).format(
    new Date(isoDate),
  );

export const SUPPORT_STATUS: Record<
  string,
  { label: string; tone: 'ok' | 'info' | 'warn' | 'critical' | 'neutral' }
> = {
  pending: { label: 'Aguardando o órgão', tone: 'info' },
  approved: { label: 'Aprovado', tone: 'ok' },
  denied: { label: 'Recusado', tone: 'critical' },
  revoked: { label: 'Encerrado', tone: 'neutral' },
  expired: { label: 'Expirado', tone: 'neutral' },
};

/** Data e hora em Brasília. */
export const formatDateTime = (iso: string) =>
  new Intl.DateTimeFormat('pt-BR', {
    dateStyle: 'short',
    timeStyle: 'short',
    timeZone: 'America/Sao_Paulo',
  }).format(new Date(iso));

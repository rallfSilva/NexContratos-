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
  active: { label: 'Ativa', tone: 'ok' },
  trial: { label: 'Em teste', tone: 'info' },
  past_due: { label: 'Em atraso', tone: 'warn' },
  cancelled: { label: 'Cancelada', tone: 'critical' },
};

export const SPHERE: Record<string, string> = {
  municipal: 'Municipal',
  estadual: 'Estadual',
  federal: 'Federal',
  estatal: 'Estatal',
  consorcio: 'Consórcio',
};

export const LIMIT_LABEL: Record<string, string> = {
  max_users: 'Usuários',
  max_storage_bytes: 'Armazenamento',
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

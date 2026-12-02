const TZ = 'America/Sao_Paulo';

export const formatDateTime = (iso: string) =>
  new Intl.DateTimeFormat('pt-BR', {
    dateStyle: 'short',
    timeStyle: 'medium',
    timeZone: TZ,
  }).format(new Date(iso));

/** Data civil `AAAA-MM-DD` em `DD/MM/AAAA`, sem fuso (não desloca o dia). */
export const formatDate = (iso: string | null | undefined) =>
  iso ? iso.slice(0, 10).split('-').reverse().join('/') : '—';

export function formatCnpj(cnpj: string): string {
  return cnpj.length === 14
    ? `${cnpj.slice(0, 2)}.${cnpj.slice(2, 5)}.${cnpj.slice(5, 8)}/${cnpj.slice(8, 12)}-${cnpj.slice(12)}`
    : cnpj;
}

export const formatPostalCode = (cep: string | null) =>
  cep && cep.length === 8 ? `${cep.slice(0, 5)}-${cep.slice(5)}` : (cep ?? null);

/** Endereço numa linha só, omitindo o que não foi informado. */
export function formatAddress(a: {
  street: string | null;
  streetNumber: string | null;
  complement: string | null;
  district: string | null;
  postalCode: string | null;
  city: string | null;
  uf: string | null;
}): string | null {
  const parts = [
    [a.street, a.streetNumber].filter(Boolean).join(', '),
    a.complement,
    a.district,
    [a.city, a.uf].filter(Boolean).join('/'),
    formatPostalCode(a.postalCode),
  ].filter(Boolean);
  return parts.length ? parts.join(' · ') : null;
}

type Tone = 'ok' | 'info' | 'warn' | 'critical' | 'neutral';

export const MEMBERSHIP_STATUS: Record<string, { label: string; tone: Tone }> = {
  active: { label: 'Ativo', tone: 'ok' },
  invited: { label: 'Convidado', tone: 'info' },
  suspended: { label: 'Suspenso', tone: 'warn' },
  revoked: { label: 'Desligado', tone: 'critical' },
};

export const REGISTRY_TONE: Record<string, Tone> = {
  active: 'ok',
  inactive: 'neutral',
  archived: 'neutral',
};

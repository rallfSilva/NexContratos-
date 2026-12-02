const TZ = 'America/Sao_Paulo';

export const formatDateTime = (iso: string) =>
  new Intl.DateTimeFormat('pt-BR', {
    dateStyle: 'short',
    timeStyle: 'medium',
    timeZone: TZ,
  }).format(new Date(iso));

export function formatCnpj(cnpj: string): string {
  return cnpj.length === 14
    ? `${cnpj.slice(0, 2)}.${cnpj.slice(2, 5)}.${cnpj.slice(5, 8)}/${cnpj.slice(8, 12)}-${cnpj.slice(12)}`
    : cnpj;
}

export const MEMBERSHIP_STATUS: Record<
  string,
  { label: string; tone: 'ok' | 'info' | 'warn' | 'critical' }
> = {
  active: { label: 'Ativo', tone: 'ok' },
  invited: { label: 'Convidado', tone: 'info' },
  suspended: { label: 'Suspenso', tone: 'warn' },
  revoked: { label: 'Revogado', tone: 'critical' },
};

export const ORG_KIND: Record<string, string> = {
  administracao_direta: 'Administração direta',
  fundo: 'Fundo',
  autarquia: 'Autarquia',
  fundacao: 'Fundação',
  estatal: 'Empresa estatal',
  camara: 'Câmara',
  consorcio: 'Consórcio',
};

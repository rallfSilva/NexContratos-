/**
 * Ambientes do PNCP. Endereços fixos no código (nunca vindos da tela).
 * Referência: Manual de Integração do PNCP, versão 2.6 (31/08/2026), e Manual da API de
 * Consultas, versão 1.0. A API de Consultas só existe em produção e é pública.
 */
export const PNCP_MANUAL_VERSION = '2.6 (31/08/2026)';
export const PNCP_CONSULTA_MANUAL_VERSION = '1.0';

export const PNCP_ENVIRONMENTS = {
  treinamento: {
    label: 'Treinamento',
    api: 'https://treina.pncp.gov.br/api/pncp',
    portal: 'https://treina.pncp.gov.br/app',
  },
  producao: {
    label: 'Produção',
    api: 'https://pncp.gov.br/api/pncp',
    portal: 'https://pncp.gov.br/app',
  },
} as const;

export type PncpEnvironment = keyof typeof PNCP_ENVIRONMENTS;
export const PNCP_ENVIRONMENT_KEYS = Object.keys(PNCP_ENVIRONMENTS) as PncpEnvironment[];

/** API de Consultas: pública e só em produção (dados já publicados). */
export const PNCP_CONSULTA_API = 'https://pncp.gov.br/api/consulta';

export const PNCP_ALLOWED_HOSTS = ['pncp.gov.br', 'treina.pncp.gov.br'] as const;

/** Endereço do registro no portal (contrato, ata), a partir do número de controle. */
export function pncpPortalUrl(
  env: PncpEnvironment,
  kind: 'contratos' | 'atas' | 'editais',
  cnpj: string,
  year: number,
  sequence: number,
): string {
  return `${PNCP_ENVIRONMENTS[env].portal}/${kind}/${cnpj}/${year}/${sequence}`;
}

/** Número de controle do contrato no PNCP: `CNPJ-2-sequencial/ano` (sequencial com 6 dígitos). */
export function pncpContractControlNumber(cnpj: string, year: number, sequence: number): string {
  return `${cnpj}-2-${String(sequence).padStart(6, '0')}/${year}`;
}

/** Número de controle da contratação: `CNPJ-1-sequencial/ano`. */
export function pncpPurchaseControl(cnpj: string, year: number, sequence: number): string {
  return `${cnpj}-1-${String(sequence).padStart(6, '0')}/${year}`;
}

/** Número de controle da ata: contratação seguida do sequencial da ata (6 dígitos). */
export function pncpAtaControlNumber(
  cnpj: string,
  purchaseYear: number,
  purchaseSequence: number,
  ataSequence: number,
): string {
  return `${pncpPurchaseControl(cnpj, purchaseYear, purchaseSequence)}-${String(ataSequence).padStart(6, '0')}`;
}

/**
 * Lê o endereço do recurso criado (cabeçalho `Location`) e devolve os sequenciais. Exemplos:
 * `.../orgaos/{cnpj}/contratos/{ano}/{seq}`, `.../contratos/{ano}/{seq}/termos/{n}`,
 * `.../arquivos/{n}`, `.../compras/{ano}/{seq}/atas/{n}`, `.../instrumentocobranca/{n}`.
 */
export function parsePncpLocation(location: string | undefined | null): {
  cnpj: string | null;
  year: number | null;
  sequence: number | null;
  child: { kind: string; sequence: number } | null;
} | null {
  if (!location) return null;
  const path = location.replace(/^https?:\/\/[^/]+/, '').split('?')[0]!;
  const m = path.match(
    /\/orgaos\/([0-9A-Za-z]{14})\/(contratos|compras)\/(\d{4})\/(\d+)(?:\/([a-z]+)\/(\d+))?\/?$/,
  );
  if (!m) return null;
  return {
    cnpj: m[1]!.toUpperCase(),
    year: Number(m[3]),
    sequence: Number(m[4]),
    child: m[5] && m[6] ? { kind: m[5], sequence: Number(m[6]) } : null,
  };
}

import {
  COMMUNICATION_KINDS,
  COMMUNICATION_STATUS,
  CONTRACT_DOCUMENT_KINDS,
  CONTRACTOR_REVIEW_STATUS,
  FILE_STATUS,
  OBLIGATION_PERIODICITY,
  OBLIGATION_STATUS,
  REQUEST_KINDS,
  REQUEST_STATUS,
  CONTRACT_STATUS,
  INSTRUMENT_KINDS,
  MEASUREMENT_STATUS,
  OCCURRENCE_STATUS,
  OCCURRENCE_TYPES,
} from '@nexmind/contracts';

const pick = (map: Record<string, string>, key: string) => map[key] ?? key;

export const contractStatus = (s: string) => pick(CONTRACT_STATUS, s);
export const documentKind = (s: string) => pick(CONTRACT_DOCUMENT_KINDS, s);
export const occurrenceStatus = (s: string) => pick(OCCURRENCE_STATUS, s);
export const occurrenceType = (s: string) => pick(OCCURRENCE_TYPES, s);
export const measurementStatus = (s: string) => pick(MEASUREMENT_STATUS, s);
export const instrumentKind = (s: string) => pick(INSTRUMENT_KINDS, s);
export const communicationStatus = (s: string) => pick(COMMUNICATION_STATUS, s);
export const fileStatus = (s: string) => pick(FILE_STATUS, s);
export const requestStatus = (s: string) => pick(REQUEST_STATUS, s);
export const requestKind = (s: string) => pick(REQUEST_KINDS, s);
export const obligationStatus = (s: string) => pick(OBLIGATION_STATUS, s);
export const periodicity = (s: string) => pick(OBLIGATION_PERIODICITY, s);
export const reviewStatus = (s: string) => pick(CONTRACTOR_REVIEW_STATUS, s);

/** Título da comunicação conforme quem enviou. */
export const communicationKind = (kind: string, origin: string) =>
  origin === 'contratada' ? 'Manifestação da contratada' : pick(COMMUNICATION_KINDS, kind);

export const formatBytes = (n: number) =>
  n < 1024 * 1024
    ? `${Math.max(1, Math.round(n / 1024))} KB`
    : `${(n / 1024 / 1024).toLocaleString('pt-BR', { maximumFractionDigits: 1 })} MB`;

/** Data AAAA-MM-DD como dd/mm/aaaa (sem fuso: é data civil). */
export function formatDate(iso: string | null | undefined): string {
  if (!iso) return '—';
  const [y, m, d] = iso.slice(0, 10).split('-');
  return `${d}/${m}/${y}`;
}

/** Data e hora em Brasília. */
export const formatDateTime = (iso: string) =>
  new Intl.DateTimeFormat('pt-BR', {
    dateStyle: 'short',
    timeStyle: 'short',
    timeZone: 'America/Sao_Paulo',
  }).format(new Date(iso));

export const formatMoney = (decimal: string) =>
  Number(decimal).toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' });

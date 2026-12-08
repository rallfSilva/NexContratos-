import {
  CONTRACT_DOCUMENT_KINDS,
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

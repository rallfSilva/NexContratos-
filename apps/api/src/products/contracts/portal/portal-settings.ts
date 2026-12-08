import { DEFAULT_PORTAL_SETTINGS, type PortalSettings } from '@nexmind/contracts';
import { type Transaction, sql } from '@nexmind/database';

/** Chave das opções do portal em `core.tenant_settings` (lida também por `portal_can_access`). */
export const PORTAL_SETTINGS_KEY = 'contracts.portal';

/** Opções do portal do órgão corrente, com os padrões para o que não foi configurado. */
export async function readPortalSettings(tx: Transaction): Promise<PortalSettings> {
  const { rows } = await tx.execute<{ value: Partial<PortalSettings> | null }>(sql`
    select value from core.tenant_settings where key = ${PORTAL_SETTINGS_KEY}`);
  const v = rows[0]?.value;
  if (!v || typeof v !== 'object') return { ...DEFAULT_PORTAL_SETTINGS };
  const bool = (x: unknown, d: boolean) => (typeof x === 'boolean' ? x : d);
  const int = (x: unknown, d: number) => (Number.isInteger(x) ? (x as number) : d);
  const d = DEFAULT_PORTAL_SETTINGS;
  return {
    showValue: bool(v.showValue, d.showValue),
    showUnit: bool(v.showUnit, d.showUnit),
    showManager: bool(v.showManager, d.showManager),
    showInspectors: bool(v.showInspectors, d.showInspectors),
    daysAfterEnd: int(v.daysAfterEnd, d.daysAfterEnd),
    warningDays: int(v.warningDays, d.warningDays),
  };
}

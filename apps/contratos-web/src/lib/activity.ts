import { AUDIT_ACTION_LABELS } from '@nexmind/contracts';

/** Rótulo legível de uma ação da trilha de auditoria; ações sem rótulo aparecem pelo código. */
export const activityLabel = (action: string) => AUDIT_ACTION_LABELS[action] ?? action;

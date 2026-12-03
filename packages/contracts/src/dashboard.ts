import { z } from 'zod';
import { INSTITUTIONAL_AUDIT_LABELS } from './institutional.js';
import { SUPPLIER_AUDIT_LABELS } from './suppliers.js';

/**
 * Dashboard. Cada indicador informa se está disponível; os de módulos ainda não construídos
 * voltam como `unavailable`, sem número. A tela nunca inventa valores.
 */
export const indicatorSchema = z.discriminatedUnion('status', [
  z.object({
    key: z.string(),
    label: z.string(),
    status: z.literal('available'),
    value: z.number(),
    /** `currency`: valor em reais; padrão, contagem. */
    format: z.enum(['count', 'currency']).optional(),
    /**
     * Valor monetário exato em texto decimal ("1250000.50"), presente quando `format` é
     * `currency`. É ele que a tela exibe; `value` é só uma aproximação numérica.
     */
    amount: z.string().optional(),
    hint: z.string().nullable(),
    href: z.string().nullable(),
  }),
  z.object({
    key: z.string(),
    label: z.string(),
    status: z.literal('unavailable'),
    reason: z.string(),
  }),
]);

export type Indicator = z.infer<typeof indicatorSchema>;

export const dashboardSummarySchema = z.object({
  generatedAt: z.iso.datetime(),
  core: z.array(indicatorSchema),
  contracts: z.array(indicatorSchema),
});

export type DashboardSummary = z.infer<typeof dashboardSummarySchema>;

export const alertSchema = z.object({
  key: z.string(),
  severity: z.enum(['critical', 'warn', 'info']),
  type: z.string(),
  title: z.string(),
  description: z.string(),
  occurredAt: z.iso.datetime().nullable(),
  responsible: z.string().nullable(),
  href: z.string().nullable(),
});

export type DashboardAlert = z.infer<typeof alertSchema>;

export const dashboardAlertsSchema = z.object({
  items: z.array(alertSchema),
  /** Tipos de alerta previstos que dependem de módulos ainda não construídos. */
  unavailable: z.array(z.string()),
});

export type DashboardAlerts = z.infer<typeof dashboardAlertsSchema>;

export const activitySchema = z.object({
  sequence: z.number(),
  occurredAt: z.iso.datetime(),
  actor: z.string().nullable(),
  action: z.string(),
  entityType: z.string(),
});

export const recentActivitySchema = z.object({
  /** `tenant`: atividade do órgão (perfil com auditoria); `own`: só as ações do próprio usuário. */
  scope: z.enum(['tenant', 'own']),
  items: z.array(activitySchema),
});

export type RecentActivity = z.infer<typeof recentActivitySchema>;

export const myAssignmentSchema = z.object({
  contractId: z.string(),
  number: z.string(),
  object: z.string(),
  status: z.string(),
  role: z.string(),
  roleLabel: z.string(),
  isSubstitute: z.boolean(),
  endsOn: z.string(),
  daysToEnd: z.number(),
});

export type MyAssignment = z.infer<typeof myAssignmentSchema>;

export const myDashboardSchema = z.object({
  user: z.object({ name: z.string().nullable(), email: z.string().nullable() }),
  roles: z.array(
    z.object({
      name: z.string(),
      organization: z.string().nullable(),
      unit: z.string().nullable(),
    }),
  ),
  unreadNotifications: z.number(),
  recentNotifications: z.array(
    z.object({ id: z.string(), title: z.string(), createdAt: z.iso.datetime(), read: z.boolean() }),
  ),
  recentActivity: z.array(activitySchema),
  /** Contratos em que o usuário tem designação vigente; `null` sem o módulo de contratos. */
  assignments: z.array(myAssignmentSchema).nullable(),
  /** Blocos que dependem de módulos ainda não construídos. */
  unavailable: z.array(z.object({ key: z.string(), label: z.string() })),
});

export type MyDashboard = z.infer<typeof myDashboardSchema>;

/** Rótulos das ações de auditoria conhecidas (as demais aparecem pelo código). */
export const AUDIT_ACTION_LABELS: Record<string, string> = {
  'settings.created': 'Definiu uma configuração',
  'settings.updated': 'Alterou uma configuração',
  'notification.email_test_requested': 'Pediu um teste de e-mail',
  'supplier.created': 'Cadastrou um fornecedor',
  'supplier.updated': 'Alterou um fornecedor',
  'contract.created': 'Registrou um contrato',
  'contract.updated': 'Alterou um contrato',
  'contract.approved': 'Aprovou um contrato',
  'contract.suspended': 'Suspendeu um contrato',
  'contract.resumed': 'Retomou um contrato',
  'contract.closed': 'Encerrou um contrato',
  'contract.cancelled': 'Cancelou um rascunho de contrato',
  'contract.terminated': 'Rescindiu um contrato',
  'designation.created': 'Designou gestor ou fiscal',
  'designation.revoked': 'Revogou uma designação',
  ...INSTITUTIONAL_AUDIT_LABELS,
  ...SUPPLIER_AUDIT_LABELS,
};

// ---------------------------------------------------------------------------
// Visão geral dos contratos (painel com dados reais)
// ---------------------------------------------------------------------------
export interface ContractsOverviewGroup {
  /** Secretaria (ou unidade raiz); `null` para contratos sem unidade gestora. */
  id: string | null;
  name: string;
  count: number;
  /** Soma do valor vigente; `null` sem permissão de consultar valores. */
  currentValue: string | null;
}

export interface ContractsOverviewStatus {
  status: 'draft' | 'active' | 'suspended' | 'closed' | 'terminated' | 'cancelled' | 'expired';
  count: number;
  currentValue: string | null;
}

export interface ContractsOverviewMonth {
  /** AAAA-MM */
  month: string;
  /** Contratos com início de vigência no mês (exceto rascunhos e cancelados). */
  started: number;
  /** Contratos com fim de vigência no mês. */
  ending: number;
  /** Soma do valor original dos que começaram no mês. */
  startedValue: string | null;
}

export interface ContractsOverview {
  generatedAt: string;
  scope: 'all' | 'scoped' | 'assigned';
  showValues: boolean;
  /** Contratos vigentes e suspensos por secretaria. */
  bySecretariat: ContractsOverviewGroup[];
  /** Todos os contratos por situação; vigentes e suspensos com o fim no passado contam como vencidos. */
  byStatus: ContractsOverviewStatus[];
  /** Últimos 12 meses e os próximos 6 (fins de vigência previstos). */
  monthly: ContractsOverviewMonth[];
}

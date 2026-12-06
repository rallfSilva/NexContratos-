import { z } from 'zod';
import { isoDate, keys, optionalText } from './common.js';
import { reportCenterRequestSchema } from './report-center.js';

/** Construtor e agendamento de relatórios (fase 10, §11.4 e §11.5). */

export const BUILDER_OPERATORS = {
  eq: 'igual a',
  neq: 'diferente de',
  contains: 'contém',
  gte: 'a partir de',
  lte: 'até',
  in: 'é um de',
  empty: 'está vazio',
  not_empty: 'não está vazio',
} as const;

const key = z.string().regex(/^[a-z_]{2,40}$/, 'chave inválida');
const filterValue = z
  .union([z.string().max(200), z.number(), z.boolean(), z.array(z.string().max(200)).max(100)])
  .nullable()
  .optional();

/** Definição da tela: só chaves dos conjuntos definidos no código e valores. */
export const builderDefinitionSchema = z.object({
  dataset: key,
  fields: z.array(key).min(1, 'escolha ao menos um campo').max(30),
  filters: z
    .array(z.object({ field: key, op: z.enum(keys(BUILDER_OPERATORS)), value: filterValue }))
    .max(20)
    .default([]),
  groupBy: key.nullable().optional(),
  sums: z.array(key).max(10).optional(),
  sort: z
    .array(z.object({ field: key, dir: z.enum(['asc', 'desc']) }))
    .max(5)
    .optional(),
  period: z
    .object({
      field: key.nullable().optional(),
      start: isoDate.nullable().optional(),
      end: isoDate.nullable().optional(),
    })
    .nullable()
    .optional(),
  limit: z.coerce.number().int().min(1).max(5000).optional(),
});
export type BuilderDefinitionInput = z.infer<typeof builderDefinitionSchema>;

export const builderExportSchema = z.object({
  definition: builderDefinitionSchema,
  format: z.enum(['xlsx', 'csv']),
  title: z.string().trim().min(3).max(200).optional(),
});

export interface BuilderDatasetInfo {
  code: string;
  title: string;
  available: boolean;
  periodField: string;
  fields: {
    key: string;
    label: string;
    type: 'text' | 'number' | 'money' | 'date' | 'enum' | 'boolean';
    operators: (keyof typeof BUILDER_OPERATORS)[];
    options?: Record<string, string>;
  }[];
}

export interface BuilderPreview {
  columns: { key: string; label: string; type: string }[];
  rows: (string | number | boolean | null)[][];
  truncated: boolean;
}

export const REPORT_TEMPLATE_KINDS = {
  construtor: 'Montado no construtor',
  central: 'Relatório da central',
} as const;

export const reportTemplateInputSchema = z.discriminatedUnion('kind', [
  z.object({
    kind: z.literal('construtor'),
    name: z.string().trim().min(3).max(200),
    description: optionalText(1000),
    shared: z.boolean().default(false),
    definition: builderDefinitionSchema,
  }),
  z.object({
    kind: z.literal('central'),
    name: z.string().trim().min(3).max(200),
    description: optionalText(1000),
    shared: z.boolean().default(false),
    definition: reportCenterRequestSchema,
  }),
]);
export type ReportTemplateInput = z.infer<typeof reportTemplateInputSchema>;

export interface ReportTemplate {
  id: string;
  name: string;
  description: string | null;
  kind: keyof typeof REPORT_TEMPLATE_KINDS;
  definition: Record<string, unknown>;
  shared: boolean;
  owner: { id: string; name: string };
  mine: boolean;
  archived: boolean;
  createdAt: string;
  updatedAt: string;
}

export const REPORT_SCHEDULE_FREQUENCIES = {
  diario: 'Diário',
  semanal: 'Semanal',
  mensal: 'Mensal',
  personalizado: 'A cada N dias',
} as const;

export const reportScheduleInputSchema = z
  .object({
    templateId: z.uuid('modelo inválido'),
    name: z.string().trim().min(3).max(200),
    frequency: z.enum(keys(REPORT_SCHEDULE_FREQUENCIES)),
    weekday: z.number().int().min(0).max(6).nullable().optional(),
    monthDay: z.number().int().min(1).max(28).nullable().optional(),
    intervalDays: z.number().int().min(1).max(366).nullable().optional(),
    hour: z.number().int().min(0).max(23).default(7),
    format: z.enum(['pdf', 'xlsx', 'csv']).default('pdf'),
    recipientMembershipIds: z.array(z.uuid()).min(1, 'escolha ao menos um destinatário').max(100),
    emailLink: z.boolean().default(false),
  })
  .refine((v) => v.frequency !== 'semanal' || (v.weekday ?? null) !== null, {
    message: 'escolha o dia da semana',
    path: ['weekday'],
  })
  .refine((v) => v.frequency !== 'mensal' || (v.monthDay ?? null) !== null, {
    message: 'escolha o dia do mês (1 a 28)',
    path: ['monthDay'],
  })
  .refine((v) => v.frequency !== 'personalizado' || (v.intervalDays ?? null) !== null, {
    message: 'informe a cada quantos dias',
    path: ['intervalDays'],
  });
export type ReportScheduleInput = z.infer<typeof reportScheduleInputSchema>;

export interface ReportSchedule {
  id: string;
  name: string;
  template: { id: string; name: string; kind: string };
  frequency: keyof typeof REPORT_SCHEDULE_FREQUENCIES;
  weekday: number | null;
  monthDay: number | null;
  intervalDays: number | null;
  hour: number;
  format: 'pdf' | 'xlsx' | 'csv';
  recipients: { membershipId: string; name: string }[];
  emailLink: boolean;
  active: boolean;
  responsible: { id: string; name: string };
  lastRunAt: string | null;
  nextRunAt: string | null;
  lastStatus: string | null;
  lastError: string | null;
}

export interface ReportScheduleRun {
  id: string;
  startedAt: string;
  finishedAt: string | null;
  status: 'executando' | 'concluida' | 'concluida_falhas' | 'falhou';
  error: string | null;
  delivered: number;
  failed: number;
  removed: number;
  deliveries: {
    id: string;
    recipient: string;
    status: 'pendente' | 'entregue' | 'falhou' | 'sem_permissao';
    reason: string | null;
    rows: number | null;
    emailed: boolean;
  }[];
}

export interface ReportDelivery {
  id: string;
  schedule: { id: string; name: string };
  status: 'pendente' | 'entregue' | 'falhou' | 'sem_permissao';
  reason: string | null;
  rows: number | null;
  createdAt: string;
  deliveredAt: string | null;
  fileName: string | null;
}

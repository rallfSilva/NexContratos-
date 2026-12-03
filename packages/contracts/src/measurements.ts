import { z } from 'zod';
import { isoDate, keys, optionalText } from './common.js';
import type { EvidenceSummary, RecordHistoryEntry } from './inspection.js';

/**
 * Medição preparatória (fase 05): o fiscal registra o que foi executado no período, com
 * quantidades aceitas e recusadas, e o gestor atesta ou devolve. Não substitui a liquidação da
 * despesa nem o recebimento definitivo; serve de base para eles.
 */

export const MEASUREMENT_STATUS = {
  rascunho: 'Em elaboração',
  registrada: 'Registrada (aguardando ateste)',
  atestada: 'Atestada',
  devolvida: 'Devolvida para correção',
  cancelada: 'Cancelada',
} as const;
export type MeasurementStatus = keyof typeof MEASUREMENT_STATUS;

const quantity = z
  .string()
  .trim()
  .regex(/^\d{1,14}(\.\d{1,4})?$/, 'quantidade inválida (use ponto como separador decimal)');

export const measurementItemSchema = z
  .object({
    contractItemId: z.uuid('item inválido').nullable().optional(),
    description: z.string().trim().min(1, 'descreva o item').max(500),
    unit: optionalText(50),
    reportedQuantity: quantity,
    acceptedQuantity: quantity.default('0'),
    rejectedQuantity: quantity.default('0'),
    notes: optionalText(2000),
  })
  .refine(
    (v) =>
      Number(v.acceptedQuantity) + Number(v.rejectedQuantity) <= Number(v.reportedQuantity) + 1e-9,
    { message: 'aceito mais recusado passa do informado', path: ['acceptedQuantity'] },
  );
export type MeasurementItemInput = z.infer<typeof measurementItemSchema>;

export const measurementCreateSchema = z
  .object({
    periodStart: isoDate,
    periodEnd: isoDate,
    inspectionId: z.uuid('inspeção inválida').nullable().optional(),
    notes: optionalText(8000),
    pendingIssues: optionalText(8000),
    items: z.array(measurementItemSchema).max(500).default([]),
  })
  .refine((v) => v.periodEnd >= v.periodStart, {
    message: 'o fim do período não pode ser antes do início',
    path: ['periodEnd'],
  });

export const measurementUpdateSchema = z.object({
  periodStart: isoDate.optional(),
  periodEnd: isoDate.optional(),
  inspectionId: z.uuid('inspeção inválida').nullable().optional(),
  notes: optionalText(8000),
  pendingIssues: optionalText(8000),
  items: z.array(measurementItemSchema).max(500).optional(),
});

export const measurementRegisterSchema = z.object({
  technicalOpinion: z.string().trim().min(10, 'registre a manifestação técnica').max(8000),
});

export const measurementDecisionSchema = z.object({
  decision: z.enum(['atestar', 'devolver'], { message: 'decisão inválida' }),
  opinion: z.string().trim().min(10, 'registre a manifestação (mínimo de 10 caracteres)').max(8000),
});

export const measurementListQuerySchema = z.object({
  contractId: z.uuid().optional(),
  status: z.enum(keys(MEASUREMENT_STATUS)).optional(),
  limit: z.coerce.number().int().min(1).max(500).default(200),
});

export interface MeasurementSummary {
  id: string;
  number: number;
  year: number;
  contract: { id: string; number: string; supplierName: string };
  periodStart: string;
  periodEnd: string;
  status: MeasurementStatus;
  itemCount: number;
  registeredAt: string | null;
  decidedAt: string | null;
}

export interface MeasurementItem {
  id: string;
  contractItem: {
    id: string;
    description: string;
    unit: string;
    contractedQuantity: string;
    /** Já aceito em outras medições atestadas do mesmo item. */
    previouslyAccepted: string;
  } | null;
  description: string;
  unit: string | null;
  reportedQuantity: string;
  acceptedQuantity: string;
  rejectedQuantity: string;
  notes: string | null;
  /** O aceito somado ao das medições atestadas passa do contratado. */
  exceedsContracted: boolean;
}

export interface MeasurementDetail extends MeasurementSummary {
  inspection: { id: string; number: number; year: number } | null;
  notes: string | null;
  pendingIssues: string | null;
  technicalOpinion: string | null;
  registeredBy: string | null;
  decisionOpinion: string | null;
  decidedBy: string | null;
  statusReason: string | null;
  version: number;
  items: MeasurementItem[];
  evidences: EvidenceSummary[];
  myDesignationRoles: string[];
  history: RecordHistoryEntry[];
}

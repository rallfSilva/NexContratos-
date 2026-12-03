import { z } from 'zod';
import { isoDate, keys } from './common.js';

/**
 * Relatórios da fiscalização (fase 05): PDF gerado no servidor, guardado com hash e com código de
 * verificação. O documento informa que não tem assinatura digital. Emitir de novo o mesmo
 * relatório gera uma nova versão; nada é apagado.
 */

export const REPORT_KINDS = {
  inspecao: 'Relatório de inspeção',
  ocorrencia: 'Relatório de ocorrência',
  providencias: 'Relatório de providências',
  fotografico: 'Relatório fotográfico',
  consolidado: 'Relatório consolidado do contrato',
} as const;
export type ReportKind = keyof typeof REPORT_KINDS;

export const REPORT_STATUS = {
  pendente: 'Em geração',
  emitido: 'Emitido',
  falhou: 'Falhou',
} as const;
export type ReportStatus = keyof typeof REPORT_STATUS;

export const VERIFICATION_CODE_PATTERN = /^[A-Z0-9]{4}(-[A-Z0-9]{4}){3}$/;

export const reportCreateSchema = z
  .object({
    kind: z.enum(keys(REPORT_KINDS), { message: 'tipo de relatório inválido' }),
    contractId: z.uuid('contrato inválido').optional(),
    inspectionId: z.uuid('inspeção inválida').optional(),
    occurrenceId: z.uuid('ocorrência inválida').optional(),
    periodStart: isoDate.optional(),
    periodEnd: isoDate.optional(),
    /** Só no consolidado: restringe às inspeções e ocorrências de um fiscal. */
    inspectorMembershipId: z.uuid('servidor inválido').optional(),
    /** Só no consolidado e no de providências: inclui apenas não conformidades. */
    onlyNonConformities: z.boolean().optional(),
  })
  .superRefine((v, ctx) => {
    const need = (field: 'contractId' | 'inspectionId' | 'occurrenceId', message: string) => {
      if (!v[field]) ctx.addIssue({ code: 'custom', path: [field], message });
    };
    if (v.kind === 'inspecao') need('inspectionId', 'escolha a inspeção');
    if (v.kind === 'ocorrencia') need('occurrenceId', 'escolha a ocorrência');
    if (v.kind === 'providencias' || v.kind === 'consolidado')
      need('contractId', 'escolha o contrato');
    if (v.kind === 'fotografico' && !v.inspectionId && !v.contractId) {
      ctx.addIssue({
        code: 'custom',
        path: ['inspectionId'],
        message: 'escolha a inspeção ou o contrato',
      });
    }
    if (v.periodStart && v.periodEnd && v.periodEnd < v.periodStart) {
      ctx.addIssue({
        code: 'custom',
        path: ['periodEnd'],
        message: 'o fim não pode ser antes do início',
      });
    }
  });
export type ReportCreateInput = z.infer<typeof reportCreateSchema>;

export const reportListQuerySchema = z.object({
  contractId: z.uuid().optional(),
  inspectionId: z.uuid().optional(),
  occurrenceId: z.uuid().optional(),
  kind: z.enum(keys(REPORT_KINDS)).optional(),
  limit: z.coerce.number().int().min(1).max(500).default(100),
});

export interface ReportSummary {
  id: string;
  kind: ReportKind;
  title: string;
  status: ReportStatus;
  statusReason: string | null;
  contract: { id: string; number: string } | null;
  inspectionId: string | null;
  occurrenceId: string | null;
  periodStart: string | null;
  periodEnd: string | null;
  verificationCode: string;
  /** Versão anterior do mesmo relatório, quando esta é uma nova emissão. */
  supersedesId: string | null;
  /** Número da emissão do mesmo relatório (1 na primeira). */
  version: number;
  file: { id: string; sha256: string; sizeBytes: number } | null;
  requestedAt: string;
  requestedBy: string;
  issuedAt: string | null;
}

/** Resultado da conferência de um código de verificação dentro do órgão. */
export interface ReportVerification {
  valid: boolean;
  report: ReportSummary | null;
  /** Há uma emissão mais nova do mesmo relatório. */
  superseded: boolean;
}

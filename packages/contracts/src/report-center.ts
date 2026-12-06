import { z } from 'zod';
import { isoDate, keys } from './common.js';

/**
 * Central de relatórios (fase 10, §11). O catálogo junta os relatórios que já existiam (cada um
 * emitido pela rota da sua área) e os novos da central (contratos, execução, documentos e
 * tarefas), todos registrados em `report_issuances` com código de verificação.
 */

export const REPORT_CATEGORIES = {
  contratos: 'Contratos',
  execucao: 'Execução e financeiro',
  fiscalizacao: 'Fiscalização',
  alteracoes: 'Alterações contratuais',
  atas: 'Atas de registro de preços',
  documentos: 'Documentos',
  tarefas: 'Tarefas e fluxos',
} as const;
export type ReportCategory = keyof typeof REPORT_CATEGORIES;

/** Relatórios novos da central (mesmos códigos de `@nexmind/database/reports`). */
export const CENTER_REPORT_KINDS = {
  contratos_relacao: 'Relação geral de contratos',
  contratos_situacao: 'Contratos por situação',
  contratos_fornecedor: 'Contratos por fornecedor',
  contratos_unidade: 'Contratos por unidade gestora',
  contratos_modalidade: 'Contratos por modalidade',
  contratos_a_vencer: 'Contratos a vencer',
  contratos_historico: 'Histórico do contrato',
  execucao_medicoes: 'Medições',
  execucao_glosas: 'Glosas',
  execucao_retencoes: 'Retenções',
  documentos_categoria: 'Documentos por categoria',
  documentos_vencidos: 'Documentos vencidos',
  documentos_pendentes: 'Documentos com análise pendente',
  documentos_em_analise: 'Documentos em análise',
  documentos_versoes: 'Versões de documentos',
  documentos_contrato: 'Documentos do contrato',
  tarefas_andamento: 'Tarefas em andamento',
  tarefas_vencidas: 'Tarefas vencidas',
  tarefas_tempo_etapa: 'Tempo médio por etapa',
  tarefas_paradas: 'Processos parados',
  tarefas_concluidas: 'Processos concluídos',
  tarefas_decisoes: 'Aprovações e devoluções',
} as const;
export type CenterReportKind = keyof typeof CENTER_REPORT_KINDS;
export const CENTER_REPORTS_WITH_CONTRACT: CenterReportKind[] = [
  'contratos_historico',
  'documentos_contrato',
];
export const REPORT_FORMATS = { pdf: 'PDF', xlsx: 'Planilha (XLSX)', csv: 'CSV' } as const;
export type ReportFormat = keyof typeof REPORT_FORMATS;

export const reportCenterRequestSchema = z
  .object({
    kind: z.enum(keys(CENTER_REPORT_KINDS), { message: 'relatório inválido' }),
    contractId: z.uuid('contrato inválido').nullable().optional(),
    organizationId: z.uuid('entidade inválida').nullable().optional(),
    periodStart: isoDate.nullable().optional(),
    periodEnd: isoDate.nullable().optional(),
    days: z.coerce.number().int().min(1).max(730).nullable().optional(),
  })
  .refine((v) => !CENTER_REPORTS_WITH_CONTRACT.includes(v.kind) || v.contractId, {
    message: 'escolha o contrato',
    path: ['contractId'],
  })
  .refine((v) => !v.periodStart || !v.periodEnd || v.periodEnd >= v.periodStart, {
    message: 'o fim do período não pode ser antes do início',
    path: ['periodEnd'],
  });
export type ReportCenterRequestInput = z.infer<typeof reportCenterRequestSchema>;

export const reportExportQuerySchema = z.intersection(
  reportCenterRequestSchema,
  z.object({ format: z.enum(['xlsx', 'csv'], { message: 'formato inválido' }) }),
);

export const reportIssuanceListQuerySchema = z.object({
  kind: z.string().trim().max(60).optional(),
  status: z.enum(['pendente', 'emitido', 'falhou']).optional(),
  /** Todas as emissões do órgão (controle interno e administração); senão, as próprias. */
  scope: z.enum(['minhas', 'todas']).default('minhas'),
  page: z.coerce.number().int().min(1).default(1),
  pageSize: z.coerce.number().int().min(1).max(100).default(25),
});

export interface ReportCatalogEntry {
  kind: string;
  title: string;
  category: ReportCategory;
  formats: ReportFormat[];
  /** Exige escolher um contrato (ou a ata, nos relatórios das atas). */
  requiresContract: boolean;
  /** Quem pede tem acesso (módulo ativo e permissão da área). */
  available: boolean;
  /** Rota de emissão: a da central ou a da área de origem. */
  endpoint: string;
  /** Tela da área que emite os relatórios que já existiam. */
  href: string | null;
}

export interface ReportCatalog {
  categories: { code: ReportCategory; title: string; items: ReportCatalogEntry[] }[];
}

export interface ReportIssuance {
  id: string;
  kind: string;
  title: string;
  category: ReportCategory | null;
  status: 'pendente' | 'emitido' | 'falhou';
  statusReason: string | null;
  contract: { id: string; number: string } | null;
  periodStart: string | null;
  periodEnd: string | null;
  verificationCode: string;
  requestedBy: string | null;
  createdAt: string;
  issuedAt: string | null;
  sizeBytes: number | null;
  /** Se quem consulta pode baixar o arquivo pela central. */
  downloadable: boolean;
}

import { z } from 'zod';
import { keys } from './common.js';

/**
 * Minhas tarefas (fase 10, §10): as pendências de quem está logado, de todos os módulos, cada
 * uma lida com a permissão do próprio módulo. A ação acontece na tela do módulo (`href`).
 */

export const MY_TASK_SOURCES = {
  alteracao: 'Alteração contratual',
  pedido_ata: 'Pedido da ata',
  nota_fiscal: 'Nota fiscal',
  comunicacao: 'Comunicação',
  providencia: 'Providência',
  inspecao: 'Inspeção',
  fluxo: 'Fluxo de trabalho',
} as const;
export type MyTaskSource = keyof typeof MY_TASK_SOURCES;
/** Fontes cuja trava fica em `task_claims` (o fluxo genérico trava na própria tarefa). */
export const MY_TASK_CLAIM_SOURCES: Exclude<MyTaskSource, 'fluxo'>[] = [
  'alteracao',
  'pedido_ata',
  'nota_fiscal',
  'comunicacao',
  'providencia',
  'inspecao',
];

export const MY_TASK_GROUPS = {
  pendentes: 'Pendentes',
  em_andamento: 'Em andamento',
  vencidas: 'Vencidas',
  devolvidas: 'Devolvidas',
  aguardando_terceiros: 'Aguardando terceiros',
  concluidas: 'Concluídas',
} as const;
export type MyTaskGroup = keyof typeof MY_TASK_GROUPS;

/** Como a pendência chegou a quem está logado. */
export const MY_TASK_ASSIGNMENTS = {
  pessoa: 'Designada a você',
  perfil: 'Ao seu perfil',
  unidade: 'À sua unidade',
  designacao: 'Pela designação no contrato',
} as const;
export type MyTaskAssignment = keyof typeof MY_TASK_ASSIGNMENTS;

export const MY_TASK_PRIORITIES = {
  baixa: 'Baixa',
  media: 'Média',
  alta: 'Alta',
  urgente: 'Urgente',
} as const;
export type MyTaskPriority = keyof typeof MY_TASK_PRIORITIES;

export const myTaskQuerySchema = z.object({
  group: z.enum(keys(MY_TASK_GROUPS)).optional(),
  source: z.enum(keys(MY_TASK_SOURCES)).optional(),
  q: z.string().trim().max(200).optional(),
});
export type MyTaskQuery = z.infer<typeof myTaskQuerySchema>;

export interface MyTask {
  /** `fonte:id` (no fluxo genérico, o id é o da tarefa). */
  key: string;
  source: MyTaskSource;
  id: string;
  /** Ex.: "Pedido de alteração 3/2026", "Nota 1234". */
  title: string;
  contract: { id: string; number: string } | null;
  stage: string;
  status: string;
  assignment: MyTaskAssignment;
  /** Perfil, unidade ou pessoa responsável pela etapa. */
  assigneeLabel: string;
  claimable: boolean;
  claimedBy: { membershipId: string; name: string } | null;
  dueOn: string | null;
  overdue: boolean;
  priority: MyTaskPriority;
  /** Quando a pendência entrou na etapa atual. */
  receivedAt: string;
  group: MyTaskGroup;
  /** Último registro do histórico da etapa. */
  lastEvent: { at: string; by: string | null; text: string | null } | null;
  /** Tela do módulo onde a pessoa age. */
  href: string;
}

export interface MyTaskList {
  items: MyTask[];
  counts: Record<MyTaskGroup, number>;
  /** Módulos lidos (ativos no plano e com permissão de leitura). */
  sources: MyTaskSource[];
  /** Limite de itens por fonte; concluídas cobrem os últimos 30 dias. */
  limitPerSource: number;
}

// --- Painel de campo (fase 13, entrega 7) --------------------------------------------------

/** Resumo do dia para quem fiscaliza, nos contratos em que a pessoa está designada. */
export interface FieldPanel {
  today: string;
  inspectionsToday: {
    id: string;
    code: string;
    contract: { id: string; number: string };
    objective: string;
    scheduledStart: string;
    location: string | null;
    status: string;
  }[];
  openOccurrences: {
    id: string;
    code: string;
    contract: { id: string; number: string };
    severity: string;
    status: string;
    summary: string;
  }[];
  /** Próximos 7 dias e vencidos: resposta da contratada, solicitações e obrigações. */
  deadlines: {
    kind: 'comunicacao' | 'solicitacao' | 'obrigacao';
    id: string;
    label: string;
    contract: { id: string; number: string };
    dueOn: string;
    overdue: boolean;
    href: string;
  }[];
  /** Respostas e manifestações da contratada nos últimos 15 dias. */
  manifestations: {
    id: string;
    code: string;
    contract: { id: string; number: string };
    subject: string;
    receivedAt: string;
    origin: 'orgao' | 'contratada';
  }[];
}

import type { WorkflowInstanceStatus, WorkflowTaskStatus } from '@nexmind/contracts';
import type { BadgeTone } from '@nexmind/ui';

export const INSTANCE_TONE: Record<WorkflowInstanceStatus, BadgeTone> = {
  em_andamento: 'info',
  aguardando_complementacao: 'warn',
  suspensa: 'warn',
  aprovada: 'ok',
  rejeitada: 'critical',
  cancelada: 'neutral',
};

export const TASK_TONE: Record<WorkflowTaskStatus, BadgeTone> = {
  pendente: 'info',
  em_andamento: 'info',
  aguardando_complementacao: 'warn',
  concluida: 'ok',
  devolvida: 'warn',
  cancelada: 'neutral',
};

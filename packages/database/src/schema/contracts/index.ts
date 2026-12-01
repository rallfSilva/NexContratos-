import { pgSchema } from 'drizzle-orm/pg-core';

/** Schema do NexContratos. Recebe as tabelas de negócio a partir do PROMPT 02. */
export const contracts = pgSchema('contracts');

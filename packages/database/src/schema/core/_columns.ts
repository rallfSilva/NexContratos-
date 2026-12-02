import { sql } from 'drizzle-orm';
import { pgSchema, text, timestamp, uuid } from 'drizzle-orm/pg-core';

/** Schema compartilhado por todos os produtos (NexMind Core). */
export const core = pgSchema('core');

/** Chave primária UUID v7 gerada pelo PostgreSQL 18 (ordenável no tempo). */
export const pk = () =>
  uuid()
    .primaryKey()
    .default(sql`uuidv7()`);

export const tstz = () => timestamp({ withTimezone: true, mode: 'date' });

/** created_at, updated_at, created_by, updated_by (exigidos em toda tabela institucional). */
export const auditColumns = {
  createdAt: tstz().defaultNow().notNull(),
  updatedAt: tstz().defaultNow().notNull(),
  createdBy: uuid(),
  updatedBy: uuid(),
};

/** Exclusão lógica para entidades de negócio. */
export const softDelete = {
  deletedAt: tstz(),
};

/** Endereço postal (entidades e fornecedores). Município e UF ficam em colunas próprias. */
export const addressColumns = {
  street: text(),
  streetNumber: text(),
  complement: text(),
  district: text(),
  postalCode: text(),
};

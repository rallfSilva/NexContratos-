import { z } from 'zod';

/**
 * Busca global. Cada tipo é atendido por um provedor no backend, que aplica permissão e
 * isolamento do órgão. Tipos de módulos ainda não construídos voltam como indisponíveis.
 */
export const SEARCH_TYPES = {
  usuarios: 'Usuários',
  unidades: 'Unidades',
  contratos: 'Contratos',
  fornecedores: 'Fornecedores',
  atas: 'Atas',
  documentos: 'Documentos',
  processos: 'Processos',
  ocorrencias: 'Ocorrências',
} as const;

export type SearchType = keyof typeof SEARCH_TYPES;

export const searchQuerySchema = z.object({
  q: z.string().trim().min(2).max(100),
  limit: z.coerce.number().int().min(1).max(20).default(5),
});

export const searchHitSchema = z.object({
  type: z.string(),
  id: z.string(),
  title: z.string(),
  subtitle: z.string().nullable(),
  href: z.string(),
});

export type SearchHit = z.infer<typeof searchHitSchema>;

export const searchResultSchema = z.object({
  query: z.string(),
  groups: z.array(
    z.object({ type: z.string(), label: z.string(), items: z.array(searchHitSchema) }),
  ),
  /** Tipos previstos que ainda não existem nesta versão. */
  unavailable: z.array(z.object({ type: z.string(), label: z.string() })),
});

export type SearchResult = z.infer<typeof searchResultSchema>;

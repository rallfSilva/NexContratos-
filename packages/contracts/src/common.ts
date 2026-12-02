import { z } from 'zod';

/** Utilitários de validação compartilhados pelos schemas da API e dos formulários. */

export const keys = <T extends Record<string, string>>(o: T) =>
  Object.keys(o) as [keyof T & string, ...(keyof T & string)[]];

export const isoDate = z.iso.date({ message: 'data inválida (AAAA-MM-DD)' });

/** Texto opcional: string vazia vira `null`. */
export const optionalText = (max: number) =>
  z
    .string()
    .trim()
    .max(max)
    .transform((v) => (v === '' ? null : v))
    .nullable()
    .optional();

export const optionalEmail = z
  .email('e-mail inválido')
  .max(200)
  .nullable()
  .optional()
  .or(z.literal('').transform(() => null));

export const optionalUf = z
  .string()
  .trim()
  .toUpperCase()
  .regex(/^[A-Z]{2}$/, 'UF inválida')
  .nullable()
  .optional()
  .or(z.literal('').transform(() => null));

/** CEP com ou sem pontuação; grava só os 8 dígitos. */
export const optionalPostalCode = z
  .string()
  .trim()
  .transform((v) => v.replace(/\D/g, ''))
  .refine((v) => v === '' || /^\d{8}$/.test(v), 'CEP inválido (8 dígitos)')
  .transform((v) => (v === '' ? null : v))
  .nullable()
  .optional();

export const optionalIbge = z
  .string()
  .trim()
  .refine((v) => v === '' || /^\d{7}$/.test(v), 'código IBGE inválido (7 dígitos)')
  .transform((v) => (v === '' ? null : v))
  .nullable()
  .optional();

/** Endereço postal (entidades e fornecedores). */
export const addressFields = {
  street: optionalText(200),
  streetNumber: optionalText(20),
  complement: optionalText(100),
  district: optionalText(100),
  postalCode: optionalPostalCode,
  city: optionalText(100),
  ibgeCode: optionalIbge,
  uf: optionalUf,
};

export const addressSchema = z.object({
  street: z.string().nullable(),
  streetNumber: z.string().nullable(),
  complement: z.string().nullable(),
  district: z.string().nullable(),
  postalCode: z.string().nullable(),
  city: z.string().nullable(),
  ibgeCode: z.string().nullable(),
  uf: z.string().nullable(),
});
export type Address = z.infer<typeof addressSchema>;

export const reasonSchema = z
  .string()
  .trim()
  .min(10, 'informe o motivo (mínimo de 10 caracteres)')
  .max(500);

export const reasonBodySchema = z.object({ reason: reasonSchema });

/** Paginação e ordenação das listas: `?page=1&pageSize=20&sort=name&dir=asc`. */
export const pageQuery = <S extends [string, ...string[]]>(sorts: S, defaultSort: S[number]) =>
  z.object({
    page: z.coerce.number().int().min(1).default(1),
    pageSize: z.coerce.number().int().min(1).max(100).default(20),
    sort: z.enum(sorts).default(defaultSort as never),
    dir: z.enum(['asc', 'desc']).default('asc'),
  });

export interface Page<T> {
  items: T[];
  total: number;
  page: number;
  pageSize: number;
}

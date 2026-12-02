import type { z } from 'zod';
import { ProblemException } from '../problem/problem.exception';

/** Valida entrada com Zod e devolve 422 (RFC 7807) listando os campos inválidos. */
export function parseInput<S extends z.ZodType>(schema: S, input: unknown): z.output<S> {
  const result = schema.safeParse(input);
  if (result.success) return result.data;
  throw new ProblemException('validation', 'Verifique os campos informados.', {
    errors: result.error.issues.map((i) => ({ field: i.path.join('.'), message: i.message })),
  });
}

export const parseQuery = parseInput;
export const parseBody = parseInput;

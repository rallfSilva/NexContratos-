import { ProblemException } from './problem.exception';

interface PgCause {
  code?: string;
  constraint?: string;
  message?: string;
}

const causeOf = (error: unknown): PgCause =>
  ((error as { cause?: PgCause }).cause ?? (error as PgCause)) || {};

export const isUniqueViolation = (error: unknown, constraint?: string) => {
  const c = causeOf(error);
  return c.code === '23505' && (!constraint || c.constraint === constraint);
};

/** Converte violação de restrição do banco no 409/422 correspondente; senão, relança. */
export function mapConstraint(
  error: unknown,
  map: Record<string, { field?: string; message: string; conflict?: boolean }>,
): never {
  const c = causeOf(error);
  const hit = c.constraint ? map[c.constraint] : undefined;
  if (hit) {
    if (hit.conflict) throw new ProblemException('conflict', hit.message);
    throw new ProblemException('validation', 'Verifique os campos informados.', {
      errors: [{ field: hit.field ?? '', message: hit.message }],
    });
  }
  throw error;
}

export function fieldError(field: string, message: string): never {
  throw new ProblemException('validation', 'Verifique os campos informados.', {
    errors: [{ field, message }],
  });
}

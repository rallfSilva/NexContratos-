import { type Transaction, sql } from '@nexmind/database';
import { ProblemException } from '../../../common/problem/problem.exception';

/** Nome da restrição do Postgres que recusou o comando (o driver aninha o erro em `cause`). */
export function dbConstraint(error: unknown): string | undefined {
  let e: unknown = error;
  while (e && typeof e === 'object') {
    const pg = e as { constraint?: string; cause?: unknown };
    if (pg.constraint) return pg.constraint;
    e = pg.cause;
  }
  return undefined;
}

/** Servidor com vínculo ativo no órgão (o RLS restringe ao órgão da requisição). */
export async function assertActiveMembership(tx: Transaction, membershipId: string, field: string) {
  const { rows } = await tx.execute(sql`
    select 1 from core.memberships where id = ${membershipId} and status = 'active'`);
  if (rows.length === 0) {
    throw new ProblemException('validation', 'Verifique os campos informados.', {
      errors: [{ field, message: 'servidor não encontrado' }],
    });
  }
}

/**
 * Traduz as recusas das regras do banco em respostas claras: registro travado na situação atual
 * (409) e alteração sem justificativa nova (422).
 */
export async function guardRecord<T>(work: Promise<T>): Promise<T> {
  try {
    return await work;
  } catch (error) {
    const c = dbConstraint(error);
    if (c?.endsWith('_reason_required')) {
      throw new ProblemException('validation', 'Verifique os campos informados.', {
        errors: [{ field: 'reason', message: 'esta alteração exige uma justificativa nova' }],
      });
    }
    if (c?.endsWith('_locked') || c?.endsWith('_transition')) {
      throw new ProblemException(
        'invalidState',
        'O registro não aceita essa mudança na situação atual.',
      );
    }
    throw error;
  }
}

/** Soma dias corridos a uma data (AAAA-MM-DD), sem depender do fuso do servidor. */
export function addDays(date: string, days: number): string {
  const d = new Date(`${date}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
}

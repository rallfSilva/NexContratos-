import { Injectable } from '@nestjs/common';
import type { Transaction } from '@nexmind/database';
import { schema } from '@nexmind/database';
import { and, eq } from '@nexmind/database';
import { ProblemException } from '../../common/problem/problem.exception';

export type SodOutcome = { status: 'ok' } | { status: 'warn'; ruleCode: string };

/**
 * Segregação de funções validada no servidor (PERMISSIONS_MATRIX.md, seção 4). As regras são
 * configuráveis por órgão em `sod_rules`: `block` impede o ato, `warn` só sinaliza.
 *
 * Quem chama informa se o MESMO usuário praticou os dois atos; o serviço aplica a regra do órgão.
 */
@Injectable()
export class SegregationOfDutiesService {
  async evaluate(tx: Transaction, ruleCode: string, sameActor: boolean): Promise<SodOutcome> {
    if (!sameActor) return { status: 'ok' };

    const [rule] = await tx
      .select({ mode: schema.sodRules.mode, enabled: schema.sodRules.enabled })
      .from(schema.sodRules)
      .where(and(eq(schema.sodRules.code, ruleCode), eq(schema.sodRules.enabled, true)));
    if (!rule) return { status: 'ok' };

    if (rule.mode === 'block') {
      throw new ProblemException(
        'segregationOfDuties',
        'A mesma pessoa não pode praticar os dois atos neste registro.',
        { rule: ruleCode },
      );
    }
    return { status: 'warn', ruleCode };
  }

  /** Atalho: quem solicita não aprova, quem registra não atesta, quem atribui não atribui a si. */
  assertDifferentUsers(
    tx: Transaction,
    ruleCode: string,
    actorUserId: string,
    otherUserId: string,
  ): Promise<SodOutcome> {
    return this.evaluate(tx, ruleCode, actorUserId === otherUserId);
  }
}

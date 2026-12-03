import { describe, expect, it } from 'vitest';
import { scheduleDates } from './plan-schedule';

const base = { contractEndsOn: '2027-12-31', endsOn: null, today: '2026-01-01' };

describe('cronograma do plano de fiscalização', () => {
  it('mensal a partir do início, com o dia limitado ao fim do mês', () => {
    expect(
      scheduleDates({ ...base, periodicity: 'mensal', startsOn: '2026-01-31', max: 4 }),
    ).toEqual(['2026-01-31', '2026-02-28', '2026-03-31', '2026-04-30']);
  });

  it('não agenda datas passadas nem além do fim do plano ou do contrato', () => {
    expect(
      scheduleDates({
        periodicity: 'trimestral',
        startsOn: '2025-01-15',
        endsOn: '2026-12-31',
        contractEndsOn: '2026-08-01',
        today: '2026-03-01',
      }),
    ).toEqual(['2026-04-15', '2026-07-15']);
  });

  it('semanal e quinzenal contam dias', () => {
    expect(
      scheduleDates({ ...base, periodicity: 'semanal', startsOn: '2026-12-28', max: 2 }),
    ).toEqual(['2026-12-28', '2027-01-04']);
    expect(
      scheduleDates({ ...base, periodicity: 'quinzenal', startsOn: '2026-02-20', max: 2 }),
    ).toEqual(['2026-02-20', '2026-03-06']);
  });

  it('limita a quantidade agendada de uma vez', () => {
    expect(scheduleDates({ ...base, periodicity: 'semanal', startsOn: '2026-01-05' })).toHaveLength(
      12,
    );
  });

  it('sob demanda não agenda; única agenda uma vez (hoje, se o início já passou)', () => {
    expect(scheduleDates({ ...base, periodicity: 'sob_demanda', startsOn: '2026-01-05' })).toEqual(
      [],
    );
    expect(
      scheduleDates({ ...base, periodicity: 'unica', startsOn: '2025-06-01', today: '2026-05-10' }),
    ).toEqual(['2026-05-10']);
    expect(
      scheduleDates({
        ...base,
        periodicity: 'unica',
        startsOn: '2028-06-01',
      }),
    ).toEqual([]);
  });
});

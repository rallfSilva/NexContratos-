'use server';

import { cents, field, int, submit } from '@/lib/actions';

function planBody(fd: FormData) {
  const gb = field(fd, 'storageGb');
  return {
    name: field(fd, 'name'),
    description: field(fd, 'description'),
    maxUsers: int(fd, 'maxUsers'),
    maxStorageBytes: gb === '' ? null : Math.round(Number(gb.replace(',', '.')) * 1024 ** 3),
    priceCents: cents(fd, 'price'),
    billingPeriod: field(fd, 'billingPeriod'),
    trialDays: int(fd, 'trialDays') ?? 0,
    aiMonthlyLimitCents: cents(fd, 'aiLimit'),
    isActive: field(fd, 'isActive') !== 'false',
    modules: fd.getAll('modules').filter((v): v is string => typeof v === 'string'),
    reason: field(fd, 'reason'),
  };
}

export async function createPlan(fd: FormData): Promise<void> {
  await submit(
    '/planos',
    '/v1/platform/plans',
    { code: field(fd, 'code'), ...planBody(fd) },
    'criado',
  );
}

export async function updatePlan(fd: FormData): Promise<void> {
  const body = planBody(fd);
  // Sem permissão de preço o formulário não mostra os campos: não envia para não apagar.
  const withoutPrices = field(fd, 'pricesVisible') !== 'true';
  const { priceCents, aiMonthlyLimitCents, ...rest } = body;
  await submit(
    '/planos',
    `/v1/platform/plans/${encodeURIComponent(field(fd, 'code'))}`,
    withoutPrices ? rest : { ...rest, priceCents, aiMonthlyLimitCents },
    'atualizado',
    'PATCH',
  );
}

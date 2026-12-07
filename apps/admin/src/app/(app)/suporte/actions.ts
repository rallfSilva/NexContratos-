'use server';

import { field, int, submit } from '@/lib/actions';

export async function requestSupportAccess(fd: FormData): Promise<void> {
  await submit(
    '/suporte',
    '/v1/platform/support-access',
    {
      tenantId: field(fd, 'tenantId'),
      reason: field(fd, 'reason'),
      durationMinutes: int(fd, 'durationMinutes') ?? 60,
    },
    'pedido',
  );
}

export async function revokeSupportAccess(fd: FormData): Promise<void> {
  await submit(
    '/suporte',
    `/v1/platform/support-access/${encodeURIComponent(field(fd, 'id'))}/revoke`,
    {},
    'encerrado',
  );
}

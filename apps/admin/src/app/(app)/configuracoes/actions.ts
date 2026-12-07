'use server';

import { field, submit } from '@/lib/actions';

export async function setMaintenance(fd: FormData): Promise<void> {
  await submit(
    '/configuracoes',
    '/v1/platform/settings/maintenance',
    {
      message: fd.get('clear') === '1' ? '' : field(fd, 'message'),
      level: field(fd, 'level') || 'info',
      reason: field(fd, 'reason'),
    },
    'salvo',
    'PUT',
  );
}

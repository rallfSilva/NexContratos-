'use server';

import { field, submit } from '@/lib/actions';

const BASE = '/equipe';

export async function inviteMember(fd: FormData): Promise<void> {
  await submit(
    BASE,
    '/v1/platform/team',
    {
      email: field(fd, 'email'),
      fullName: field(fd, 'fullName'),
      role: field(fd, 'role'),
      reason: field(fd, 'reason'),
    },
    'convidado',
  );
}

export async function changeRole(fd: FormData): Promise<void> {
  const id = encodeURIComponent(field(fd, 'id'));
  await submit(
    BASE,
    `/v1/platform/team/${id}/role`,
    { role: field(fd, 'role'), reason: field(fd, 'reason') },
    'papel',
  );
}

export async function setActive(fd: FormData): Promise<void> {
  const id = encodeURIComponent(field(fd, 'id'));
  const action = field(fd, 'active') === 'true' ? 'reactivate' : 'deactivate';
  await submit(
    BASE,
    `/v1/platform/team/${id}/${action}`,
    { reason: field(fd, 'reason') },
    action === 'reactivate' ? 'reativado' : 'desativado',
  );
}

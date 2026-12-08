'use server';

import type { PortalMe } from '@nexmind/contracts';
import { redirect } from 'next/navigation';
import { api } from '@/lib/api';
import { auth } from '@/lib/auth';
import { recordSession } from '@/lib/session';

/** Só aceita um órgão em que a pessoa tem conta (a API confere de novo a cada chamada). */
export async function chooseTenant(formData: FormData): Promise<void> {
  const slug = String(formData.get('slug') ?? '');
  const entering = formData.get('entrada') === '1';
  const me = await api<PortalMe>('/v1/portal/me', {}, { noTenant: true });
  if (!me.accounts.some((a) => a.tenantSlug === slug)) redirect('/orgao');
  await auth.setTenant(slug);
  const status = await recordSession(entering ? 'login' : 'tenant_selected');
  if (status === 403) redirect('/acesso-negado?motivo=suspensa');
  redirect('/');
}

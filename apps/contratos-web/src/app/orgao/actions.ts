'use server';

import { redirect } from 'next/navigation';
import { api } from '@/lib/api';
import { auth } from '@/lib/auth';

/** Só aceita um órgão em que o usuário realmente tem vínculo (a API valida de novo a cada chamada). */
export async function chooseTenant(formData: FormData): Promise<void> {
  const slug = String(formData.get('slug') ?? '');
  const { items } = await api<{ items: { slug: string }[] }>(
    '/v1/me/tenants',
    {},
    { noTenant: true },
  );
  if (!items.some((t) => t.slug === slug)) redirect('/orgao');
  await auth.setTenant(slug);
  redirect('/');
}

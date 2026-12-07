'use server';

import { redirect } from 'next/navigation';
import { field, submit } from '@/lib/actions';
import { api, ApiError } from '@/lib/api';

/** Cadastra o cliente e volta para o detalhe; em erro, volta ao formulário com a mensagem. */
export async function createTenant(fd: FormData): Promise<void> {
  let id: string;
  try {
    const res = await api<{ id: string }>('/v1/platform/tenants', {
      method: 'POST',
      body: JSON.stringify({
        name: field(fd, 'name'),
        slug: field(fd, 'slug'),
        sphere: field(fd, 'sphere'),
        organization: {
          name: field(fd, 'orgName') || field(fd, 'name'),
          legalName: field(fd, 'legalName'),
          cnpj: field(fd, 'cnpj'),
          kind: field(fd, 'kind'),
          city: field(fd, 'city') || undefined,
          uf: field(fd, 'uf').toUpperCase() || undefined,
        },
        planCode: field(fd, 'planCode'),
        admin: { email: field(fd, 'adminEmail'), fullName: field(fd, 'adminName') },
        contactName: field(fd, 'contactName'),
        contactEmail: field(fd, 'contactEmail'),
        contactPhone: field(fd, 'contactPhone'),
        contractedOn: field(fd, 'contractedOn'),
        notes: field(fd, 'notes'),
      }),
    });
    id = res.id;
  } catch (error) {
    const message =
      error instanceof ApiError
        ? (error.problem.detail ?? error.problem.title ?? 'Não foi possível cadastrar.')
        : 'Não foi possível cadastrar.';
    redirect(`/clientes/novo?erro=${encodeURIComponent(message)}`);
  }
  redirect(`/clientes/${id}?ok=criado`);
}

export async function updateTenant(fd: FormData): Promise<void> {
  const id = field(fd, 'id');
  await submit(
    `/clientes/${id}`,
    `/v1/platform/tenants/${encodeURIComponent(id)}`,
    {
      contactName: field(fd, 'contactName'),
      contactEmail: field(fd, 'contactEmail'),
      contactPhone: field(fd, 'contactPhone'),
      contractedOn: field(fd, 'contractedOn'),
      usageStartedOn: field(fd, 'usageStartedOn'),
      notes: field(fd, 'notes'),
      reason: field(fd, 'reason'),
    },
    'atualizado',
    'PATCH',
  );
}

export async function changeTenantStatus(fd: FormData): Promise<void> {
  const id = field(fd, 'id');
  await submit(
    `/clientes/${id}`,
    `/v1/platform/tenants/${encodeURIComponent(id)}/status`,
    { status: field(fd, 'status'), reason: field(fd, 'reason') },
    'situacao',
  );
}

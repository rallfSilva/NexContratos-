'use server';

import { redirect } from 'next/navigation';
import { cents, field, int, submit } from '@/lib/actions';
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

// ---------------------------------------------------------------------------
// Assinatura (fase 14, entrega 2)
// ---------------------------------------------------------------------------

const back = (fd: FormData) => `/clientes/${field(fd, 'tenantId')}`;
const sub = (fd: FormData) => `/v1/platform/subscriptions/${encodeURIComponent(field(fd, 'id'))}`;

export async function createSubscription(fd: FormData): Promise<void> {
  await submit(
    back(fd),
    `/v1/platform/tenants/${encodeURIComponent(field(fd, 'tenantId'))}/subscriptions`,
    {
      planCode: field(fd, 'planCode'),
      procurementModality: field(fd, 'procurementModality'),
      processNumber: field(fd, 'processNumber'),
      contractNumber: field(fd, 'contractNumber'),
      pncpUrl: field(fd, 'pncpUrl'),
      signedOn: field(fd, 'signedOn'),
      startsOn: field(fd, 'startsOn'),
      endsOn: field(fd, 'endsOn'),
      contractValueCents: cents(fd, 'contractValue'),
      monthlyValueCents: cents(fd, 'monthlyValue'),
      paymentTermDays: int(fd, 'paymentTermDays') ?? 30,
      notes: field(fd, 'notes'),
      reason: field(fd, 'reason'),
    },
    'contratacao',
  );
}

export async function amendSubscription(fd: FormData): Promise<void> {
  await submit(
    back(fd),
    `${sub(fd)}/amendments`,
    {
      amendmentKind: field(fd, 'amendmentKind'),
      termNumber: field(fd, 'termNumber'),
      signedOn: field(fd, 'signedOn'),
      endsOn: field(fd, 'endsOn') || null,
      contractValueCents: cents(fd, 'contractValue'),
      monthlyValueCents: cents(fd, 'monthlyValue'),
      reason: field(fd, 'reason'),
    },
    'aditivo',
  );
}

export async function changeSubscriptionPlan(fd: FormData): Promise<void> {
  await submit(
    back(fd),
    `${sub(fd)}/change-plan`,
    { planCode: field(fd, 'planCode'), reason: field(fd, 'reason') },
    'plano',
  );
}

export async function applySubscriptionTerms(fd: FormData): Promise<void> {
  await submit(back(fd), `${sub(fd)}/apply-terms`, { reason: field(fd, 'reason') }, 'termos');
}

export async function changeSubscriptionStatus(fd: FormData): Promise<void> {
  await submit(
    back(fd),
    `${sub(fd)}/status`,
    { status: field(fd, 'status'), reason: field(fd, 'reason') },
    'assinatura',
  );
}

export async function recordInvoice(fd: FormData): Promise<void> {
  await submit(
    back(fd),
    `${sub(fd)}/invoices`,
    {
      invoiceNumber: field(fd, 'invoiceNumber'),
      competence: `${field(fd, 'competence')}-01`,
      amountCents: cents(fd, 'amount'),
      issuedOn: field(fd, 'issuedOn'),
      commitmentNumber: field(fd, 'commitmentNumber'),
      paidOn: field(fd, 'paidOn') || null,
    },
    'nota',
  );
}

export async function markInvoicePaid(fd: FormData): Promise<void> {
  await submit(
    back(fd),
    `/v1/platform/invoices/${encodeURIComponent(field(fd, 'invoiceId'))}`,
    { paidOn: field(fd, 'paidOn'), reason: field(fd, 'reason') },
    'pagamento',
    'PATCH',
  );
}

export async function setAddon(fd: FormData): Promise<void> {
  await submit(
    back(fd),
    `/v1/platform/tenants/${encodeURIComponent(field(fd, 'tenantId'))}/addons/${encodeURIComponent(field(fd, 'code'))}`,
    {
      enabled: field(fd, 'enabled') !== 'false',
      validUntil: field(fd, 'validUntil') || null,
      reason: field(fd, 'reason'),
    },
    'adicional',
    'PUT',
  );
}

export async function setLimit(fd: FormData): Promise<void> {
  await submit(
    back(fd),
    `/v1/platform/tenants/${encodeURIComponent(field(fd, 'tenantId'))}/limits/${encodeURIComponent(field(fd, 'code'))}`,
    { value: int(fd, 'value'), reason: field(fd, 'reason') },
    'limite',
    'PUT',
  );
}

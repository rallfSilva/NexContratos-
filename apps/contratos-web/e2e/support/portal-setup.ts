import { expect } from '@playwright/test';

/**
 * Preparação do E2E do portal (fase 13): pela API, com o cliente `dev-cli` do realm de
 * desenvolvimento, o setor de contratos cadastra um contato, convida, concede o acesso e faz uma
 * solicitação; pela Admin API do Keycloak (conta de serviço da API), a senha da pessoa externa é
 * definida, como se ela tivesse seguido o e-mail de ativação.
 */
const KC = process.env.KEYCLOAK_ADMIN_URL ?? 'http://localhost:8080';
const REALM = process.env.KEYCLOAK_REALM ?? 'nexmind';
const API = process.env.E2E_API_URL ?? 'http://localhost:3333';
export const PASSWORD = process.env.DEV_USER_PASSWORD ?? 'Dev-Nexmind-2026!';
const TENANT = 'exemplo-norte';

/**
 * Precisa do portal ligado na API (PORTAL_ENABLED=true, que fora do desenvolvimento exige o
 * antivírus) e da conta de serviço do Keycloak. No CI, a pilha Docker sobe sem o portal.
 */
export const portalSetupAvailable =
  process.env.PORTAL_ENABLED === 'true' && Boolean(process.env.KEYCLOAK_ADMIN_CLIENT_SECRET);

async function userToken(email: string): Promise<string> {
  const res = await fetch(`${KC}/realms/${REALM}/protocol/openid-connect/token`, {
    method: 'POST',
    headers: { 'content-type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({
      grant_type: 'password',
      client_id: 'dev-cli',
      username: email,
      password: PASSWORD,
    }),
  });
  expect(res.ok, `token de ${email}`).toBe(true);
  return ((await res.json()) as { access_token: string }).access_token;
}

async function adminToken(): Promise<string> {
  const res = await fetch(`${KC}/realms/${REALM}/protocol/openid-connect/token`, {
    method: 'POST',
    headers: { 'content-type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({
      grant_type: 'client_credentials',
      client_id: process.env.KEYCLOAK_ADMIN_CLIENT_ID ?? 'nexmind-api-admin',
      client_secret: process.env.KEYCLOAK_ADMIN_CLIENT_SECRET ?? '',
    }),
  });
  expect(res.ok, 'token da conta de serviço do Keycloak').toBe(true);
  return ((await res.json()) as { access_token: string }).access_token;
}

export async function staffApi<T>(email: string, path: string, init: RequestInit = {}): Promise<T> {
  const res = await fetch(`${API}${path}`, {
    ...init,
    headers: {
      authorization: `Bearer ${await userToken(email)}`,
      'x-tenant': TENANT,
      'content-type': 'application/json',
      ...(init.headers ?? {}),
    },
  });
  const body = await res.text();
  expect(res.ok, `${init.method ?? 'GET'} ${path}: ${res.status} ${body}`).toBe(true);
  return (body ? JSON.parse(body) : null) as T;
}

/** Define a senha da pessoa externa e encerra as ações pendentes do convite. */
async function activate(email: string) {
  const headers = {
    authorization: `Bearer ${await adminToken()}`,
    'content-type': 'application/json',
  };
  const base = `${KC}/admin/realms/${REALM}/users`;
  const users = (await (
    await fetch(`${base}?email=${encodeURIComponent(email)}&exact=true`, { headers })
  ).json()) as { id: string }[];
  const id = users[0]!.id;
  await fetch(`${base}/${id}`, {
    method: 'PUT',
    headers,
    body: JSON.stringify({ enabled: true, emailVerified: true, requiredActions: [] }),
  });
  const res = await fetch(`${base}/${id}/reset-password`, {
    method: 'PUT',
    headers,
    body: JSON.stringify({ type: 'password', value: PASSWORD, temporary: false }),
  });
  expect(res.ok, 'senha da pessoa externa').toBe(true);
}

export async function preparePortal(staff = 'contratos@norte.exemplo.invalid') {
  const { items } = await staffApi<{
    items: { id: string; number: string; supplier: { id: string } }[];
  }>(staff, '/v1/contracts?status=active&limit=1');
  const contract = items[0]!;
  const stamp = Date.now();
  const email = `e2e-${stamp}@contratada.exemplo.invalid`;
  const contact = await staffApi<{ id: string }>(
    staff,
    `/v1/suppliers/${contract.supplier.id}/contacts`,
    {
      method: 'POST',
      body: JSON.stringify({ kind: 'preposto', name: 'Pessoa Fictícia E2E', email }),
    },
  );
  const { account } = await staffApi<{ account: { id: string } }>(staff, '/v1/portal-accounts', {
    method: 'POST',
    body: JSON.stringify({ contactId: contact.id }),
  });
  const accountId = account.id;
  await staffApi(staff, `/v1/contracts/${contract.id}/portal-grants`, {
    method: 'POST',
    body: JSON.stringify({
      accountId,
      profile: 'atuacao',
      reason: 'Acesso para o teste de ponta a ponta',
    }),
  });
  await activate(email);
  return { contractId: contract.id, contractNumber: contract.number, email };
}

/** Solicitação à contratada com prazo em 3 dias (depois da primeira entrada dela). */
export async function createRequest(contractId: string, staff = 'contratos@norte.exemplo.invalid') {
  const title = `Certidão trabalhista ${Date.now()}`;
  const due = new Date(Date.now() + 3 * 86_400_000).toISOString().slice(0, 10);
  const request = await staffApi<{ id: string; code: string }>(
    staff,
    `/v1/contracts/${contractId}/contractor-requests`,
    {
      method: 'POST',
      body: JSON.stringify({
        kind: 'documento',
        title,
        description: 'Enviar a certidão negativa de débitos trabalhistas vigente.',
        dueOn: due,
      }),
    },
  );
  return { id: request.id, code: request.code, title };
}

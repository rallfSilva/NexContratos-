import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { DEV_PLATFORM_USERS, devSubject } from '../seed/dev-identity.js';
import { DEV_TENANTS } from '../seed/seed.js';

/**
 * Gera o realm de DESENVOLVIMENTO a partir do realm base: acrescenta os usuários fictícios do
 * seed (mesmo `sub` do banco), a senha de desenvolvimento do .env e o cliente `dev-cli`, que
 * permite obter token por senha em scripts e testes. Nada disso vai para produção, onde o
 * realm base é importado sem usuários.
 */
const root = resolve(dirname(fileURLToPath(import.meta.url)), '../../../..');
const basePath = resolve(root, 'infrastructure/keycloak/realm-nexmind.json');
const outPath = resolve(root, 'infrastructure/keycloak/.generated/realm-nexmind-dev.json');

const password = process.env.DEV_USER_PASSWORD;
if (!password || password.length < 12) {
  console.error('Defina DEV_USER_PASSWORD (mínimo de 12 caracteres) no .env.');
  process.exit(1);
}
if (process.env.NODE_ENV === 'production') {
  console.error('O realm de desenvolvimento não pode ser gerado em produção.');
  process.exit(1);
}

type Person = { email: string; fullName: string; mfa: boolean };
const people = new Map<string, Person>();
for (const tenant of DEV_TENANTS) {
  for (const user of tenant.users) {
    const current = people.get(user.email);
    people.set(user.email, {
      email: user.email,
      fullName: user.fullName,
      mfa: (current?.mfa ?? false) || user.role === 'tenant_admin',
    });
  }
}
for (const user of DEV_PLATFORM_USERS) {
  people.set(user.email, {
    email: user.email,
    fullName: user.fullName,
    mfa: user.role === 'platform_superadmin',
  });
}

const realm = JSON.parse(readFileSync(basePath, 'utf8')) as Record<string, unknown> & {
  clients: Record<string, unknown>[];
};

realm.users = [...people.values()].map((p) => {
  const [firstName, ...rest] = p.fullName.replace('[FICTÍCIO] ', '').split(' ');
  return {
    id: devSubject(p.email),
    username: p.email,
    email: p.email,
    emailVerified: true,
    enabled: true,
    firstName,
    lastName: rest.join(' '),
    credentials: [{ type: 'password', value: password, temporary: false }],
    // Administradores têm TOTP obrigatório, como em produção (ADR-003).
    realmRoles: p.mfa ? ['mfa-required'] : [],
  };
});

realm.clients = [
  ...realm.clients,
  {
    clientId: 'dev-cli',
    name: 'Cliente de desenvolvimento (senha direta, só para scripts e testes)',
    enabled: true,
    publicClient: true,
    protocol: 'openid-connect',
    standardFlowEnabled: false,
    directAccessGrantsEnabled: true,
    defaultClientScopes: ['web-origins', 'acr', 'profile', 'roles', 'email', 'basic'],
    protocolMappers: [
      {
        name: 'api-audience',
        protocol: 'openid-connect',
        protocolMapper: 'oidc-audience-mapper',
        config: {
          'included.client.audience': 'api',
          'id.token.claim': 'false',
          'access.token.claim': 'true',
          'introspection.token.claim': 'true',
        },
      },
    ],
  },
];

// Conta de serviço da API para convites (Keycloak Admin API). Em produção o cliente é criado
// pelo time de operação com segredo do cofre; aqui o segredo vem do .env.
const adminSecret = process.env.KEYCLOAK_ADMIN_CLIENT_SECRET;
if (adminSecret) {
  realm.clients.push({
    clientId: 'nexmind-api-admin',
    name: 'API NexMind (conta de serviço para convites)',
    enabled: true,
    publicClient: false,
    secret: adminSecret,
    serviceAccountsEnabled: true,
    standardFlowEnabled: false,
    directAccessGrantsEnabled: false,
    protocol: 'openid-connect',
  });
  (realm.users as Record<string, unknown>[]).push({
    username: 'service-account-nexmind-api-admin',
    enabled: true,
    serviceAccountClientId: 'nexmind-api-admin',
    clientRoles: {
      'realm-management': ['view-users', 'query-users', 'manage-users', 'view-realm'],
    },
  });
}

mkdirSync(dirname(outPath), { recursive: true });
writeFileSync(outPath, `${JSON.stringify(realm, null, 2)}\n`);
console.warn(`Realm de desenvolvimento gerado com ${people.size} usuários fictícios.`);

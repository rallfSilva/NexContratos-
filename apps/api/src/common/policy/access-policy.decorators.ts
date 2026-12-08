import type { PlatformPermissionCode } from '@nexmind/contracts';
import { applyDecorators, SetMetadata } from '@nestjs/common';

export const IS_PUBLIC = 'nexmind:public';
export const NO_TENANT = 'nexmind:no-tenant';
export const ANY_MEMBER = 'nexmind:any-member';
export const REQUIRED_PERMISSIONS = 'nexmind:permissions';
export const REQUIRED_MODULE = 'nexmind:module';
export const IS_PLATFORM = 'nexmind:platform';
export const ALLOW_READ_ONLY_TENANT = 'nexmind:allow-read-only-tenant';
export const PLATFORM_PERMISSIONS_KEY = 'nexmind:platform-permissions';
export const IS_PORTAL = 'nexmind:portal';
export const PORTAL_WITHOUT_TENANT = 'nexmind:portal-without-tenant';

/** Rota sem autenticação (ex.: health checks). */
export const Public = () => SetMetadata(IS_PUBLIC, true);

/** Exige login, mas não escolha de órgão (ex.: listar os órgãos do usuário). */
export const NoTenant = () => SetMetadata(NO_TENANT, true);

/** Exige vínculo ativo com o órgão, sem permissão específica (ex.: "quem sou eu"). */
export const AnyMember = () => SetMetadata(ANY_MEMBER, true);

/**
 * Exige TODAS as permissões listadas (formato modulo:recurso:acao). Rotas sem nenhuma política
 * (`@Public`, `@NoTenant`, `@AnyMember` ou `@RequirePermission`) são negadas: segurança por padrão.
 */
export const RequirePermission = (...codes: string[]) => SetMetadata(REQUIRED_PERMISSIONS, codes);

/** Exige que o módulo esteja ativo no plano do órgão (ex.: contracts.inspection). */
export const RequireModule = (moduleCode: string) => SetMetadata(REQUIRED_MODULE, moduleCode);

/**
 * Rota do Painel NexMind: identidade separada (equipe da plataforma, `core.platform_users`), sem
 * órgão. Usuários dos clientes não passam; a equipe NexMind não entra nas rotas dos clientes.
 */
export const Platform = () =>
  applyDecorators(SetMetadata(IS_PLATFORM, true), SetMetadata(NO_TENANT, true));

/**
 * Permissões da equipe NexMind exigidas por uma rota `@Platform()` (todas). Na classe vale como
 * padrão; no método, substitui. Sem nenhuma declaração, a rota é negada. `@PlatformPermission()`
 * vazio libera para qualquer membro ativo da equipe (ex.: "quem sou eu").
 */
export const PlatformPermission = (...codes: PlatformPermissionCode[]) =>
  SetMetadata(PLATFORM_PERMISSIONS_KEY, codes);

/**
 * Rota que não grava dados de negócio, mas usa POST/PATCH (ex.: prévia, simulação, exportação,
 * marcar notificação como lida). Continua liberada para órgão suspenso, que é somente leitura.
 */
export const AllowWhenReadOnly = () => SetMetadata(ALLOW_READ_ONLY_TENANT, true);

/**
 * Rota do Portal do Contratado (`/v1/portal/*`, fase 13): identidade externa separada
 * (`contracts.portal_accounts`), só com token do cliente do portal. O servidor do órgão recebe 403
 * aqui, e a pessoa externa recebe 403 em todas as outras rotas. Com `tenant: false`, a rota não
 * exige escolha de órgão (ex.: listar as contas da pessoa).
 */
export const Portal = (opts: { tenant?: boolean } = {}) =>
  applyDecorators(
    SetMetadata(IS_PORTAL, true),
    SetMetadata(NO_TENANT, true),
    SetMetadata(PORTAL_WITHOUT_TENANT, opts.tenant === false),
  );

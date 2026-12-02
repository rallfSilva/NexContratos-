import { SetMetadata } from '@nestjs/common';

export const IS_PUBLIC = 'nexmind:public';
export const NO_TENANT = 'nexmind:no-tenant';
export const ANY_MEMBER = 'nexmind:any-member';
export const REQUIRED_PERMISSIONS = 'nexmind:permissions';
export const REQUIRED_MODULE = 'nexmind:module';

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

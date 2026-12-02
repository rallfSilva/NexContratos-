# Autenticação, autorização e módulos por plano

> Implementado na Etapa C. Decisão em [ADR-003](../decisions/ADR-003-AUTH-KEYCLOAK.md); matriz em [PERMISSIONS_MATRIX.md](PERMISSIONS_MATRIX.md); isolamento em [MULTI_TENANCY.md](MULTI_TENANCY.md).

## Cadeia de proteção de cada requisição

Guards globais, nesta ordem (`apps/api/src/core/core.module.ts`):

1. **AuthGuard**: valida o access token do Keycloak (assinatura via JWKS em cache, emissor, audiência `api`, validade). Só algoritmos assimétricos; HS\* e `none` são recusados.
2. **TenancyGuard**: resolve o `sub` em usuário e vínculos ativos (`core.resolve_identity`). O cabeçalho `X-Tenant` (slug) é só uma preferência entre os vínculos do próprio usuário. Com mais de um vínculo e sem o cabeçalho, a API responde 409 com a lista de órgãos.
3. **ModuleGuard** (`@RequireModule('contracts.inspection')`): bloqueia módulo fora do plano, desativado, vencido ou de cliente suspenso (`core.module_enabled`).
4. **PermissionGuard** (`@RequirePermission('modulo:recurso:acao')`): confere a permissão do vínculo e calcula o escopo (órgão inteiro, entidade/CNPJ ou unidades com subunidades).

Rota sem política (`@Public`, `@NoTenant`, `@AnyMember` ou `@RequirePermission`) é **negada por padrão**. Erros saem em RFC 7807 (`application/problem+json`) com tipo estável `urn:nexmind:problem:<codigo>`.

## Rotas desta etapa

| Rota                 | Política         | Retorno                                      |
| -------------------- | ---------------- | -------------------------------------------- |
| `GET /v1/health/*`   | pública          | liveness e readiness                         |
| `GET /v1/me/tenants` | login, sem órgão | órgãos em que o usuário tem vínculo          |
| `GET /v1/me`         | vínculo ativo    | usuário, órgão, permissões e módulos ativos  |
| `GET /v1/roles`      | `core:role:read` | perfis do órgão com a contagem de permissões |

## MFA

Fluxo de navegador `nexmind-browser`: usuário e senha, depois OTP **somente** para quem tem o papel de realm `mfa-required`. No desenvolvimento, administradores do órgão e da plataforma recebem o papel; os demais não. Verificado no Keycloak real: o administrador é levado a configurar o autenticador e o fiscal entra direto.

## Desenvolvimento

- `pnpm dev:up` gera o realm de desenvolvimento (`infrastructure/keycloak/.generated`, fora do Git) a partir do seed, com `sub` determinístico por e-mail, e sobe a infraestrutura. Exige `DEV_USER_PASSWORD` com 12+ caracteres.
- O cliente `dev-cli` (password grant) existe só nesse realm gerado, para testes e `curl`. Nunca vai para produção.
- Testes: `apps/api/src/core/core.integration.test.ts` sobe PostgreSQL real (Testcontainers) e cobre falhas de token, escolha de órgão, módulo por plano, permissão e escopo por unidade, negação por padrão e segregação de funções.

## Painel NexMind (equipe da plataforma)

- Identidade **separada**: `core.platform_users` (papéis `platform_superadmin`, `platform_support`, `platform_billing`), nunca `core.users`. O decorator `@Platform()` marca as rotas `/v1/platform/*`; o `PlatformGuard` confere o `sub` do token contra a equipe ativa.
- Quem é de um órgão cliente recebe 403 nessas rotas; quem é da equipe NexMind recebe 403 (`identity-unknown`) nas rotas dos clientes.
- Banco: conexão própria com o papel `nexmind_platform` (`DATABASE_PLATFORM_URL`), que lê clientes, assinaturas, módulos, limites e uso, e **não tem permissão** nas tabelas de negócio (testado no banco).
- Nesta fase o painel é **somente leitura**: `GET /v1/platform/{me,summary,tenants,tenants/:id,plans}`. Suspender cliente, trocar plano e acesso de suporte exigem trilha de auditoria própria da plataforma e ficam para a próxima etapa.

## Convites e ativação de contas (fase 03)

1. O administrador convida por `POST /v1/users/invite` (exige `core:user:invite` e `core:role:assign`), já com lotação e perfis com escopo.
2. Com a conta de serviço configurada (`KEYCLOAK_ADMIN_*`), a API procura a conta pelo e-mail no Keycloak e, se não existir, cria sem senha. Depois de gravar o vínculo (`invited`), pede ao Keycloak o e-mail com as ações `VERIFY_EMAIL` e `UPDATE_PASSWORD`. Nenhuma senha passa pela API.
3. No primeiro login, `core.accept_invitations` ativa os vínculos pendentes da pessoa. Sem conta ligada, a ligação é feita pelo e-mail, mas só quando o token traz `email_verified: true`.
4. A identidade (`core.users`) é global: a mesma pessoa pode ter vínculos em órgãos diferentes, e cada órgão só enxerga o próprio vínculo. A busca ou criação da identidade passa pela função `core.invite_identity`, que exige contexto de órgão e devolve só o id.
5. Sem a conta de serviço, o convite grava o vínculo e responde `delivery: not_configured`; a pessoa ativa ao entrar com o e-mail confirmado.

Proteções no servidor: ninguém atribui perfil a si mesmo (regra `role_assign_self`), ninguém muda a própria situação, o órgão mantém ao menos um administrador institucional ativo e o perfil de administrador não perde `core:role:manage`, `core:role:assign`, `core:role:read` e `core:user:read`. CPF e dados bancários são cifrados com AES-256-GCM (`DATA_ENCRYPTION_KEY`); o CPF completo só aparece com `core:user:read_sensitive`.

No desenvolvimento, `pnpm dev:realm` cria o cliente `nexmind-api-admin` (conta de serviço) quando `KEYCLOAK_ADMIN_CLIENT_SECRET` está no `.env`; os e-mails chegam no Mailpit (http://localhost:8025).

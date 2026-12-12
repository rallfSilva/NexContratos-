# Autenticação, autorização e módulos por plano

> Implementado na Etapa C. Decisão em [ADR-003](../decisions/ADR-003-AUTH-KEYCLOAK.md); matriz em [PERMISSIONS_MATRIX.md](PERMISSIONS_MATRIX.md); isolamento em [MULTI_TENANCY.md](MULTI_TENANCY.md).

## Cadeia de proteção de cada requisição

Guards globais, nesta ordem (`apps/api/src/core/core.module.ts`):

1. **AuthGuard**: valida o access token do Keycloak (assinatura via JWKS em cache, emissor, audiência `api`, validade). Só algoritmos assimétricos; HS\* e `none` são recusados.
   - **RateLimitGuard** (`@RateLimit('portal')`, fase 13): limite de requisições por IP e por conta (`sub`), em janela fixa no Redis, compartilhado entre as instâncias. Rota sem o decorator não conta nada. Acima do limite, 429 `rate-limited` com `Retry-After`. Se o Redis cair, a requisição passa e o erro vai para o log. Detalhes na seção "Limite de requisições".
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

- Identidade **separada**: `core.platform_users` (papéis `platform_superadmin`, `platform_operations`, `platform_commercial`, `platform_support`), nunca `core.users`. O decorator `@Platform()` marca as rotas `/v1/platform/*`; o `PlatformGuard` confere o `sub` do token contra a equipe ativa e as permissões declaradas com `@PlatformPermission(...)` (ver `PERMISSIONS_MATRIX.md`, seção 5).
- **Segundo fator obrigatório (fase 14)**: o guard recusa token sem `otp` na claim `amr` (`mfa-required`). O realm emite `amr` no cliente `admin` pelo mapeador `oidc-amr-mapper`, com as referências `pwd` (senha) e `otp` (TOTP) configuradas nas execuções do fluxo `nexmind-browser`. Ligado por padrão em produção; `PLATFORM_MFA_REQUIRED=false` desliga (desenvolvimento e E2E). Quem é convidado para a equipe recebe o papel de realm `mfa-required`.
- **Limite de requisições**: `PLATFORM_RATE_LIMIT_PER_MINUTE` (padrão 300) por membro, em memória de cada instância da API.
- Quem é de um órgão cliente recebe 403 nessas rotas; quem é da equipe NexMind recebe 403 (`identity-unknown`) nas rotas dos clientes.
- Banco: conexão própria com o papel `nexmind_platform` (`DATABASE_PLATFORM_URL`), que lê clientes, assinaturas, módulos, limites e uso, e **não tem permissão** nas tabelas de negócio (testado no banco).
- Trilha própria (fase 14): `core.platform_audit_logs`, encadeada por hash e só de inserção, gravada pela função `core.platform_audit_record` na mesma transação da mudança. Consulta em `GET /v1/platform/audit` e conferência em `GET /v1/platform/audit/verify`.
- Equipe: `GET/POST /v1/platform/team`, `POST /:id/role`, `POST /:id/deactivate`, `POST /:id/reactivate`, sempre com motivo. Ninguém desativa a si mesmo, e a equipe nunca fica sem superadmin ativo.

## Limite de requisições (fase 13, entrega 0)

`apps/api/src/core/rate-limit/`. Políticas em `rate-limit.policies.ts`:

| Política        | Uso                                                   | Por IP                                      | Por conta                                |
| --------------- | ----------------------------------------------------- | ------------------------------------------- | ---------------------------------------- |
| `portal`        | Rotas `/v1/portal/*` do Portal do Contratado          | `PORTAL_RATE_LIMIT_IP_PER_MINUTE` (300/min) | `PORTAL_RATE_LIMIT_PER_MINUTE` (120/min) |
| `portal-upload` | Envio de arquivo pela contratada (soma-se a `portal`) | `PORTAL_UPLOAD_IP_LIMIT_PER_HOUR` (120/h)   | `PORTAL_UPLOAD_LIMIT_PER_HOUR` (30/h)    |

- O IP e a conta entram na chave do Redis como hash SHA-256 (`nexmind:rl:<política>:<dimensão>:<hash>`), sem dado pessoal em claro. A chave expira com a janela.
- Atrás de balanceador, configure `API_TRUST_PROXY` (ex.: `1` para um salto). Sem isso, todos os acessos parecem vir do IP do balanceador e o limite por IP vira um limite global.
- A tentativa de senha no login do portal é protegida pela detecção de força bruta do Keycloak (realm `nexmind`); a API limita o que vem depois do login.
- O Painel NexMind continua com o limite em memória (`PLATFORM_RATE_LIMIT_PER_MINUTE`).

## Portal do Contratado (fase 13)

- **Cliente próprio** `portal-contratado` no realm `nexmind` (PKCE, audiência `api`) e papel de realm `external`. O convite acrescenta `external` e `mfa-required` à conta e manda o e-mail com `VERIFY_EMAIL`, `UPDATE_PASSWORD` e `CONFIGURE_TOTP`. Quem já tem conta no Keycloak (ex.: contratada de outro órgão) não recebe novo e-mail de ativação.
- **Separação por token:** o `TenancyGuard` recusa (403, com `access_denied` no log) qualquer token com `azp = PORTAL_CLIENT_ID` nas rotas internas e no Painel NexMind. As rotas `@Portal()` (`/v1/portal/*`) só aceitam esse cliente; o servidor recebe 403.
- **PortalGuard** (depois dos guards do Core): exige `otp` no `amr` (`PORTAL_MFA_REQUIRED`, padrão ligado em produção), resolve as contas do `sub`, escolhe o órgão pelo `X-Tenant`, barra conta suspensa (403 `user-blocked`), exige o módulo `contracts.supplier_portal` ativo e, no primeiro acesso, ativa a conta convidada. Com `PORTAL_ENABLED=false`, as rotas do portal respondem 503.
- **Conta de serviço:** além de `view-users`, `query-users` e `manage-users`, precisa de `view-realm` (cliente `realm-management`) para ler os papéis `external` e `mfa-required` antes de atribuí-los. Sem ele, o convite responde 503. O gerador do realm de desenvolvimento já inclui; num realm existente, veja `docs/operations/PORTAL_DEPLOY.md`.
- **Primeiro acesso:** o papel `mfa-required` faz o Keycloak pedir o cadastro do autenticador (`CONFIGURE_TOTP`) antes de devolver a pessoa ao portal. O E2E `portal.spec.ts` passa por esse cadastro com um código TOTP calculado a partir do segredo.
- **Convite sem conta de serviço do Keycloak:** 503, e nada é gravado. Servidor do órgão não vira conta externa no mesmo órgão (422).
- **Suspender e revogar** barram a conta na próxima requisição e encerram as sessões no Keycloak (`POST /users/{id}/logout`). Sem conta de serviço, a resposta traz `sessionsEnded: false`; o bloqueio na API vale do mesmo jeito.
- **Logs de acesso:** `POST /v1/portal/session` registra a entrada (`login`) ou a troca de órgão (`tenant_selected`); acesso negado fica como `access_denied` com conta, rota e recurso.

## Convites e ativação de contas (fase 03)

1. O administrador convida por `POST /v1/users/invite` (exige `core:user:invite` e `core:role:assign`), já com lotação e perfis com escopo.
2. Com a conta de serviço configurada (`KEYCLOAK_ADMIN_*`), a API procura a conta pelo e-mail no Keycloak e, se não existir, cria sem senha. Depois de gravar o vínculo (`invited`), pede ao Keycloak o e-mail com as ações `VERIFY_EMAIL` e `UPDATE_PASSWORD`. Nenhuma senha passa pela API.
3. No primeiro login, `core.accept_invitations` ativa os vínculos pendentes da pessoa. Sem conta ligada, a ligação é feita pelo e-mail, mas só quando o token traz `email_verified: true`.
4. A identidade (`core.users`) é global: a mesma pessoa pode ter vínculos em órgãos diferentes, e cada órgão só enxerga o próprio vínculo. A busca ou criação da identidade passa pela função `core.invite_identity`, que exige contexto de órgão e devolve só o id.
5. Sem a conta de serviço, o convite grava o vínculo e responde `delivery: not_configured`; a pessoa ativa ao entrar com o e-mail confirmado.

Proteções no servidor: ninguém atribui perfil a si mesmo (regra `role_assign_self`), ninguém muda a própria situação, o órgão mantém ao menos um administrador institucional ativo e o perfil de administrador não perde `core:role:manage`, `core:role:assign`, `core:role:read` e `core:user:read`. CPF e dados bancários são cifrados com AES-256-GCM (`DATA_ENCRYPTION_KEY`); o CPF completo só aparece com `core:user:read_sensitive`.

No desenvolvimento, `pnpm dev:realm` cria o cliente `nexmind-api-admin` (conta de serviço) quando `KEYCLOAK_ADMIN_CLIENT_SECRET` está no `.env`; os e-mails chegam no Mailpit (http://localhost:8025).

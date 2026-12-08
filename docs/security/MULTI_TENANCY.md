# Multi-tenancy e isolamento entre clientes

> Implementado na Etapa B. Decisão em [ADR-002](../decisions/ADR-002-MULTI-TENANCY-RLS.md); modelo em [DATABASE_MODEL.md](../database/DATABASE_MODEL.md).

## Vocabulário

| Termo                             | No banco                    | Exemplo                                                     |
| --------------------------------- | --------------------------- | ----------------------------------------------------------- |
| Cliente (tenant)                  | `core.tenants`              | Prefeitura de Exemplo do Norte                              |
| Entidade contratante (CNPJ)       | `core.organizations`        | Prefeitura (administração direta), Fundo Municipal de Saúde |
| Unidade organizacional            | `core.organizational_units` | Secretaria de Educação, UBS Centro                          |
| Vínculo do servidor com o cliente | `core.memberships`          | Ana, administradora, ativa                                  |
| Perfil atribuído, com escopo      | `core.user_roles`           | Gestora, restrita ao Fundo de Saúde                         |

O isolamento **entre clientes** é garantido pelo banco (RLS). O isolamento **entre entidades e unidades do mesmo cliente** (o gestor da Saúde não vê contratos da Educação) é feito pelo escopo dos perfis, no serviço, a partir da Etapa C.

## Camadas de proteção

1. **Papéis do banco** (`infrastructure/postgres/init`): `nexmind_owner` (migrações), `nexmind_app` (API e worker), `nexmind_platform` (Painel NexMind), `nexmind_readonly`. Nenhum é superusuário nem tem `BYPASSRLS`.
2. **RLS forçado** (`migrations/0001_rls_grants_and_functions.sql`): toda tabela com `tenant_id` recebe `ENABLE` + `FORCE ROW LEVEL SECURITY` e a política `tenant_isolation` (`tenant_id = core.current_tenant_id()` em leitura e escrita). Tabelas novas devem chamar `select core.apply_tenant_rls('schema.tabela')` na migração; um teste falha se alguma tabela com `tenant_id` ficar sem RLS.
3. **Contexto por transação**: `withTenantContext(db, { tenantId, userId, correlationId }, fn)` abre a transação e define `app.tenant_id`, `app.user_id` e `app.correlation_id` com `set_config(..., true)` (equivalente a `SET LOCAL`). O valor some no `COMMIT` ou `ROLLBACK`.
4. **Sem contexto, nada aparece**: `core.current_tenant_id()` devolve `NULL` e a comparação nunca é verdadeira.
5. **Chaves estrangeiras compostas** `(tenant_id, id)`: mesmo um superusuário não consegue ligar uma unidade de um cliente a uma entidade de outro.
6. **Privilégios por papel**: a aplicação não cria clientes, não altera catálogos (planos, módulos, permissões), não acessa `platform_users` e não altera nem apaga a trilha de auditoria (que também tem trigger de bloqueio, válido até para o dono).
7. **Painel NexMind**: o papel de plataforma vê clientes, assinaturas, módulos e limites, mas **não tem permissão** nas tabelas de negócio.

## Casos especiais

| Tabela                                            | Regra                                                                                                                                                    |
| ------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `core.tenants`                                    | A aplicação vê e edita só o próprio cliente; o papel de plataforma vê todos.                                                                             |
| `core.users` (identidade global, sem `tenant_id`) | Visível para o próprio usuário (`app.user_id`) e para quem tem vínculo no mesmo cliente.                                                                 |
| `core.access_logs`                                | Login antes da escolha do cliente grava `tenant_id` nulo; leitura só no contexto do cliente.                                                             |
| Login                                             | `core.resolve_identity(subject)` (SECURITY DEFINER) devolve só os vínculos ativos do `sub` autenticado, antes de existir contexto.                       |
| Módulos por plano                                 | `core.module_enabled('contracts.inspection')` considera o plano, a validade e a situação do cliente. A API usará essa função no `ModuleGuard` (Etapa C). |

## Regras para quem desenvolve

- Toda consulta institucional passa por `withTenantContext`. Nunca conecte a API como `nexmind_owner` ou superusuário.
- O `tenantId` vem da membership validada do usuário autenticado, nunca do corpo da requisição.
- Tabela nova com `tenant_id`: inclua `unique (tenant_id, id)`, FKs compostas para outras tabelas do cliente e `core.apply_tenant_rls(...)` na migração.
- Mudou o schema Drizzle? Rode `pnpm --filter @nexmind/database db:generate`. O CI falha se o schema e as migrações divergirem.

## Testes que comprovam (packages/database/test/rls-isolation.test.ts)

| #   | Cenário                                                                                                                                     | Situação |
| --- | ------------------------------------------------------------------------------------------------------------------------------------------- | -------- |
| 1   | Cliente consulta os próprios dados                                                                                                          | ✓        |
| 2   | Cliente não lê, não altera e não grava dados de outro                                                                                       | ✓        |
| 3   | Sem contexto, nenhuma das tabelas com `tenant_id` devolve linhas                                                                            | ✓        |
| 4   | Relações entre clientes são rejeitadas (inclusive para superusuário)                                                                        | ✓        |
| 5   | Contexto não vaza após COMMIT, ROLLBACK nem em 20 transações concorrentes                                                                   | ✓        |
| 6   | Módulo fora do plano, desativado ou de cliente suspenso fica bloqueado                                                                      | ✓        |
| +   | Estrutura: RLS forçado em todas as tabelas, papéis sem BYPASSRLS, trilha imutável, plataforma sem dados de negócio, resolução de identidade | ✓        |

Os testes sobem um PostgreSQL 18 real com Testcontainers, rodam o mesmo script de inicialização do Docker Compose, aplicam as migrações e populam os dados fictícios com os papéis reais.

## Situação do cliente (fase 14)

| Situação         | Usuários do órgão                                | Rotinas do worker |
| ---------------- | ------------------------------------------------ | ----------------- |
| `implementation` | entram e configuram                              | rodam             |
| `trial`          | uso normal                                       | rodam             |
| `active`         | uso normal                                       | rodam             |
| `suspended`      | entram e **consultam**; toda gravação recebe 423 | não rodam         |
| `terminated`     | não entram                                       | não rodam         |

- Só a equipe NexMind muda a situação (`POST /v1/platform/tenants/:id/status`, com motivo). O papel da aplicação perdeu o `UPDATE` em `core.tenants`: o órgão não altera a própria situação.
- O bloqueio de gravação fica no `TenancyGuard` (métodos diferentes de GET/HEAD/OPTIONS). Rotas que usam POST sem gravar dados de negócio (prévias, simulações, exportações, marcar notificação como lida) levam `@AllowWhenReadOnly()`.
- `contracts.alert_tenants()` só devolve órgãos que podem gravar, então alertas, envios ao PNCP, indexação da IA e relatórios agendados param no órgão suspenso.
- Suspender ou encerrar **nunca** apaga dados. Retenção e eliminação ficam fora da fase 14.
- Provisionamento: o papel de plataforma grava o cliente, a assinatura e os módulos. A estrutura do órgão (entidade principal, perfis, catálogos e o convite do administrador) é gravada pelo papel da aplicação, no contexto RLS do novo órgão, com a mesma rotina do seed (`createTenantStructure`). Se essa segunda parte falha, a primeira é desfeita.

## Acesso de suporte (fase 14)

O suporte NexMind só lê dados de um órgão com aprovação do administrador do órgão, e pelo contexto RLS desse órgão, nunca pelo papel `nexmind_platform`. A transação usa a participação sentinela `SUPPORT_MEMBERSHIP_ID` (uuid nulo), toda escrita recebe 423 e cada requisição fica em `core.access_logs`. Ver `docs/security/SUPPORT_ACCESS.md`.

## Pessoa externa do Portal do Contratado (fase 13)

A contratada nunca é `core.users` nem `core.memberships`. A conta externa (`contracts.portal_accounts`) é de um órgão e de um contato de fornecedor; a mesma pessoa pode ter contas em órgãos diferentes e escolhe o órgão pelo `X-Tenant`, só entre as próprias contas (`contracts.portal_resolve_accounts`, SECURITY DEFINER). A requisição roda no contexto RLS do órgão com a participação sentinela `PORTAL_MEMBERSHIP_ID`, então nenhuma permissão interna vale. Cada contrato só aparece com concessão em vigor e passa por `contracts.portal_can_access` (conta ativa, concessão não revogada e dentro da validade, contrato do mesmo fornecedor, não rascunho nem cancelado, e até `contracts.portal_days_after_end` dias depois do fim da vigência, padrão 90). Inexistente e não concedido dão o mesmo 404. O teste `portal.integration.test.ts` percorre todas as rotas declaradas: o token do portal recebe 403 em todas as internas e o do servidor recebe 403 em todas as do portal.

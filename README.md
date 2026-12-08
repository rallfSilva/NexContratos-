<p align="center">
  <img src="docs/brand/nexmind-logo.svg" alt="NexMind – Soluções em Tecnologia" width="360">
</p>

# NexMind · monorepo da suíte GovTech

Monorepo único dos produtos da **NexMind – Soluções em Tecnologia** para a Administração Pública brasileira. O primeiro produto é o **NexContratos**, gestão inteligente de contratos públicos (Lei 14.133/2021), que também constrói o **NexMind Core** compartilhado pelos demais produtos.

**Stack única da suíte:** PostgreSQL (RLS) · NestJS · Next.js · TypeScript · Keycloak · Drizzle · pnpm + Turborepo ([ADR-000](docs/decisions/ADR-000-STACK-UNICA-NEXMIND.md)).

## Situação atual

> **Fase 01, fundação concluída (etapas A a F):** monorepo, banco com RLS, Keycloak e RBAC, auditoria encadeada, worker, frontend premium, Painel NexMind e CI com E2E.
> Resumo completo e pendências: [relatório da fundação](docs/reports/FOUNDATION_REPORT.md).
> Próxima: módulos de negócio da fase 01 (cadastros base, contratos e designações) sobre esta fundação.

## Como executar

Pré-requisitos: Node.js 22.12+ (recomendado 24, ver `.nvmrc`), pnpm 10 (via `corepack enable`) e Docker com Compose v2+.

```bash
corepack enable
pnpm install
cp .env.example .env        # senhas de exemplo, só para uso local
pnpm dev:up                 # gera o realm de dev, sobe PostgreSQL, Redis, Keycloak, S3, Mailpit e OpenTelemetry
pnpm db:migrate             # cria schemas, tabelas, RLS e privilégios (como nexmind_owner)
pnpm db:seed                # dados FICTÍCIOS: 2 prefeituras, 11 perfis, usuários por perfil, 3 planos
pnpm dev                    # API, worker, NexContratos e Painel NexMind em modo desenvolvimento
```

| Serviço                    | Endereço                                       |
| -------------------------- | ---------------------------------------------- |
| NexContratos               | http://localhost:3000                          |
| Painel NexMind             | http://localhost:3001                          |
| API (saúde)                | http://localhost:3333/v1/health/ready          |
| API (documentação OpenAPI) | http://localhost:3333/docs                     |
| Worker (saúde)             | http://localhost:3334/health                   |
| Keycloak (realm `nexmind`) | http://localhost:8080                          |
| Mailpit (e-mails de teste) | http://localhost:8025                          |
| S3 de desenvolvimento      | http://localhost:9000 (bucket `nexmind-files`) |

Outros comandos:

| Comando                                                                                                       | O que faz                                                    |
| ------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------ |
| `pnpm build`                                                                                                  | Compila todos os pacotes e apps                              |
| `pnpm lint` / `pnpm typecheck`                                                                                | ESLint (com regras de fronteira da API) e TypeScript estrito |
| `pnpm test`                                                                                                   | Testes unitários (Vitest)                                    |
| `pnpm format`                                                                                                 | Prettier                                                     |
| `pnpm dev:down` / `pnpm dev:reset`                                                                            | Para o ambiente / para e apaga os volumes                    |
| `docker compose -f infrastructure/docker/compose.dev.yml --env-file .env --profile apps up -d --build --wait` | Roda os apps nas imagens de produção                         |

**E2E (Playwright):** com a pilha no ar (`pnpm dev:up`, `pnpm db:migrate && pnpm db:seed`, `pnpm dev`), rode `pnpm --filter @nexmind/contratos-web e2e` e `pnpm --filter @nexmind/admin e2e`. Os testes dos pacotes `database` e `api` e do `worker` sobem um PostgreSQL real com Testcontainers (precisa do Docker).

**Usuários de desenvolvimento** (todos fictícios, senha em `DEV_USER_PASSWORD` do `.env`): `prefeito@norte.exemplo.invalid`, `fiscal.tecnico@norte.exemplo.invalid`, `consulta@norte.exemplo.invalid` (dois órgãos), `admin@norte.exemplo.invalid` (pede MFA), `suporte@nexmind.invalid` e `plataforma@nexmind.invalid` (Painel NexMind).

## Estrutura

```text
apps/        api (NestJS) · worker (BullMQ) · contratos-web (Next.js) · admin (Next.js) · portal-web (Next.js)
packages/    config · shared · contracts · ui · database · web-auth
infrastructure/  docker · postgres · keycloak · seaweedfs · monitoring
docs/        arquitetura, banco, segurança, produto, decisões e marca
```

## Documentação

| Documento                                                   | Conteúdo                                                                                      |
| ----------------------------------------------------------- | --------------------------------------------------------------------------------------------- |
| [Arquitetura](docs/architecture/ARCHITECTURE.md)            | Análise do ambiente, diagrama SaaS, decisões, estrutura de diretórios, plano das etapas A a F |
| [Modelo de dados](docs/database/DATABASE_MODEL.md)          | Diagrama ER do schema `core`, convenções, políticas RLS, cadeia de hashes da auditoria        |
| [Multi-tenancy](docs/security/MULTI_TENANCY.md)             | Como o isolamento entre clientes funciona e é testado                                         |
| [Autenticação e acesso](docs/security/AUTHENTICATION.md)    | Guards, escopo por unidade, módulos por plano, MFA                                            |
| [Auditoria e worker](docs/security/AUDIT.md)                | Cadeia de hashes, logs de acesso, outbox e envio de e-mail                                    |
| [Frontend](docs/product/FRONTEND.md)                        | Design system, login OIDC no servidor e telas                                                 |
| [Matriz de permissões](docs/security/PERMISSIONS_MATRIX.md) | Perfil × módulo × ação, permissões da fase 01, segregação de funções, escopo de plataforma    |
| [Módulos e fases](docs/product/MODULES.md)                  | Fases 01 a 12, navegação completa, suíte NexMind                                              |
| [Conflitos e decisões](docs/architecture/CONFLICTS.md)      | Pontos técnicos, jurídicos e funcionais, com as decisões pedidas                              |
| [Integrações](docs/architecture/INTEGRATIONS.md)            | Eventos entre produtos (outbox) e integrações externas futuras                                |
| [Stack e versões](docs/architecture/TECH_STACK.md)          | Versões propostas                                                                             |
| [Identidade visual](docs/brand/BRAND.md)                    | Logos, paleta oficial NexMind, regras de acessibilidade                                       |
| [ADRs](docs/decisions/)                                     | ADR-000 a ADR-003                                                                             |

## Produtos da suíte

| Produto                              | App                     | Situação                                     |
| ------------------------------------ | ----------------------- | -------------------------------------------- |
| NexContratos                         | `apps/contratos-web`    | Fundação pronta; módulos de negócio a seguir |
| Painel NexMind                       | `apps/admin`            | Leitura de clientes, planos e módulos        |
| Portal do Contratado                 | `apps/portal-web`       | Em construção (fase 13), porta 3002          |
| NexPlanGov                           | `apps/planejamento-web` | Reservado                                    |
| NexMind GovBid                       | `apps/licitacoes-web`   | Reservado                                    |
| NexAlmox                             | `apps/almox-web`        | Reservado                                    |
| Portal do Fornecedor e Transparência | `apps/portal`           | Reservado (fases 09 e 10)                    |

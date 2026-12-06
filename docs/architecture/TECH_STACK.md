# Stack e versões

> **Status:** versões fixadas no `pnpm-lock.yaml` na Etapa A (01/12/2026), depois de validar a compatibilidade entre elas. Ajustes em relação à proposta estão marcados com **(ajustado)** e explicados em CONFLICTS.md.

Stack padrão obrigatória de todos os produtos NexMind ([ADR-000](../decisions/ADR-000-STACK-UNICA-NEXMIND.md)): **PostgreSQL, NestJS, Next.js, TypeScript e Keycloak**, em um único monorepo.

## Plataforma e repositório

| Componente | Versão proposta          | Observação                                                                             |
| ---------- | ------------------------ | -------------------------------------------------------------------------------------- |
| Node.js    | 24 LTS                   | fixado em `.nvmrc` e `engines`                                                         |
| pnpm       | 10.28 (`packageManager`) | via Corepack                                                                           |
| Turborepo  | 2.11.x                   | cache local; cache remoto opcional                                                     |
| TypeScript | **6.0.x (ajustado)**     | o typescript-eslint ainda não suporta o TypeScript 7 (aceita até 6.0); CONFLICTS.md T2 |

## Backend

| Componente                | Versão proposta | Observação                                                       |
| ------------------------- | --------------- | ---------------------------------------------------------------- |
| NestJS                    | 12.6.x          | `@nestjs/platform-express`; Fastify pode ser avaliado na Etapa D |
| Drizzle ORM / drizzle-kit | 0.45.x / 0.31.x | 1.0 ainda em RC (CONFLICTS.md T4)                                |
| Zod                       | 4.x             | schemas compartilhados em `packages/contracts`                   |
| BullMQ                    | 6.x             | filas, retentativas, dead letter                                 |
| jose                      | 6.x             | validação de JWT com JWKS em cache                               |
| pino                      | 10.x            | logs estruturados com `correlation_id`                           |
| OpenTelemetry SDK Node    | atual estável   | traces e métricas via OTLP                                       |

## Frontend

| Componente      | Versão proposta     | Observação                                     |
| --------------- | ------------------- | ---------------------------------------------- |
| Next.js         | 16.4.x (App Router) | `contratos-web` e `admin`                      |
| React           | 19.x                |                                                |
| Tailwind CSS    | 4.x                 | preset com tokens NexMind em `packages/config` |
| shadcn/ui       | gerador atual       | componentes copiados para `packages/ui`        |
| Lucide React    | atual               | ícones                                         |
| Recharts        | 3.x                 | gráficos                                       |
| TanStack Query  | 5.x                 | dados do servidor                              |
| React Hook Form | 7.x                 | formulários com resolver Zod                   |
| openid-client   | 6.x                 | OIDC PKCE no BFF do Next.js (CONFLICTS.md T3)  |

## Dados e infraestrutura

| Componente              | Versão proposta                      | Observação                                                                                                                                                                                 |
| ----------------------- | ------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| PostgreSQL              | 18 (imagem `pgvector/pgvector:pg18`) | `uuidv7()` nativo; extensões pgcrypto, vector 0.8, citext, ltree, btree_gist. **Produção usa a mesma imagem**: a migração 0031 para se o pgvector faltar (busca por sentido do NexMind AI) |
| Redis                   | 8.x                                  | filas e cache                                                                                                                                                                              |
| Keycloak                | 26.4                                 | realm `nexmind` importado automaticamente; banco PostgreSQL próprio                                                                                                                        |
| S3 em desenvolvimento   | **SeaweedFS (ajustado)**             | o MinIO deixou de publicar imagens no Docker Hub; CONFLICTS.md T12. O código usa só a API S3                                                                                               |
| Mailpit                 | estável                              | captura de e-mails em desenvolvimento                                                                                                                                                      |
| OpenTelemetry Collector | estável                              | `infrastructure/monitoring`                                                                                                                                                                |
| Docker / Compose        | 29 / v5                              | arquivos separados para desenvolvimento e produção                                                                                                                                         |

## Qualidade

| Componente                                                            | Versão proposta | Observação                                                           |
| --------------------------------------------------------------------- | --------------- | -------------------------------------------------------------------- |
| Vitest                                                                | 5.x             | unitários e integração                                               |
| Playwright                                                            | 1.6x            | ponta a ponta                                                        |
| Testcontainers                                                        | atual           | PostgreSQL real nos testes de RLS                                    |
| ESLint **9 (ajustado)**, Prettier 3, Husky 9, lint-staged, commitlint | —               | o eslint-config-next ainda não suporta o ESLint 10; CONFLICTS.md T13 |
| GitHub Actions                                                        | —               | lint, typecheck, test, build, `pnpm audit`                           |

# Stack e versões propostas

> **Status:** proposta da Entrega 1. Versões estáveis consultadas no registro npm em 01/12/2026. As versões exatas são fixadas no lockfile na Etapa A, depois de validar a compatibilidade entre elas; qualquer ajuste é registrado aqui com o motivo.

Stack padrão obrigatória de todos os produtos NexMind ([ADR-000](../decisions/ADR-000-STACK-UNICA-NEXMIND.md)): **PostgreSQL, NestJS, Next.js, TypeScript e Keycloak**, em um único monorepo.

## Plataforma e repositório

| Componente | Versão proposta | Observação |
|---|---|---|
| Node.js | 24 LTS | fixado em `.nvmrc` e `engines` |
| pnpm | 10.x (Corepack, `packageManager`) | a 12.x é recente; adotar após validação |
| Turborepo | 2.11.x | cache local; cache remoto opcional |
| TypeScript | 7.0.x **ou** 6.0.x | ver CONFLICTS.md T2; uma versão só para o workspace, `strict: true` |

## Backend

| Componente | Versão proposta | Observação |
|---|---|---|
| NestJS | 12.6.x | `@nestjs/core`, `@nestjs/platform-fastify` ou `express` (decisão na Etapa D, padrão: express) |
| Drizzle ORM / drizzle-kit | 0.45.x / 0.31.x | 1.0 ainda em RC (CONFLICTS.md T4) |
| Zod | 4.x | schemas compartilhados em `packages/contracts` |
| BullMQ | 6.x | filas, retentativas, dead letter |
| jose | 6.x | validação de JWT com JWKS em cache |
| pino | 10.x | logs estruturados com `correlation_id` |
| OpenTelemetry SDK Node | atual estável | traces e métricas via OTLP |

## Frontend

| Componente | Versão proposta | Observação |
|---|---|---|
| Next.js | 16.4.x (App Router) | `contratos-web` e `admin` |
| React | 19.x | |
| Tailwind CSS | 4.x | preset com tokens NexMind em `packages/config` |
| shadcn/ui | gerador atual | componentes copiados para `packages/ui` |
| Lucide React | atual | ícones |
| Recharts | 3.x | gráficos |
| TanStack Query | 5.x | dados do servidor |
| React Hook Form | 7.x | formulários com resolver Zod |
| openid-client | 6.x | OIDC PKCE no BFF do Next.js (CONFLICTS.md T3) |

## Dados e infraestrutura

| Componente | Versão proposta | Observação |
|---|---|---|
| PostgreSQL | 18 | `uuidv7()` nativo; extensões pgcrypto, vector, citext, ltree, btree_gist |
| Redis | 8.x | filas e cache |
| Keycloak | 26.x | realm `nexmind` importado automaticamente; banco PostgreSQL próprio |
| MinIO | release estável mais recente | S3 compatível em desenvolvimento |
| Mailpit | estável | captura de e-mails em desenvolvimento |
| OpenTelemetry Collector | estável | `infrastructure/monitoring` |
| Docker / Compose | 29 / v5 | arquivos separados para desenvolvimento e produção |

## Qualidade

| Componente | Versão proposta | Observação |
|---|---|---|
| Vitest | 5.x | unitários e integração |
| Playwright | 1.6x | ponta a ponta |
| Testcontainers | atual | PostgreSQL real nos testes de RLS |
| ESLint, Prettier, Husky, lint-staged, commitlint | atuais | commits convencionais |
| GitHub Actions | — | lint, typecheck, test, build, `pnpm audit` |

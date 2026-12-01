# Arquitetura da plataforma NexMind e do NexContratos

> **Status:** Entrega 1 do PROMPT 01 (sem código). Aguardando aprovação antes da Etapa A.
> **Data:** 01/12/2026 · **Responsável técnico:** NexMind – Soluções em Tecnologia

Este documento descreve a arquitetura do monorepo único da suíte NexMind e do primeiro produto construído nele, o **NexContratos** (gestão e fiscalização de contratos públicos). Ele cobre a análise do ambiente, o diagrama da solução SaaS, a estrutura de diretórios e as decisões com justificativa. Os demais itens da entrega estão em:

| Item da entrega                               | Documento                                                                |
| --------------------------------------------- | ------------------------------------------------------------------------ |
| Modelo entidade-relacionamento                | [docs/database/DATABASE_MODEL.md](../database/DATABASE_MODEL.md)         |
| Matriz de permissões (perfil × módulo × ação) | [docs/security/PERMISSIONS_MATRIX.md](../security/PERMISSIONS_MATRIX.md) |
| Mapa de módulos e fases                       | [docs/product/MODULES.md](../product/MODULES.md)                         |
| Conflitos técnicos, jurídicos e funcionais    | [docs/architecture/CONFLICTS.md](CONFLICTS.md)                           |
| Fronteiras de integração entre produtos       | [docs/architecture/INTEGRATIONS.md](INTEGRATIONS.md)                     |
| Versões propostas                             | [docs/architecture/TECH_STACK.md](TECH_STACK.md)                         |
| Identidade visual                             | [docs/brand/BRAND.md](../brand/BRAND.md)                                 |
| Decisões (ADRs)                               | [docs/decisions/](../decisions/)                                         |

---

## 1. Análise do ambiente

| Verificação               | Resultado                                                                                                                                                       |
| ------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Repositório               | `rallfSilva/NexContratos-` no GitHub, **vazio** (nenhum commit, nenhum branch). Projeto será criado do zero.                                                    |
| Arquivos a preservar      | Nenhum.                                                                                                                                                         |
| Node.js disponível        | v22 no ambiente de desenvolvimento atual. Proposta: **Node 24 LTS** fixado em `.nvmrc` e `engines`.                                                             |
| pnpm                      | 10.x disponível; proposta: fixar via `packageManager` no `package.json` (Corepack).                                                                             |
| Docker / Compose          | Docker 29 e Compose v5 instalados no ambiente de desenvolvimento; daemon não ativo neste ambiente de análise. Testes de integração usarão Testcontainers no CI. |
| PostgreSQL                | Cliente 16 disponível; servidor será o container oficial (proposta: PostgreSQL 18).                                                                             |
| Logo da empresa           | Obtida da pasta do Drive "Sistema de Gestão de Contratos" (PDF vetorial CorelDRAW, 4 versões). Convertida para SVG em `docs/brand/`.                            |
| Conflitos de dependências | Nenhum (repositório vazio). Riscos de versão listados em [CONFLICTS.md](CONFLICTS.md).                                                                          |

---

## 2. Visão geral da solução SaaS

A suíte NexMind é **um monorepo, uma API (monólito modular), um banco PostgreSQL com RLS e um realm Keycloak**. Cada produto tem seu próprio frontend Next.js e seu próprio módulo/schema no backend. O **NexMind Core** concentra o que todos os produtos compartilham: órgãos (tenants), usuários, perfis, produtos e planos, auditoria, notificações, arquivos e design system.

```mermaid
flowchart LR
  subgraph Usuarios["Usuários"]
    U1["Servidores do órgão<br/>(gestor, fiscal, financeiro...)"]
    U2["Equipe NexMind<br/>(superadmin, suporte)"]
    U3["Fornecedores e cidadãos<br/>(fase 09/10)"]
  end

  subgraph Edge["Borda"]
    RP["Proxy reverso / TLS<br/>(Traefik ou Nginx)"]
  end

  subgraph Front["Frontends Next.js (apps/)"]
    CW["contratos-web<br/>NexContratos"]
    AD["admin<br/>Painel NexMind"]
    PT["portal<br/>(reservado)"]
    FUT["planejamento-web · licitacoes-web · almox-web<br/>(reservados)"]
  end

  subgraph Back["Backend (apps/)"]
    API["api — NestJS /v1<br/>Core: tenancy, identity, plans, audit,<br/>notifications, files, integrations<br/>Produto: contracts"]
    WK["worker — BullMQ<br/>e-mails, alertas, importações,<br/>outbox dispatcher"]
  end

  subgraph Data["Dados e serviços"]
    PG[("PostgreSQL 18<br/>RLS · schemas core, contracts<br/>pgcrypto · pgvector")]
    RD[("Redis<br/>filas e cache")]
    S3[("S3 / MinIO<br/>arquivos")]
    KC["Keycloak<br/>realm nexmind"]
    ML["SMTP<br/>(Mailpit em dev)"]
  end

  OBS["OpenTelemetry Collector<br/>traces · métricas · logs"]
  EXT["Externos (fases futuras)<br/>PNCP · gov.br · ICP-Brasil · SIAFI"]

  U1 --> RP --> CW
  U2 --> RP --> AD
  U3 -.-> RP -.-> PT
  CW -- "OIDC PKCE" --> KC
  AD -- "OIDC PKCE" --> KC
  CW -- "Bearer JWT" --> API
  AD -- "Bearer JWT" --> API
  API -- "JWKS" --> KC
  API --> PG
  API --> RD
  API -- "URL pré-assinada" --> S3
  WK --> PG
  WK --> RD
  WK --> ML
  API -. "OTLP" .-> OBS
  WK -. "OTLP" .-> OBS
  API -.-> EXT
```

### 2.1 Fluxo de uma requisição autenticada

```mermaid
sequenceDiagram
  autonumber
  participant B as Navegador (contratos-web)
  participant K as Keycloak (realm nexmind)
  participant A as API NestJS
  participant P as PostgreSQL (RLS)

  B->>K: Login OIDC (Authorization Code + PKCE)
  K-->>B: access_token (sub, aud=api) + refresh_token
  B->>A: GET /v1/users  (Authorization: Bearer ..., X-Tenant: <slug>)
  A->>A: AuthGuard: valida assinatura (JWKS em cache), iss, aud, exp
  A->>P: Resolve membership (users.subject = sub AND tenant = X-Tenant)
  Note over A: X-Tenant é só uma preferência de órgão.<br/>Sem membership ativa → 403.
  A->>A: TenancyGuard: tenant ativo? produto/módulo ativo no plano?
  A->>A: PermissionGuard: user_roles → permissions (modulo:recurso:acao)
  A->>P: BEGIN e SET LOCAL app.tenant_id, app.user_id, app.correlation_id
  A->>P: SELECT ... (RLS filtra por tenant_id)
  A->>P: INSERT audit_logs (quando há mutação) e COMMIT
  A-->>B: 200 + dados (ou RFC 7807 em erro)
```

O cabeçalho de órgão (`X-Tenant`) serve apenas para escolher entre as associações do próprio usuário. A autorização vem sempre da identidade autenticada mais a associação (`memberships`) validada no banco. O `tenant_id` nunca é aceito do corpo da requisição.

---

## 3. Decisões de arquitetura

| #   | Decisão                                                                                                                                                                          | Justificativa                                                                                                                                                                                                                                                         |
| --- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| D1  | **Stack única NexMind**: PostgreSQL, NestJS, Next.js, TypeScript e Keycloak para todos os produtos, em um único monorepo.                                                        | Decisão do responsável em 01/12/2026. Reduz custo de integração, permite login único e reaproveitamento do Core. Ver [ADR-000](../decisions/ADR-000-STACK-UNICA-NEXMIND.md).                                                                                          |
| D2  | **Monólito modular** em uma única API NestJS, com módulos core e um módulo por produto.                                                                                          | Uma equipe pequena entrega mais rápido com um deploy só; as fronteiras por módulo (sem import cruzado de repositórios, comunicação por serviços públicos do módulo ou eventos) permitem extrair serviços depois. Ver [ADR-001](../decisions/ADR-001-ARCHITECTURE.md). |
| D3  | **Multi-tenancy por linha** (coluna `tenant_id`) com **Row-Level Security** forçado, um schema PostgreSQL por domínio.                                                           | Um banco por órgão não escala comercialmente para centenas de municípios; RLS garante isolamento mesmo se o código esquecer um filtro. Ver [ADR-002](../decisions/ADR-002-MULTI-TENANCY-RLS.md).                                                                      |
| D4  | **Keycloak, realm único `nexmind`**, um cliente OIDC por aplicação. Tenant é dado de negócio (tabela `memberships`), não um realm por órgão.                                     | Login único entre produtos e órgãos; um realm por tenant multiplicaria configuração e quebraria SSO. Ver [ADR-003](../decisions/ADR-003-AUTH-KEYCLOAK.md).                                                                                                            |
| D5  | **Drizzle ORM** com migrações SQL versionadas e revisáveis.                                                                                                                      | SQL explícito facilita políticas RLS, triggers e `SELECT … FOR UPDATE`; tipagem forte sem gerador pesado.                                                                                                                                                             |
| D6  | **Zod** como fonte única de schemas (`packages/contracts`), usados pela API (validação e OpenAPI) e pelos frontends (formulários e cliente tipado).                              | Elimina divergência entre front e back.                                                                                                                                                                                                                               |
| D7  | **Autorização em três camadas**: tenant (membership ativa), plano (produto e módulo ativos) e permissão (`modulo:recurso:acao`, com escopo opcional por unidade organizacional). | Atende ao requisito de RBAC verificado no servidor e de módulos por plano.                                                                                                                                                                                            |
| D8  | **Auditoria somente de inserção com cadeia de hashes** por tenant (SHA-256 do evento anterior + conteúdo canônico).                                                              | Evidência verificável para controle interno e Tribunais de Contas.                                                                                                                                                                                                    |
| D9  | **Padrão outbox** para eventos entre produtos e para efeitos colaterais (e-mail, integrações).                                                                                   | Garante que evento e transação de negócio sejam atômicos; o worker publica de forma assíncrona e idempotente.                                                                                                                                                         |
| D10 | **Painel NexMind (apps/admin) separado**: cliente OIDC próprio, perfis de plataforma próprios, domínio próprio e rotas `/v1/platform/*` com guard específico.                    | Requisito do PROMPT; evita que um usuário de órgão alcance funções de plataforma.                                                                                                                                                                                     |
| D11 | **Valores em NUMERIC**, identificadores UUID v7 gerados na aplicação, documentos como texto. Data efetiva separada da data de registro.                                          | Exatidão contábil, ordenação temporal de chaves e preservação de zeros à esquerda.                                                                                                                                                                                    |
| D12 | **Observabilidade com OpenTelemetry** e logs pino com `correlation_id` propagado da borda ao banco (`SET LOCAL app.correlation_id`) e ao worker.                                 | Rastreabilidade ponta a ponta para suporte e auditoria.                                                                                                                                                                                                               |

---

## 4. Estrutura de diretórios proposta

```text
nexmind/                          # este repositório (ver CONFLICTS.md, item T1)
├── apps/
│   ├── contratos-web/            # Next.js — NexContratos (ambiente do órgão)
│   ├── admin/                    # Next.js — Painel NexMind (plataforma)
│   ├── api/                      # NestJS — API única da suíte
│   │   └── src/
│   │       ├── main.ts
│   │       ├── app.module.ts
│   │       ├── config/           # env validado com Zod
│   │       ├── common/           # filtros RFC 7807, interceptors, pipes Zod, decorators
│   │       ├── infra/            # database (Drizzle + contexto RLS), redis, s3, otel, health
│   │       ├── core/             # NexMind Core (compartilhado por todos os produtos)
│   │       │   ├── auth/         # validação JWT, guards de autenticação
│   │       │   ├── tenancy/      # resolução de tenant, contexto por transação
│   │       │   ├── identity/     # users, memberships
│   │       │   ├── access/       # roles, permissions, SoD, PermissionGuard
│   │       │   ├── organization/ # organizations, organizational_units, departments
│   │       │   ├── plans/        # products, plans, subscriptions, tenant_modules, limites
│   │       │   ├── audit/        # audit_logs, access_logs, cadeia de hashes
│   │       │   ├── notifications/
│   │       │   ├── files/        # URL pré-assinada, verificação de tipo e hash
│   │       │   ├── settings/     # tenant_settings, feature_flags, parâmetros legais
│   │       │   ├── outbox/       # tabela outbox e publicador
│   │       │   └── platform/     # rotas do Painel NexMind (/v1/platform/*)
│   │       └── products/
│   │           └── contracts/    # NexContratos (vazio na fase 01, só o módulo e o schema)
│   └── worker/                   # BullMQ — filas, retentativas, DLQ, jobs
├── packages/
│   ├── ui/                       # design system: tokens NexMind, componentes shadcn, logos
│   ├── contracts/                # schemas Zod, tipos e contratos de API
│   ├── database/                 # schema Drizzle por domínio, migrações, seeds, helpers RLS
│   │   ├── src/schema/core/
│   │   ├── src/schema/contracts/
│   │   ├── migrations/
│   │   └── seeds/                # dados fictícios identificados como tal
│   ├── core-sdk/                 # cliente tipado do Core para todos os frontends
│   ├── config/                   # eslint, prettier, tsconfig, preset Tailwind
│   └── shared/                   # datas, moeda, CPF/CNPJ, erros, permissões
├── infrastructure/
│   ├── docker/                   # compose.dev.yml, compose.prod.yml, Dockerfiles
│   ├── postgres/                 # init: papéis, extensões, schemas
│   ├── keycloak/                 # realm-nexmind.json (importação automática)
│   └── monitoring/               # otel-collector
├── docs/
│   ├── architecture/  database/  security/  api/  decisions/  product/  brand/
├── .github/workflows/            # ci.yml (lint, typecheck, test, build, audit)
├── turbo.json · pnpm-workspace.yaml · package.json · .nvmrc · .env.example
└── README.md
```

Reservados (apenas documentados nesta fase): `apps/portal`, `apps/planejamento-web`, `apps/licitacoes-web`, `apps/almox-web`, `apps/api/src/products/{planning,bidding,warehouse}` e os schemas `planning`, `bidding`, `warehouse`.

### 4.1 Regras de fronteira no código

- `products/*` pode importar de `core/*` apenas pelos serviços públicos exportados por cada módulo core. `core/*` nunca importa de `products/*`.
- Um produto não importa outro produto. Comunicação entre produtos é por eventos (outbox) ou por serviços públicos do Core.
- As regras serão verificadas automaticamente com `eslint-plugin-boundaries` (ou `dependency-cruiser`) no CI.
- Cada módulo separa `controllers`, `services`, `repositories`, `schemas`, `dto`, `interfaces` e `__tests__`. Controllers não contêm regra de negócio.

---

## 5. Camadas de segurança

```mermaid
flowchart TB
  R["Requisição"] --> G1["Rate limit · CORS restrito · Helmet"]
  G1 --> G2["AuthGuard<br/>JWT válido (iss, aud, exp, assinatura)"]
  G2 --> G3["TenancyGuard<br/>membership ativa no órgão escolhido"]
  G3 --> G4["ModuleGuard<br/>produto e módulo ativos no plano do órgão"]
  G4 --> G5["PermissionGuard<br/>modulo:recurso:acao + escopo de unidade"]
  G5 --> G6["Service<br/>segregação de funções, regras de negócio"]
  G6 --> G7["Transação com SET LOCAL app.tenant_id<br/>RLS FORCE no PostgreSQL"]
  G7 --> G8["Auditoria com cadeia de hashes"]
```

Mesmo que uma camada de aplicação falhe, o banco (papel `nexmind_app` sem `BYPASSRLS`, `FORCE ROW LEVEL SECURITY`) não devolve linhas de outro órgão.

---

## 6. Ambientes

| Ambiente        | Como sobe                                                                                                                                                        | Observações                                                                                                       |
| --------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------- |
| Desenvolvimento | `pnpm dev:up` (Docker Compose: postgres, redis, keycloak + banco próprio, minio, mailpit, otel-collector) e `pnpm dev` (Turborepo roda web, admin, api e worker) | Realm e bucket criados automaticamente; seeds fictícios com dois órgãos de exemplo.                               |
| CI              | GitHub Actions + Testcontainers                                                                                                                                  | lint, typecheck, unitários, integração com PostgreSQL real, build, `pnpm audit`.                                  |
| Produção        | `compose.prod.yml` com imagens versionadas (ou orquestrador equivalente)                                                                                         | Segredos só por variável de ambiente; backups diários com retenção de 30 dias e teste de restauração documentado. |

---

## 7. Plano de execução após aprovação

| Etapa | Escopo                                                   | Saída verificável                                                                     |
| ----- | -------------------------------------------------------- | ------------------------------------------------------------------------------------- |
| A     | Monorepo, configuração, Docker                           | `pnpm install`, `pnpm lint`, `pnpm typecheck`, `pnpm dev:up` com health checks verdes |
| B     | Banco, migrações, RLS, testes de isolamento              | 6 testes de isolamento passando contra PostgreSQL real                                |
| C     | Keycloak, autenticação, RBAC, módulos por plano          | Testes de guards e de bloqueio por módulo inativo                                     |
| D     | Backend base, auditoria, worker                          | Cadeia de hashes verificável; job de e-mail chegando no Mailpit                       |
| E     | Frontend premium, navegação, telas administrativas reais | Playwright: login → tela de usuários                                                  |
| F     | Painel NexMind, CI, documentação                         | CI verde no GitHub; relatório final                                                   |

Cada etapa termina com os testes executados e o resultado mostrado antes de seguir.

# ADR-000 — Stack única e monorepo da suíte NexMind

- **Status:** Aceito (decisão do responsável, 01/12/2026)
- **Contexto de origem:** alinhamento entre NexContratos, NexPlanGov, NexMind GovBid e NexAlmox

## Contexto

Os produtos da NexMind estavam sendo especificados com stacks diferentes (o NexPlanGov previa Laravel, MySQL, Sanctum e React + Vite; o NexAlmox e o NexContratos previam PostgreSQL, NestJS e Keycloak). Os produtos compartilham os mesmos clientes (órgãos públicos), os mesmos usuários e um fluxo de negócio encadeado: planejamento (PCA) → licitação → contrato → almoxarifado.

## Decisão

Todos os produtos NexMind usam **PostgreSQL, NestJS, Next.js, TypeScript e Keycloak**, em **um único monorepo** (`nexmind`, pnpm workspaces + Turborepo):

- um app Next.js por produto (`contratos-web`, `planejamento-web`, `licitacoes-web`, `almox-web`), mais `admin` e `portal`;
- uma API NestJS (monólito modular) com módulos core e um módulo por produto;
- um PostgreSQL com RLS: schema `core` compartilhado e um schema por produto (`contracts`, `planning`, `bidding`, `warehouse`);
- um realm Keycloak `nexmind`, com login único e o mesmo tenant (órgão) em todos os produtos;
- o **NexMind Core** (tenants, usuários, perfis, produtos e planos, auditoria, notificações, arquivos, design system) é construído pelo NexContratos, primeiro produto do monorepo, e reutilizado pelos demais.

Ordem de construção: NexContratos → NexPlanGov e GovBid → NexAlmox.

## Consequências

- Positivas: login único, integração por eventos dentro do mesmo banco e da mesma API, um design system, um pipeline de CI, menor custo de manutenção e de contratação.
- Negativas: o NexPlanGov precisa ser reespecificado na nova stack; uma falha de deploy afeta todos os produtos (mitigado por testes, feature flags e ativação de módulos por plano).
- Qualquer produto novo começa com: "adicione o produto X ao monorepo nexmind, reutilizando o Core".

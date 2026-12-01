<p align="center">
  <img src="docs/brand/nexmind-logo.svg" alt="NexMind – Soluções em Tecnologia" width="360">
</p>

# NexMind · monorepo da suíte GovTech

Monorepo único dos produtos da **NexMind – Soluções em Tecnologia** para a Administração Pública brasileira. O primeiro produto é o **NexContratos**, gestão inteligente de contratos públicos (Lei 14.133/2021), que também constrói o **NexMind Core** compartilhado pelos demais produtos.

**Stack única da suíte:** PostgreSQL (RLS) · NestJS · Next.js · TypeScript · Keycloak · Drizzle · pnpm + Turborepo ([ADR-000](docs/decisions/ADR-000-STACK-UNICA-NEXMIND.md)).

## Situação atual

> **Fase 01, Entrega 1 (sem código), aguardando aprovação.**
> Conforme o PROMPT 01, a primeira entrega apresenta arquitetura, modelo de dados, matriz de permissões, mapa de módulos e conflitos encontrados. O código começa na Etapa A, depois da aprovação.

| Documento | Conteúdo |
|---|---|
| [Arquitetura](docs/architecture/ARCHITECTURE.md) | Análise do ambiente, diagrama SaaS, decisões, estrutura de diretórios, plano das etapas A a F |
| [Modelo de dados](docs/database/DATABASE_MODEL.md) | Diagrama ER do schema `core`, convenções, políticas RLS, cadeia de hashes da auditoria |
| [Matriz de permissões](docs/security/PERMISSIONS_MATRIX.md) | Perfil × módulo × ação, permissões da fase 01, segregação de funções, escopo de plataforma |
| [Módulos e fases](docs/product/MODULES.md) | Fases 01 a 12, navegação completa, suíte NexMind |
| [Conflitos e decisões](docs/architecture/CONFLICTS.md) | Pontos técnicos, jurídicos e funcionais, com as decisões pedidas |
| [Integrações](docs/architecture/INTEGRATIONS.md) | Eventos entre produtos (outbox) e integrações externas futuras |
| [Stack e versões](docs/architecture/TECH_STACK.md) | Versões propostas |
| [Identidade visual](docs/brand/BRAND.md) | Logos, paleta oficial NexMind, regras de acessibilidade |
| [ADRs](docs/decisions/) | ADR-000 a ADR-003 |

## Produtos da suíte

| Produto | App | Situação |
|---|---|---|
| NexContratos | `apps/contratos-web` | Fase 01 em andamento |
| Painel NexMind | `apps/admin` | Fase 01 |
| NexPlanGov | `apps/planejamento-web` | Reservado |
| NexMind GovBid | `apps/licitacoes-web` | Reservado |
| NexAlmox | `apps/almox-web` | Reservado |
| Portal do Fornecedor e Transparência | `apps/portal` | Reservado (fases 09 e 10) |

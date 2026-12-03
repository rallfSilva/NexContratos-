# NexMind Core

Módulos compartilhados por todos os produtos: tenancy, identidade, acesso, organização,
planos, auditoria, notificações, arquivos, configurações, outbox e plataforma.
Entram a partir da Etapa B (banco e RLS) e C (autenticação e RBAC).

## Cadastros institucionais (fase 03)

| Rota                                                                                                                | Permissão                                          | O que faz                                                                               |
| ------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------- | --------------------------------------------------------------------------------------- |
| `GET/POST /v1/organizations`, `GET/PATCH /v1/organizations/:id`, `POST /:id/status`                                 | `core:org_unit:read`, `core:organization:manage` ✎ | Entidades (CNPJ) com endereço, poder, responsável legal e situação                      |
| `GET/POST /v1/org-units`, `GET/PATCH /:id`, `POST /:id/archive`, `POST /:id/restore`                                | `core:org_unit:read/create/update/archive` ✎       | Estrutura organizacional com tipo e hierarquia (ciclos barrados no banco)               |
| `GET /v1/users` (paginado), `GET /:id`, `POST /invite`, `POST /:id/resend-invite`, `PATCH /:id`, `POST /:id/status` | `core:user:*`                                      | Servidores, convites, lotação e situação                                                |
| `POST /v1/users/:id/roles`, `POST /:id/roles/:grantId/revoke`                                                       | `core:role:assign` ✎                               | Perfis com escopo por entidade ou unidade e validade                                    |
| `GET/POST /v1/roles`, `GET/PATCH /:id`, `POST /:id/archive`, `GET /permissions`, `GET /history`                     | `core:role:read`, `core:role:manage` ✎             | Perfis configuráveis, catálogo de permissões e histórico (`?roleId=`, `?membershipId=`) |

Listas paginadas aceitam `page`, `pageSize` (até 100), `sort` e `dir` e devolvem `{ items, total, page, pageSize }`. A documentação OpenAPI fica em `/docs` (JSON em `/docs-json` e `/openapi.json`), ligada por padrão fora de produção (`API_DOCS_ENABLED`). No ambiente Docker de desenvolvimento (`--profile apps`) ela fica ligada mesmo com a imagem de produção.

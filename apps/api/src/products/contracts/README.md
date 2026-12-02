# Produto NexContratos (módulo `contracts`)

Só pode importar serviços públicos de `src/core/*` (ADR-001).

## Fase 02B

| Rota                                  | Permissão                                    | Módulo do plano      |
| ------------------------------------- | -------------------------------------------- | -------------------- |
| `GET /v1/suppliers`, `GET /:id`       | `contracts:supplier:read`                    | `contracts.registry` |
| `POST /v1/suppliers`, `PATCH /:id`    | `contracts:supplier:create` / `update`       | `contracts.registry` |
| `GET /v1/contracts`, `GET /:id`       | `contracts:contract:read` ou `read_assigned` | `contracts.core`     |
| `POST /v1/contracts`                  | `contracts:contract:create`                  | `contracts.core`     |
| `PATCH /v1/contracts/:id`             | `contracts:contract:update`                  | `contracts.core`     |
| `POST /v1/contracts/:id/approve`      | `contracts:contract:approve`                 | `contracts.core`     |
| `POST /v1/contracts/:id/status`       | `contracts:contract:update` (motivo)         | `contracts.core`     |
| `POST /v1/contracts/:id/cancel`       | `contracts:contract:cancel` (motivo)         | `contracts.core`     |
| `GET /v1/designations`                | `contracts:designation:read`                 | `contracts.core`     |
| `GET /v1/designations/members`        | `contracts:designation:manage`               | `contracts.core`     |
| `POST /v1/contracts/:id/designations` | `contracts:designation:manage` (motivo)      | `contracts.core`     |
| `POST /v1/designations/:id/revoke`    | `contracts:designation:manage` (motivo)      | `contracts.core`     |

Regras:

- **Alcance de leitura** (`ContractAccess`): `read` segue o escopo do perfil (entidade ou unidade gestora); `read_assigned` libera só os contratos com designação vigente do servidor. Fora do alcance, a resposta é 404.
- **Escrita** confere o escopo da permissão sobre a entidade e a unidade do contrato.
- **Ciclo de vida**: rascunho → aprovação (autoridade; quem registrou não aprova, regra `request_vs_approve`) → vigente ↔ suspenso → encerrado; rescisão e cancelamento com motivo. Depois da aprovação, partes, objeto, vigência, valor e itens só mudam por aditivo ou apostilamento (fase 04).
- Toda escrita grava auditoria na mesma transação; aprovação e mudanças de situação publicam evento no outbox; a designação avisa o servidor designado.
- CPF de fornecedor pessoa física aparece mascarado para quem não edita fornecedores.

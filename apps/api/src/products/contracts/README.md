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

## Fase 03: cadastro completo de fornecedores

| Rota                                                                         | Permissão                                 |
| ---------------------------------------------------------------------------- | ----------------------------------------- |
| `POST /v1/suppliers/:id/contacts`, `PATCH /v1/supplier-contacts/:id`         | `contracts:supplier:update`               |
| `POST /v1/supplier-contacts/:id/remove`                                      | `contracts:supplier:update` (motivo)      |
| `GET /v1/suppliers/:id/bank-accounts`                                        | `contracts:supplier:read` (mascarado)     |
| `GET /v1/suppliers/:id/bank-accounts?revelar=true`                           | `contracts:supplier_bank:read` (auditado) |
| `POST /v1/suppliers/:id/bank-accounts`                                       | `contracts:supplier_bank:manage` (motivo) |
| `POST /v1/supplier-bank-accounts/:id/primary`, `/remove`                     | `contracts:supplier_bank:manage` (motivo) |
| `GET /v1/suppliers/:id/documents`                                            | `contracts:supplier:read`                 |
| `POST /v1/suppliers/:id/documents` (multipart: `dados` + `arquivo`)          | `contracts:supplier_document:manage`      |
| `PATCH /v1/supplier-documents/:id`, `POST /v1/supplier-documents/:id/remove` | `contracts:supplier_document:manage`      |
| `GET /v1/supplier-documents/:id/file`                                        | `contracts:supplier:read`                 |
| `GET /v1/suppliers/:id/history`                                              | `contracts:supplier:read`                 |

Regras:

- **Conta bancária**: agência e conta ficam cifradas (AES-256-GCM, chave `DATA_ENCRYPTION_KEY`); a listagem mostra só os quatro últimos dígitos. Sem a chave configurada, o cadastro responde 503.
- **Documentos e certidões**: PDF, PNG ou JPEG de até 10 MB, tipo conferido pelo conteúdo do arquivo e SHA-256 gravado em `core.files`. O arquivo vai para o armazenamento S3 (`S3_*`) e o download passa pela API, com a mesma checagem de permissão. Certidão exige validade; uma certidão nova do mesmo tipo substitui a vigente, que fica no histórico.
- **Alertas**: certidões vencidas e a vencer (janela `contracts.certificate_alert_days`, padrão 30 dias) aparecem no filtro `certidoes` da listagem, no detalhe do fornecedor e nos alertas do painel.
- Toda alteração grava auditoria na mesma transação; o histórico do fornecedor junta as ações sobre ele, seus contatos, contas e documentos.

## Fase 04: núcleo de gestão contratual

| Rota                                                                | Permissão                                                             |
| ------------------------------------------------------------------- | --------------------------------------------------------------------- |
| `GET /v1/contracts` (filtros combinados, ordenação, paginação)      | `contracts:contract:read` ou `read_assigned`                          |
| `GET /v1/contracts/export` (CSV, auditado)                          | `contracts:contract:export` (no alcance de leitura)                   |
| `GET /v1/contracts/:id/values` (livro de valores)                   | `contracts:contract:value_read`                                       |
| `GET /v1/contracts/:id/events` (linha do tempo)                     | `contracts:contract:read` ou `read_assigned`                          |
| `POST /v1/contracts/:id/items`                                      | `contracts:item:manage` (só rascunho)                                 |
| `PATCH /v1/contract-items/:id`                                      | `contracts:item:manage` (após aprovação, só descritivos)              |
| `POST /v1/contract-items/:id/remove`                                | `contracts:item:manage` (só rascunho, motivo)                         |
| `GET /v1/contract-classifications`                                  | qualquer membro do órgão                                              |
| `POST /v1/contract-classifications/:tipo`, `PATCH /:tipo/:id`       | `contracts:classification:manage` (`categorias`, `caracteristicas`)   |
| `GET /v1/contracts/:id/documents` (`todas=true` inclui versões)     | `contracts:document:read`                                             |
| `POST /v1/contracts/:id/documents` (multipart: `dados` + `arquivo`) | `contracts:document:manage` (nova versão com `supersedesId` e motivo) |
| `POST /v1/contract-documents/:id/cancel`                            | `contracts:document:manage` (motivo)                                  |
| `GET /v1/contract-documents/:id/versions`, `/file`                  | `contracts:document:read`                                             |
| `POST /v1/contracts/:id/designations` com `replacesDesignationId`   | `contracts:designation:manage` (substituição, motivo)                 |

Filtros da listagem e da exportação: `busca` (número, objeto, processo, procedimento, fornecedor, CNPJ/CPF), `situacao` (inclui `expired`: vigente ou suspenso com o fim no passado), `exercicio`, `entidade`, `secretaria` e `unidade` (com subunidades), `fornecedor`, `categoria`, `origem`, `modalidade`, `vigenciaDe`/`vigenciaAte` (sobreposição), `valorMin`/`valorMax` (valor vigente), `vencendo`, `ordem` (`numero`, `ano`, `processo`, `fornecedor`, `objeto`, `unidade`, `situacao`, `valor`, `inicio`, `fim`) e `direcao`.

Regras:

- **Cadastro completo**: exercício, procedimento, instrumento, objeto detalhado, categoria e características (catálogos do órgão), origem da contratação e modalidade (só para licitação), regime jurídico, fundamento legal com artigo e inciso, PNCP, representante legal (contato do próprio fornecedor), valor estimado, moeda, data-base, publicação, execução, prazo e regime de vigência. A possibilidade de prorrogação começa em "a avaliar": a plataforma não presume.
- **Concorrência**: `PATCH /v1/contracts/:id` exige `version` (a lida no detalhe). Se outra pessoa alterou antes, a resposta é 409 com `currentVersion`.
- **Valores**: o valor original entra no livro na aprovação (gatilho do banco) e o vigente é a soma do livro. Sem `contracts:contract:value_read`, valores, preços e totais voltam `null`, e o filtro e a ordenação por valor são ignorados.
- **Itens**: total e saldo são calculados pelo banco (`numeric`); depois da aprovação, quantidade, unidade e preço só mudam por aditivo.
- **Linha do tempo**: cadastro, alterações (só os campos que mudaram), aprovação, mudanças de situação, itens, classificação e designações gravam um evento na mesma transação. A tabela não aceita edição nem exclusão.
- **Exportação**: CSV com `;` e UTF-8 com BOM, até 10.000 linhas, protegido contra injeção de fórmula; cada exportação vai para a auditoria com os filtros usados.
- **Documentos**: arquivo obrigatório (PDF, PNG ou JPEG até 10 MB, tipo conferido pelo conteúdo, SHA-256 gravado), no armazenamento S3 e baixado só pela API. Uma nova versão substitui a vigente do mesmo tipo (que vira "substituída" e continua consultável) e exige motivo. Documento lançado por engano é cancelado com motivo; se era a versão mais nova, a anterior volta a valer. A portaria de uma designação em vigor não pode ser cancelada.
- **Substituição de gestor ou fiscal**: a nova designação indica a que substitui (`replacesDesignationId`, mesma função, outro servidor). A anterior é encerrada na véspera do início da nova, sem revogação nem exclusão, e as duas ficam ligadas (`replacesDesignationId` / `replacedByDesignationId`). A designação guarda também a lotação, a data do ato e o documento da portaria; a situação (`vigente`, `futura`, `encerrada`, `revogada`) é calculada.
- **Alertas diários** (worker, módulo `contracts.alerts`): todo dia às 7h (`ALERTS_CRON`, fuso `ALERTS_TIMEZONE`) o worker avisa gestores e fiscais designados e quem gerencia contratos no alcance da entidade ou unidade: contratos vigentes ou suspensos a 90, 60, 30, 15 e 7 dias do fim, no dia do fim e depois dele sem prorrogação registrada; e certidões de fornecedores com contrato em execução a 15 e 7 dias, no dia e vencidas. Notificação interna mais e-mail pelo outbox. Cada aviso sai uma vez por marco e pessoa (`contracts.alert_deliveries`). O órgão ajusta em Configurações: `contratos.alertas.dias_vencimento`, `contratos.alertas.dias_certidoes` (listas de dias) e `contratos.alertas.email` (`false` desliga o e-mail).

### Telas (NexContratos web)

- **Cadastro em seis etapas** (identificação, origem e fundamento, partes, valores e vigência, itens, revisão), num único formulário: nada se perde ao trocar de etapa, a API valida tudo no envio e a tela abre a etapa do primeiro erro. Depois da aprovação, os campos travados aparecem desabilitados e o motivo é obrigatório.
- **Listagem** com busca, situação (inclui vencidos), exercício, secretaria e prazo à vista; entidade, unidade, fornecedor, categoria, origem, modalidade, período de vigência e faixa de valor em "Mais filtros". Ordenação pelos cabeçalhos e exportação CSV com os mesmos filtros (`/contratos/exportar`, só para quem tem `contracts:contract:export`).
- **Detalhe em nove abas** (`?aba=`): resumo, dados gerais, fornecedor, valores (livro), vigência, itens (inclusão e alteração), responsáveis (designação, substituição e revogação), documentos (anexo, nova versão, cancelamento e download por `/contratos/documentos/:id/arquivo`) e linha do tempo paginada. Valores e documentos só aparecem para quem tem a permissão.
- Valores são formatados a partir do texto decimal (`formatDecimalBR` em `@nexmind/shared`), sem conversão para `number`.

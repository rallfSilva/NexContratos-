# Relatório da fase 04: núcleo de gestão contratual

Data: 03/12/2026 · Repositório: `rallfSilva/NexContratos-` · Lei 14.133/2021

A fase 04 transforma o cadastro de contratos da fase 02B no núcleo de gestão contratual:

- cadastro completo (identificação, origem, regime jurídico, fundamento legal, PNCP, partes, valores, vigência e prazos), com classificação configurável por órgão;
- valores com histórico (livro de valores: original, acréscimos, supressões, reajustes, repactuações e revisões) e valor vigente calculado no banco;
- itens com cálculo decimal no banco, saldo e quantidade executada;
- gestores e fiscais com lotação, ato, portaria anexada e histórico de substituição;
- documentos versionados no armazenamento de objetos, sem exclusão;
- linha do tempo somente de inserção, alimentada por cada ação;
- alertas diários de vigência e de certidões (notificação interna e e-mail), sem presumir prorrogação;
- listagem com filtros combinados, ordenação e exportação; detalhe em nove abas; painel com dados reais.

Tudo passa pelo RLS forçado, pela checagem de permissão no backend e grava auditoria na mesma transação.

## O que foi entregue

| Entrega | Conteúdo                                                                                                                                                                                                                                                                                                                        |
| ------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 0       | `pnpm dev` da API com metadata de decorators (`@swc-node/register`); Swagger no Docker de desenvolvimento e alias `/openapi.json`                                                                                                                                                                                               |
| 1       | Migração `0006_contract_core`: colunas novas do contrato, catálogos de categorias e características, itens ampliados, livro de valores e visão `contract_values`, documentos, histórico de situação, linha do tempo, designação ampliada, gatilhos de versão, valor e situação, carga dos dados existentes e 6 permissões novas |
| 2       | Migração `0007` (limpeza da transição) e API: cadastro e edição com concorrência otimista (409 com `currentVersion`), itens, livro de valores, linha do tempo, catálogos de classificação, listagem com 15 filtros, ordenação e exportação CSV auditada                                                                         |
| 3       | Migração `0008_contract_alerts` e API de documentos (versão, substituição, cancelamento com retorno da versão anterior, download), substituição de gestor e fiscal, rotina diária de alertas no worker (BullMQ)                                                                                                                 |
| 4       | Telas: cadastro em seis etapas, detalhe em nove abas, listagem com filtros, ordenação e exportação                                                                                                                                                                                                                              |
| 5       | Painel com valor atualizado, distribuição por secretaria e por situação e evolução mensal; testes de isolamento das rotas da fase; este relatório                                                                                                                                                                               |

## Funcionalidades por item do PROMPT 04

| Item                               | Como ficou                                                                                                                                                                                                                                                                                        |
| ---------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Identificação e origem             | Número, exercício, instrumento, processo, procedimento, objeto e detalhamento; origem (licitação, dispensa, inexigibilidade, adesão, outro) e modalidade só para licitação, número e ano da licitação; regime jurídico, fundamento com artigo e inciso; número de controle e link do PNCP (https) |
| Dados administrativos e fornecedor | Entidade, unidade gestora (secretaria derivada pela hierarquia), fornecedor e representante legal escolhido entre os contatos do próprio fornecedor                                                                                                                                               |
| Valores com histórico              | Valor original entra no livro na aprovação (gatilho); depois disso `global_value` não muda. O valor vigente é a soma do livro (`numeric`), exibido a partir do texto decimal, sem `Number`                                                                                                        |
| Vigência e alertas                 | Datas de assinatura, publicação, execução, vigência e encerramento previsto; prazo e regime de vigência; "possibilidade de prorrogação" começa em "a avaliar". Vigentes ou suspensos com o fim no passado aparecem como **vencidos** (filtro, painel e alerta), nunca como prorrogados            |
| Classificação flexível             | Catálogos por órgão (8 categorias e 7 características padrão), criados, renomeados e inativados por quem tem `contracts:classification:manage`                                                                                                                                                    |
| Itens                              | Total e saldo gerados pelo banco; exclusão só no rascunho; depois da aprovação só os campos descritivos mudam, com motivo                                                                                                                                                                         |
| Gestores e fiscais                 | Lotação, data do ato, portaria anexada; substituição encerra a anterior na véspera e liga as duas; situação calculada (vigente, a iniciar, encerrada, revogada)                                                                                                                                   |
| Documentos                         | PDF, PNG ou JPEG até 10 MB, tipo pelo conteúdo, SHA-256; nova versão exige motivo; cancelamento exige motivo; nada é apagado                                                                                                                                                                      |
| Linha do tempo                     | Cadastro, alterações (só os campos que mudaram), aprovação, situação, itens, classificação, designações e documentos; a tabela recusa UPDATE e DELETE até para o superusuário                                                                                                                     |
| Listagem                           | Busca (inclui CNPJ), situação, exercício, entidade, secretaria, unidade com subunidades, fornecedor, categoria, origem, modalidade, período de vigência, faixa de valor, prazo; ordenação por 10 colunas; paginação; CSV com os mesmos filtros                                                    |
| Detalhe                            | Resumo, dados gerais, fornecedor, valores, vigência, itens, responsáveis, documentos e linha do tempo                                                                                                                                                                                             |
| Painel                             | Indicadores com valor global e atualizado (só com `value_read`), por secretaria, por situação e evolução de 18 meses (12 passados e 6 futuros), com tabela acessível                                                                                                                              |
| Permissões                         | `value_read`, `export`, `item:manage`, `document:read`, `document:manage`, `classification:manage`, além das existentes de visualizar, cadastrar, editar e inativar                                                                                                                               |

## Migrations

| Migração                     | Conteúdo                                                                                                                                                                  |
| ---------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `0006_contract_core`         | Núcleo contratual, catálogos, livro de valores, documentos, histórico de situação, linha do tempo, designação ampliada, gatilhos, carga dos dados existentes e permissões |
| `0007_contract_core_cleanup` | Remove o gatilho de transição, torna exercício, categoria e origem obrigatórios, remove `kind` e `modality`, cria `core.unit_secretariat` e `core.unit_subtree`           |
| `0008_contract_alerts`       | `alert_deliveries` (um aviso por marco e pessoa), `forbid_change` na linha do tempo, no livro e no histórico de situação, `contracts.alert_tenants()`                     |

## Endpoints criados ou ampliados

| Rota                                                                                                                                  | Permissão                                                               |
| ------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------- |
| `GET /v1/contracts` e `GET /v1/contracts/export`                                                                                      | `contracts:contract:read` ou `read_assigned`; exportação exige `export` |
| `POST /v1/contracts`, `PATCH /v1/contracts/:id` (com `version`)                                                                       | `create` / `update`                                                     |
| `GET /v1/contracts/:id/values`                                                                                                        | `value_read`                                                            |
| `GET /v1/contracts/:id/events`                                                                                                        | leitura do contrato                                                     |
| `POST /v1/contracts/:id/items`, `PATCH /v1/contract-items/:id`, `POST /v1/contract-items/:id/remove`                                  | `item:manage`                                                           |
| `GET/POST/PATCH /v1/contract-classifications[/:tipo[/:id]]`                                                                           | leitura: membro; escrita: `classification:manage`                       |
| `GET/POST /v1/contracts/:id/documents`, `POST /v1/contract-documents/:id/cancel`, `GET /v1/contract-documents/:id/versions` e `/file` | `document:read` / `document:manage`                                     |
| `POST /v1/contracts/:id/designations` (com `replacesDesignationId`, `orgUnitId`, `designatedOn`, `actDocumentId`)                     | `designation:manage`                                                    |
| `GET /v1/contract-overview`                                                                                                           | leitura do contrato (valores só com `value_read`)                       |
| `GET /openapi.json`                                                                                                                   | documentação (fora de produção ou com `API_DOCS_ENABLED`)               |

## Arquivos e módulos principais

- `packages/database/migrations/0006` a `0008`, `packages/database/src/schema/contracts/index.ts`, `packages/database/src/seed/catalog.ts`.
- `packages/contracts/src/contracts-domain.ts` (esquemas e tipos do núcleo) e `dashboard.ts` (painel).
- `apps/api/src/products/contracts/`: `contracts.controller.ts`, `contract-items.controller.ts`, `contract-classifications.controller.ts`, `contract-documents.controller.ts`, `contract-overview.controller.ts`, `designations.controller.ts`, `contract-timeline.service.ts`, `contract-query.ts`, `contracts-extensions.ts`.
- `apps/worker/src/alerts.ts` e o agendador em `main.ts` (`ALERTS_CRON`, `ALERTS_TIMEZONE`, `ALERTS_ENABLED`, `APP_URL`).
- `apps/contratos-web/src/app/(app)/contratos/` (formulário em etapas, abas, diálogos, rotas de exportação e download) e `src/components/contracts-overview.tsx`.
- `packages/shared/src/money.ts`: `formatDecimalBR` e `formatBRL` sem `Number`.

## Testes e resultados

| Suíte                                                          | Resultado                                                                     |
| -------------------------------------------------------------- | ----------------------------------------------------------------------------- |
| Banco (`packages/database`)                                    | 63 testes, todos passando                                                     |
| API (`apps/api`)                                               | 162 testes em 11 arquivos, todos passando                                     |
| Worker (`apps/worker`)                                         | 17 testes, todos passando (inclui a rotina de alertas contra PostgreSQL real) |
| Compartilhado (`packages/shared`)                              | 16 testes, todos passando                                                     |
| E2E (`apps/contratos-web`, Playwright contra a pilha completa) | 22 testes, todos passando                                                     |
| Lint e typecheck do monorepo                                   | 21 tarefas, sem erro                                                          |

Verificação manual: com a pilha de desenvolvimento no ar, a rotina de alertas rodou com cron de um minuto, gravou 2 avisos para o contrato 001/2026 (65 dias para o fim, marco de 90) e os e-mails chegaram ao Mailpit; a execução seguinte não repetiu nada.

## Evidências do isolamento multi-tenant

- Todas as tabelas novas têm `tenant_id`, RLS forçado e chaves estrangeiras compostas `(tenant_id, id)`, então um registro nunca aponta para outro órgão.
- `contract_values` é `security_invoker`: o RLS das tabelas vale para quem consulta a visão.
- A rotina de alertas abre o contexto de cada órgão; `contracts.alert_tenants()` devolve só ids. O teste confirma que nenhum aviso liga órgão e contrato diferentes e que nenhum destinatário está fora do órgão.
- Testes da API: outro órgão recebe 404 em contrato, valores, linha do tempo, itens, documentos (lista, arquivo, versões e cancelamento), mesmo com permissão de gerenciar documentos no próprio órgão; a listagem e o CSV de outro órgão não trazem os contratos daqui; o painel do outro órgão não conta contratos nem secretarias daqui.
- Valores: sem `contracts:contract:value_read`, valores voltam `null` na listagem, no detalhe, no painel e nos indicadores, e o filtro e a ordenação por valor são ignorados.

## Problemas encontrados e como foram resolvidos

1. **`pnpm dev` da API:** o tsx não emite metadata de decorators; trocado por `@swc-node/register`.
2. **Swagger 404:** o Compose subia em produção sem `API_DOCS_ENABLED`; o ambiente de desenvolvimento passa a publicar e `/openapi.json` foi criado.
3. **Formulário em etapas perdia valores** depois de uma recusa do servidor (o React limpa o formulário ao fim da ação): o envio passou a ser manual, sem limpeza, e a tela abre a etapa do primeiro erro.
4. **Trigger de imutabilidade e RLS:** o dono das tabelas não enxerga linhas por causa do RLS forçado; o teste usa superusuário para provar que o gatilho barra UPDATE e DELETE.
5. **Formatação de dinheiro com `Number`:** substituída por formatação do texto decimal, com arredondamento meio para cima e teste para valores acima de 15 dígitos.

## Pendências e limites conhecidos

1. **Aditivos e apostilamentos:** o livro de valores já aceita acréscimo, supressão, reajuste, repactuação e revisão com origem (`source_type`, `source_id`), mas os lançamentos ainda não têm tela; entram com o módulo de aditivos. Prorrogação também depende desse módulo.
2. **Antivírus nos uploads:** continua sem varredura (tipo pelo conteúdo e limite de tamanho).
3. **Backoffice de novo órgão, consulta externa de fornecedor, rotação de chave:** seguem adiados, como no relatório da fase 03.
4. **Configuração dos alertas:** os marcos e o e-mail são ajustados pelas chaves `contratos.alertas.*` em Configurações; ainda não há tela dedicada.
5. Os testes E2E criam contratos, documentos e fornecedores marcados como teste no banco de desenvolvimento.

## Critérios de aceite

| Critério                                                | Situação                                                                                      |
| ------------------------------------------------------- | --------------------------------------------------------------------------------------------- |
| Contratos completos persistem no PostgreSQL             | Atendido (migrações 0006 a 0008 e testes do banco)                                            |
| Valores com histórico e valor vigente correto           | Atendido (livro somente de inserção, soma no banco, teste comparando o painel com SQL direto) |
| Vigência sem presumir prorrogação                       | Atendido (situação "vencido", alertas com o texto "não há prorrogação registrada")            |
| Classificação configurável                              | Atendido                                                                                      |
| Itens com cálculo decimal                               | Atendido (colunas geradas no banco)                                                           |
| Gestores e fiscais com histórico de substituição        | Atendido                                                                                      |
| Documentos versionados em object storage                | Atendido                                                                                      |
| Linha do tempo sem edição silenciosa                    | Atendido (REVOKE e gatilho)                                                                   |
| Listagem com filtros, paginação, ordenação e exportação | Atendido                                                                                      |
| Detalhe com nove abas                                   | Atendido                                                                                      |
| Painel com dados reais                                  | Atendido                                                                                      |
| Permissões no backend e isolamento por testes           | Atendido                                                                                      |
| Testes e build                                          | Atendido (seção de testes)                                                                    |

## Próximo passo sugerido

Fase 05: aditivos, apostilamentos (prorrogação, acréscimos, supressões, reajustes) e garantias, gravando no livro de valores e na linha do tempo já existentes.

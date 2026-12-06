# Relatório da fase 10: gestão documental, relatórios avançados e fluxos de trabalho

Data: 06/12/2026 · Repositório: `rallfSilva/NexContratos-` · Base: `reports/PROMPT_10_REVISADO.md` e `reports/PHASE_10_ANALYSIS.md`

A fase 10 junta, sem migrar os cadastros aprovados nas fases anteriores:

- **Gestão documental**: um índice transversal de todos os documentos (contrato, fornecedor, ata, alteração e avulsos), com busca, versões, nível de acesso, validade, temporalidade e processamento de texto.
- **Fluxo de trabalho genérico**: modelos versionados com etapas, prazos em dias úteis, designação e segregação de funções. Serve para a análise documental e para processos avulsos; os fluxos especializados (alterações e atas) ficam onde estão e aparecem listados.
- **Minhas tarefas**: uma lista única com as pendências de todos os módulos.
- **Relatórios**: central com catálogo, construtor estruturado, modelos, agendamentos com entrega por destinatário, e painel de governança.

## Decisões (todas na opção recomendada)

| Tema                          | Decisão                                                                                         |
| ----------------------------- | ----------------------------------------------------------------------------------------------- |
| D1: centralização             | Índice transversal (`contracts.document_index`) alimentado por gatilhos dos cadastros de origem |
| D2: análise documental        | Instância do fluxo genérico "Análise de documento"                                              |
| D3: alcance do motor genérico | Só documento e processo avulso; alterações e atas são listadas e linkadas                       |
| D4: OCR                       | Extração de texto sempre; OCR com Tesseract opcional (`OCR_MODE=worker`)                        |
| D5: assinatura                | Fora desta fase (ver pendências)                                                                |
| D6: eliminação                | Sem apagar arquivo: registro de destinação e listagem de eliminação com decisão                 |
| D7: tabela de emissões        | `report_issuances` única para os relatórios de todos os módulos                                 |
| D8: construtor de fluxos      | Interface estruturada (lista de etapas), sem desenho de grafo                                   |
| D9: plano                     | Módulo novo `contracts.workflows`                                                               |
| D10: NexMind AI               | Fora. Classificação e campos só por regra determinística, sem modelo                            |

## Entregas

| Entrega | PR      | Conteúdo                                                                                                                                                                                    |
| ------- | ------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 1       | #61     | Banco documental: categorias, correspondência de tipos, documentos avulsos, índice com gatilhos e preenchimento do acervo, vínculos, concessões, versão nas certidões, feriados, permissões |
| 2       | #62     | API documental e busca: central, repositório, detalhe, versões, restauração, metadados, nível de acesso, categorias e feriados                                                              |
| 3       | #63     | Processamento no worker: extração de texto, OCR opcional, campos por regra, conferência e integridade                                                                                       |
| 4       | #64     | Validade e temporalidade: alerta genérico, calendário nos alertas, guarda, elegibilidade e listagem de eliminação                                                                           |
| 5       | #65     | Motor de fluxos: modelos versionados, etapas, instâncias, tarefas, eventos, prazos, alertas e modelos padrão                                                                                |
| 6       | #66     | Minhas tarefas com as pendências de todos os módulos e a trava de quem assumiu                                                                                                              |
| 7       | #67     | Central de relatórios: catálogo, novos relatórios, CSV, cabeçalho, proteção de fórmula e emissões unificadas                                                                                |
| 8       | #68     | Construtor, modelos e agendamentos de relatórios, com entrega no worker                                                                                                                     |
| 9a e 9b | este PR | Telas documentais e calendário; minhas tarefas, fluxos, central, construtor, agendamentos, recebidos e painel de governança; mapa de fases e este relatório                                 |

## Migrações

`0020_document_management` · `0021_document_processing` · `0022_document_retention` · `0023_workflows` · `0024_task_claims` · `0025_report_issuances` · `0026_report_center` · `0027_report_builder_schedules`. Todas com RLS por órgão, gatilho de atualização e sem `DELETE` para a aplicação nas tabelas de registro.

## Rotas novas da API (`/v1`)

| Área           | Rotas                                                                                                                                                                                                                                                           |
| -------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Documentos     | `documents/overview`, `documents`, `documents/:id`, `documents/:id/file`, `PATCH documents/:id`, `archive`, `unarchive`, `links`, `grants`, `restore`; `general-documents` (inclusão, versão, cancelamento)                                                     |
| Processamento  | `documents/:id/processing`, `documents/:id/process`, `documents/process-pending`, `PATCH document-fields/:fieldId`                                                                                                                                              |
| Configuração   | `document-categories`, `document-kind-categories`, `holidays`                                                                                                                                                                                                   |
| Temporalidade  | `document-retention`, `fiscal-year-accounts`, `retention-listings` (montagem, itens, envio, decisão, cancelamento)                                                                                                                                              |
| Fluxos         | `workflow-specialized`, `workflow-definitions` (com rascunho, etapas, prévia e publicação de versão), `workflow-instances` (início, complementação, suspensão, retomada, cancelamento), `workflow-tasks/:id` (assumir, liberar, decidir, encaminhar, prorrogar) |
| Minhas tarefas | `my-tasks`, `my-tasks/:source/:id/claim`, `release`                                                                                                                                                                                                             |
| Relatórios     | `reports/catalog`, `POST reports`, `reports/export`, `reports/issuances`, `reports/verify/:code`; `report-builder/datasets`, `preview`, `export`; `report-templates`; `report-schedules` (com `runs`, `run-now`, ativar e desativar); `report-deliveries`       |
| Governança     | `governance/dashboard`                                                                                                                                                                                                                                          |

## Telas (`apps/contratos-web`)

| Tela do prompt                                  | Rota                                                                                                           | Situação                                                                                                                       |
| ----------------------------------------------- | -------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------ |
| 1. Central de gestão documental                 | `/documentos`                                                                                                  | Feita: indicadores e gráficos                                                                                                  |
| 2. Repositório e 4. pesquisa avançada           | `/documentos/repositorio`                                                                                      | Feita: filtros, busca textual, paginação                                                                                       |
| 3. Detalhe do documento                         | `/documentos/[id]`                                                                                             | Feita: abas dados, versões, vínculos, análise, processamento e histórico; arquivar, restaurar, iniciar análise, conferir campo |
| Inclusão de documento avulso                    | `/documentos/novo`                                                                                             | Feita                                                                                                                          |
| 5. Fila de processamento                        | `/documentos/processamento`                                                                                    | Feita                                                                                                                          |
| 6. Categorias e temporalidade                   | `/documentos/categorias`, `/documentos/temporalidade`                                                          | Feita: categorias editáveis; temporalidade e listagens em consulta                                                             |
| 7. Calendário institucional                     | `/calendario`                                                                                                  | Feita: feriados nacionais e do órgão                                                                                           |
| 8. Fluxos                                       | `/fluxos` (abas processos, modelos, especializados)                                                            | Feita                                                                                                                          |
| 9. Construtor de fluxo                          | `/fluxos/modelos/[id]`                                                                                         | Feita: editor de etapas, rascunho e publicação                                                                                 |
| 10. Minhas tarefas e tarefa do fluxo            | `/minhas-tarefas`, `/fluxos/[id]`, `/fluxos/novo`                                                              | Feita: assumir, liberar, decidir, encaminhar, prorrogar, complementar, suspender, cancelar                                     |
| 11. Central, construtor, agendamentos, emissões | `/inteligencia/relatorios` e subpáginas `construtor`, `agendamentos`, `entregas`, `emissoes/[id]`, `verificar` | Feita                                                                                                                          |
| 12. Dashboard de governança                     | `/inteligencia/painel`                                                                                         | Feita                                                                                                                          |

O menu ganhou Minhas tarefas e Fluxos de trabalho (Início), Gestão documental, Repositório e Calendário (Governança), Central de relatórios e Painel de governança (Inteligência). Os gráficos usam Recharts com tabela para leitores de tela.

## Permissões

Criadas e semeadas nos perfis padrão (ver `docs/security/PERMISSIONS_MATRIX.md`): `contracts:document:review`, `restricted`, `archive`, `retention`, `process`; `contracts:workflow:read`, `design`, `start`, `assign`, `cancel`; `contracts:report:read`, `build`, `schedule`. A gestão do calendário usa `core:holiday:manage` (no Core, porque os feriados valem para todos os produtos) em vez de `contracts:calendar:manage`. Não há permissão de aprovar etapa (vem da designação) nem de excluir documento.

## Testes

| Conjunto      | O que cobre na fase 10                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                   |
| ------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| Banco         | Índice por gatilho, herança de versão, aplicação sem alterar nem apagar o índice, sigilo com fundamentação, busca sem acento, isolamento de vínculos e concessões, dias úteis com feriados do órgão, cálculo da próxima execução do agendamento                                                                                                                                                                                                                                                                          |
| API           | Documentos (avulso, versões, restrito, vínculo, download auditado, acervo indexado, isolamento); processamento (idempotência, máscara de CPF); temporalidade (elegibilidade, decisão sem apagar); fluxos (segregação, devolução, encaminhar, suspender, prorrogar, versão nova sem afetar processos em curso); minhas tarefas (trava, alcance); central, construtor e agendamentos (alcance do fiscal, campo e operador recusados, proteção de fórmula); alcance dos relatórios igual ao das telas; painel de governança |
| Worker        | Extração, OCR desligado com ressalva, antivírus e integridade, alertas de documentos e fluxos, agendamento por destinatário (alcance de cada um, perda de vínculo, último destinatário desativa, falha do PDF registrada, e-mail só com link)                                                                                                                                                                                                                                                                            |
| Compartilhado | XLSX e CSV com proteção de fórmula                                                                                                                                                                                                                                                                                                                                                                                                                                                                                       |
| contratos-web | Typecheck e lint passam                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                  |
| E2E           | `documentos.spec.ts` (central, repositório, detalhe com abas, calendário) e `fluxos-relatorios.spec.ts` (minhas tarefas, fluxos, central, prévia do construtor, agendamentos, painel)                                                                                                                                                                                                                                                                                                                                    |

Rodadas locais antes deste PR: banco 137 testes, API 389, worker 66 e pacote compartilhado 19, todos passando. O e2e roda no CI.

## O que depende de configuração externa

| Item       | Situação                                                                                                                                                                           |
| ---------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| OCR        | Implementado e testado com OCR desligado. Ligar com `OCR_MODE=worker`; a imagem do worker já traz Tesseract (`por`) e Poppler. Não foi validado com documentos digitalizados reais |
| SMTP       | O e-mail dos agendamentos só leva o link. Precisa de `SMTP_HOST`, `SMTP_PORT`, `SMTP_TLS` e credenciais de produção; testado com o servidor de desenvolvimento                     |
| PDF        | Gerado pelo Chromium do worker (`CHROMIUM_PATH`). Sem ele, a entrega em PDF falha com motivo e XLSX e CSV continuam                                                                |
| Logotipo   | O cabeçalho usa o brasão só se o órgão tiver um cadastrado                                                                                                                         |
| Assinatura | Não implementada nesta fase (D5)                                                                                                                                                   |

## Pendências e limites conhecidos

- **Assinatura** (D5): o registro de documento assinado fora (signatário, data, verificação no validador do ITI) não foi feito.
- Telas só de consulta, com a ação disponível pela API: montagem e decisão da listagem de eliminação, prestação de contas por exercício, correspondência entre tipos e categorias, vínculos e concessões de acesso do documento, edição de metadados e nova versão de documento avulso.
- Edição de um agendamento existente pela tela (a API aceita `PATCH /v1/report-schedules/:id`); a tela cria, ativa, desativa e gera na hora.
- O e2e não exercita a decisão de etapas nem a entrega agendada de ponta a ponta; essas regras estão nos testes de integração e do worker.
- Indicadores e NexMind AI seguem como "Em desenvolvimento".

## Riscos

- O índice depende dos gatilhos dos cadastros de origem: um cadastro novo de documento precisa ganhar o seu gatilho, ou fica fora da busca.
- Agendamentos com muitos destinatários geram um arquivo por pessoa; o worker processa um agendamento por vez com `skip locked`. Em mais de uma réplica, deixe `REPORT_SCHEDULES_ENABLED` em uma só.
- OCR em lote pode pesar no worker; os limites de páginas e tempo por arquivo estão no `.env.example`.

## Roteiro de homologação

1. Entrar como setor de contratos, abrir **Gestão documental**, conferir os indicadores e procurar um termo com e sem acento no repositório.
2. Incluir um documento avulso, abrir o detalhe, enviar nova versão pela API ou restaurar a anterior e conferir a aba Versões.
3. Marcar um documento como restrito e conferir que um fiscal não o vê no repositório, na busca nem no painel.
4. Na aba Análise, iniciar a análise; em **Minhas tarefas**, assumir a etapa com outra pessoa, pedir complementação e aprovar. Conferir que quem pediu não decide.
5. Em **Fluxos > Modelos**, criar um rascunho, mudar uma etapa e publicar; conferir que o processo já iniciado segue a versão anterior.
6. Cadastrar um feriado do órgão no **Calendário** e conferir o prazo de uma tarefa que cai nele.
7. Na **Central de relatórios**, emitir um PDF, baixar o XLSX e conferir o código na página Verificar.
8. No **Construtor**, montar uma prévia, salvar como modelo e, em **Modelos e agendamentos**, agendar para duas pessoas e usar "Gerar agora". Conferir em **Recebidos** que cada uma recebeu o seu arquivo com o próprio alcance.
9. Remover a permissão de relatórios de um destinatário e gerar de novo: ele sai da lista e o responsável é avisado.
10. Abrir o **Painel de governança** com perfis diferentes e comparar os números.

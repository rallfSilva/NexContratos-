# Central de relatórios (fase 10)

A central fica em **Inteligência → Relatórios**. Ela junta, por categoria, os relatórios que já existiam e os novos.

## Catálogo

`GET /v1/reports/catalog` devolve sete categorias: contratos, execução e financeiro, fiscalização, alterações, atas, documentos e tarefas. Cada item traz:

- os formatos;
- se exige escolher um contrato;
- se quem consulta tem acesso, isto é, se o módulo está ativo e a pessoa tem a permissão da área;
- a rota de emissão.

Os relatórios que já existiam continuam sendo emitidos pelas rotas e telas das suas áreas:

| Área                | Relatórios | Rota                             |
| ------------------- | ---------- | -------------------------------- |
| Financeiro          | 6          | `/v1/finance/reports`            |
| Fiscalização        | 5          | `/v1/inspection-reports`         |
| Alterações          | 2          | `/v1/change-reports`             |
| Atas                | 6          | `/v1/price-registration-reports` |
| Minuta de documento | 1          | `/v1/contract-changes/:id/draft` |

Os 22 relatórios novos são emitidos pela central:

| Categoria  | Relatórios                                                                                                                                                                 | Leitura exigida                                                    |
| ---------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------ |
| Contratos  | relação geral; por situação, fornecedor, unidade gestora e modalidade; a vencer (`days`, padrão 90); histórico do contrato                                                 | `contracts:contract:read` ou `read_assigned`                       |
| Execução   | medições; glosas; retenções (totais por tipo e lançamentos)                                                                                                                | fiscalização (medições) ou `contracts:finance:read`                |
| Documentos | por categoria; vencidos; análise pendente; em análise; versões; do contrato                                                                                                | `contracts:document:read`, com o nível de acesso de cada documento |
| Tarefas    | em andamento; vencidas; tempo médio por etapa (fluxo genérico e alterações); parados (`days`, padrão 15; fluxo genérico e alterações); concluídos; aprovações e devoluções | `contracts:workflow:read`, com a visibilidade do processo          |

A montagem fica em `@nexmind/database/reports` (`buildGeneralReport`). Ela é a mesma para o PDF no worker e para o XLSX e o CSV na API. Filtros: entidade, contrato, período e dias.

## Emissão e formatos

- **PDF**: `POST /v1/reports` registra a emissão em `report_issuances` e publica `contracts.report.requested`. O worker gera o arquivo com:
  - o timbre do órgão e da entidade, com o brasão apenas se houver um cadastrado;
  - título, data e hora, responsável, filtros e período;
  - paginação no rodapé e código de verificação.

  O alcance de quem pediu (ids de contratos, documentos ou processos visíveis) é congelado nos filtros, para que o worker leia exatamente o mesmo. Acima de 20 mil registros visíveis, a API pede um filtro.

- **XLSX e CSV**: `GET /v1/reports/export?format=xlsx|csv` gera o arquivo na hora, com os mesmos dados. O cabeçalho traz órgão, entidade, relatório, filtros, data e hora e responsável. O CSV sai em UTF-8 com BOM, separador `;`, decimal com vírgula e datas em DD/MM/AAAA.
- **Proteção contra fórmula**: texto que começa com `=`, `+`, `-`, `@`, tabulação ou retorno de carro recebe um apóstrofo, tanto no CSV quanto no XLSX (`@nexmind/shared/spreadsheet`, usado pela API e pelo worker). Valores só numéricos ficam como estão.

## Emissões (decisão D7)

A tabela `contracts.inspection_reports` passou a se chamar `contracts.report_issuances` (migração `0025`), porque guarda as emissões de todas as áreas. A visão `contracts.inspection_reports`, somente leitura e com `security_invoker`, mantém o nome antigo para consultas externas.

Restrições, índices, gatilhos e RLS foram com a tabela. Os erros dos gatilhos passam a citar `report_issuances_*`, e o histórico dos registros grava `record_type = 'report_issuances'` daqui em diante.

- `GET /v1/reports/issuances` lista as emissões da própria pessoa. Com `scope=todas`, lista as de todas as pessoas, o que exige `core:audit:read`.
- `GET /v1/reports/issuances/:id/file` baixa o PDF, só para quem pediu.
- `GET /v1/reports/verify/:code` confere qualquer código do órgão. A resposta mostra título, tipo, data e quem pediu, sem filtros e sem o arquivo.
- A conferência também aceita os códigos dos PDFs entregues por agendamento. Nesse caso, a resposta traz o nome do agendamento, a data da entrega e o destinatário.

## Construtor (decisão D8)

O construtor é estruturado. Os conjuntos de dados ficam **definidos no código** (`@nexmind/database/reports`, `builder.ts`):

| Conjunto     | Módulo               | Leitura exigida                                |
| ------------ | -------------------- | ---------------------------------------------- |
| Contratos    | contracts.core       | `contracts:contract:read` (ou `read_assigned`) |
| Itens        | contracts.core       | `contracts:contract:read`                      |
| Fornecedores | contracts.core       | `contracts:supplier:read`                      |
| Empenhos     | contracts.finance    | `contracts:finance:read`                       |
| Pagamentos   | contracts.finance    | `contracts:finance:read`                       |
| Ocorrências  | contracts.inspection | `contracts:inspection:read`                    |
| Documentos   | contracts.documents  | `contracts:document:read`                      |
| Tarefas      | contracts.workflows  | `contracts:workflow:read`                      |

Cada campo tem chave, rótulo, tipo e uma expressão SQL fixa. Campos de valor exigem `contracts:contract:value_read`.

A tela envia só chaves e valores: campos, filtros (operador por tipo), agrupamento com contagem e somas, ordenação, período e limite de até 5.000 linhas. Nenhum SQL, nome de coluna ou expressão vem de fora. Os valores vão como parâmetros, e chave, operador ou valor fora do formato voltam com erro 422 no campo.

A consulta roda na transação do órgão (RLS) com o alcance de quem lê, calculado por `computeReportScope`. É o mesmo cálculo da central e do worker.

| Rota                              | Permissão                | O que faz                                                   |
| --------------------------------- | ------------------------ | ----------------------------------------------------------- |
| `GET /v1/report-builder/datasets` | `contracts:report:read`  | Conjuntos, disponibilidade e campos liberados para a pessoa |
| `POST /v1/report-builder/preview` | `contracts:report:build` | Até 200 linhas                                              |
| `POST /v1/report-builder/export`  | `contracts:report:build` | XLSX ou CSV na hora, com cabeçalho                          |

## Modelos

Um modelo guarda **só a definição**: a do construtor ou um pedido da central com seus filtros. Compartilhar (`shared`) mostra o modelo a quem tem a central no órgão. Quem roda um modelo vê apenas o próprio alcance.

Ao salvar, a definição é conferida com o acesso de quem salva. Só o dono altera ou arquiva. Arquivar desativa os agendamentos do modelo, e não há exclusão física.

Rotas: `GET`, `POST` e `PATCH /v1/report-templates`, `POST /v1/report-templates/:id/archive` e `POST /v1/report-templates/:id/run` (prévia).

## Agendamentos

`POST /v1/report-schedules` exige `contracts:report:schedule`. As opções são:

- **Frequência**: diária, semanal (dia da semana), mensal (dia 1 a 28) ou a cada N dias, na hora local do órgão.
- **Formato**: PDF, XLSX ou CSV.
- **Destinatários**: de 1 a 100 vínculos ativos do órgão.
- **E-mail**: opcional, só com o link.

Só o responsável altera, ativa, desativa ou antecipa (`run-now`) um agendamento. `GET /v1/report-schedules/:id/runs` mostra as execuções e as entregas de cada destinatário.

**Worker.** Uma volta do BullMQ (`report-schedules`, a cada `REPORT_SCHEDULES_EVERY_S` segundos, padrão 300) percorre os órgãos. Os agendamentos vencidos são travados com `for update skip locked`, então várias réplicas não duplicam a execução. A próxima execução é marcada antes de gerar. Para cada destinatário:

1. Confere vínculo ativo, `contracts:report:read`, módulo e leitura da área. Para os relatórios da central com contrato, confere também se o contrato está no alcance.
2. Gera o arquivo **com o alcance do destinatário** naquele momento, na transação dele. O PDF sai no papel timbrado, com código de verificação próprio.
3. Guarda o arquivo (`core.files`), registra a entrega (`report_deliveries`) e avisa no sistema com link para **Inteligência > Relatórios > Entregas**.
4. Envia o e-mail só com o link, nunca com o arquivo. Isso exige `SMTP_TLS` (`tls` ou `starttls`) com `SMTP_USER` e `SMTP_PASS`. Sem isso, o aviso fica só no sistema.

Quem perdeu o vínculo, a permissão ou o módulo recebe a entrega com situação `sem_permissao` e **sai da lista**, e o responsável é avisado. Se era o último destinatário, o agendamento é desativado.

Falhas de geração (por exemplo, sem Chromium) ficam na entrega e na execução, com o motivo.

`GET /v1/report-deliveries` lista os relatórios agendados recebidos pela pessoa. `GET /v1/report-deliveries/:id/file` baixa o arquivo, e só o destinatário pode fazer isso.

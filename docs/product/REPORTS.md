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
- **Proteção contra fórmula**: texto que começa com `=`, `+`, `-`, `@`, tabulação ou retorno de carro recebe um apóstrofo, tanto no CSV quanto no XLSX (`common/spreadsheet-safety.ts`). Valores só numéricos ficam como estão.

## Emissões (decisão D7)

A tabela `contracts.inspection_reports` passou a se chamar `contracts.report_issuances` (migração `0025`), porque guarda as emissões de todas as áreas. A visão `contracts.inspection_reports`, somente leitura e com `security_invoker`, mantém o nome antigo para consultas externas.

Restrições, índices, gatilhos e RLS foram com a tabela. Os erros dos gatilhos passam a citar `report_issuances_*`, e o histórico dos registros grava `record_type = 'report_issuances'` daqui em diante.

- `GET /v1/reports/issuances` lista as emissões da própria pessoa. Com `scope=todas`, lista as de todas as pessoas, o que exige `core:audit:read`.
- `GET /v1/reports/issuances/:id/file` baixa o PDF, só para quem pediu.
- `GET /v1/reports/verify/:code` confere qualquer código do órgão. A resposta mostra título, tipo, data e quem pediu, sem filtros e sem o arquivo.

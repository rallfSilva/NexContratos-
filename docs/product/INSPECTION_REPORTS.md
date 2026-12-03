# Relatórios da fiscalização (fase 05)

Relatórios em PDF emitidos a partir dos registros da fiscalização do contrato.

| Tipo           | Alvo                 | Conteúdo                                                                 |
| -------------- | -------------------- | ------------------------------------------------------------------------ |
| `inspecao`     | inspeção             | dados da inspeção, roteiro respondido, ocorrências, fotos e evidências   |
| `ocorrencia`   | ocorrência           | descrição, histórico, providências, comunicações e evidências            |
| `providencias` | contrato             | providências do período, com prazos e situação                           |
| `fotografico`  | inspeção ou contrato | fotos (até 60) com data, autor, hash e local quando autorizado           |
| `consolidado`  | contrato             | inspeções, ocorrências, providências, comunicações e medições do período |

## Como funciona

1. `POST /v1/inspection-reports` grava o pedido como `pendente`, com o código de verificação
   (`XXXX-XXXX-XXXX-XXXX`, sem 0/O e 1/I) e publica `contracts.report.requested` no outbox.
2. O worker (fila `reports`) lê os dados com o contexto do órgão (RLS), monta o HTML (timbre com
   brasão, nome, CNPJ e município do órgão) e imprime em A4 no Chromium, **sem rede e sem
   JavaScript**: imagens entram embutidas (data URI) e qualquer outro pedido é bloqueado.
3. O PDF vai para o bucket como arquivo do órgão (`core.files`, com SHA-256) e o relatório passa a
   `emitido`; quem pediu recebe aviso no sistema. Esgotadas as tentativas (3), fica `falhou`, com
   o motivo, e quem pediu é avisado.

O mesmo relatório (tipo, alvo, período e filtros) pedido de novo vira **nova versão**, que aponta
a anterior (`supersedesId`). Enquanto há uma emissão pendente da mesma série, o pedido devolve a
pendente. Relatórios emitidos não mudam (colunas congeladas no banco).

## Autenticidade

Os documentos **não têm assinatura digital** e dizem isso no corpo e no rodapé de cada página.
A autenticidade é conferida em `GET /v1/inspection-reports/verify/:code`, dentro do órgão e só
para quem vê o contrato; a resposta também informa se existe versão mais nova. Consultas e
downloads ficam na auditoria.

## Brasão do órgão

`PUT /v1/organization/coat-of-arms` (multipart `arquivo` + `reason`, PNG ou JPEG até 1 MB,
permissão `core:settings:update`) guarda o brasão em `identidade.brasao`. `GET` devolve a imagem
para qualquer pessoa do órgão; `DELETE` (com motivo) remove. A rota genérica
`PUT /v1/settings/:key` recusa `identidade.brasao` (409), para ninguém apontar o brasão para outro
arquivo do órgão. Na tela, o brasão fica em Configurações.

## Operação

- O worker procura o Chromium em `CHROMIUM_PATH` ou nos caminhos comuns
  (`/usr/bin/chromium-browser`, `/usr/bin/chromium`, `/usr/bin/google-chrome`). A imagem Docker do
  worker já instala Chromium e as fontes DejaVu e Noto.
- `S3_BUCKET` deve ser o mesmo da API. `REPORT_TIMEOUT_MS` limita cada impressão (padrão 60 s).
- Imagens: até 10 MB cada e 60 MB no total por relatório; HEIC e arquivos ainda em verificação
  antivírus aparecem só na lista de evidências.

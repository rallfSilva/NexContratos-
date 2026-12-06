# Relatório da fase 11: integração PNCP (gestão de contratos)

Data: 06/12/2026 · Repositório: `rallfSilva/NexContratos-` · Base: `reports/PROMPT_11_REVISADO.md` e `reports/PHASE_11_ANALYSIS.md`

A fase 11 publica no PNCP o que nasce na gestão de contratos e consulta o que já está publicado. Por decisão do produto ficaram fora PCA, contratações (editais), empenho, termo de rescisão e outros conectores. A credencial do PNCP ainda não existe; tudo que depende dela está pronto e marcado como **pendente de credencial**.

## Decisões

| Tema                       | Decisão                                                                                           |
| -------------------------- | ------------------------------------------------------------------------------------------------- |
| D1: credencial             | Uma credencial da plataforma NexMind por ambiente, mais a autorização registrada de cada entidade |
| D2: o que publicar         | Contrato, termo, documentos, ata e instrumento de cobrança; empenho depois                        |
| D3: PCA e contratações     | Fora                                                                                              |
| D4: outros conectores      | Fora                                                                                              |
| D5: produção               | A NexMind libera por cliente, depois dos testes em treinamento                                    |
| D6: importação             | Entra como rascunho, ou vínculo com contrato existente                                            |
| D7: segregação             | Em produção, quem prepara não autoriza                                                            |
| D8: termo de rescisão      | Fora                                                                                              |
| D9: onde fica a credencial | Variáveis de ambiente do worker                                                                   |
| D10: consultas             | API pública de produção                                                                           |

## Entregas

| Entrega | PR  | Conteúdo                                                                                                                                 |
| ------- | --- | ---------------------------------------------------------------------------------------------------------------------------------------- |
| 0 a 3   | #70 | Cliente do PNCP e simulador, banco, conexão, autorizações, teste de conexão, tabelas de domínio, correspondências, consulta e importação |
| 4       | #71 | Montagem dos conteúdos, pendências, preparação, revalidação, autorização com hash e segregação, dados da contratação na ata              |
| 5       | #72 | Envio pelo worker, arquivo, classificação dos resultados, incerteza e reconciliação, notificações                                        |
| 6       | #73 | Telas: configuração, consulta, central, operação, PNCP do contrato, ata e Painel NexMind                                                 |
| 7       | #74 | Documentação e este relatório                                                                                                            |

## Migrações

`0028_pncp_references` · `0029_integrations_pncp` · `0030_pncp_ata_purchase`. Tabelas com RLS por órgão; as colunas de liberação de produção só mudam pelo papel `nexmind_platform` (gatilho `core.integration_production_guard`).

## Rotas novas da API (`/v1`)

| Área         | Rotas                                                                                                                       |
| ------------ | --------------------------------------------------------------------------------------------------------------------------- |
| Configuração | `pncp/connection`, `pncp/authorizations` (e `revoke`), `pncp/health-checks`, `pncp/domains` (e `refresh`), `pncp/mappings`  |
| Consulta     | `pncp/purchases/:cnpj/:year/:sequence`, `pncp/published-contracts`, `POST pncp/import/contracts`                            |
| Publicação   | `pncp/operations` (preparar e listar), `:id`, `:id/revalidate`, `:id/authorize`, `:id/cancel`, `pncp/contracts/:contractId` |
| Plataforma   | `platform/integrations/pncp`, `.../:tenantId/production`, `.../production/revoke`                                           |

## Situação de cada parte

### Implementado e testado contra o simulador

Os testes usam `FakePncp`, que reproduz os endpoints do manual 2.6, nunca o PNCP real.

| Parte                                                                                                          | Testes                                    |
| -------------------------------------------------------------------------------------------------------------- | ----------------------------------------- |
| Cliente, login com token em memória, parsers                                                                   | `pncp.test.ts` (10)                       |
| Montagem dos conteúdos e checagem de arquivo                                                                   | `payloads.test.ts` (6)                    |
| Teste de conexão (sem credencial, senha errada, sem autorização, CNPJ fora dos entes, OK, PNCP fora) e tabelas | `health.test.ts` (6)                      |
| Configuração, autorizações, correspondências, liberação de produção                                            | `pncp-settings.integration.test.ts` (7)   |
| Consulta e importação (vínculo e rascunho)                                                                     | `pncp-consulta.integration.test.ts` (5)   |
| Preparação, pendências, autorização, hash, segregação                                                          | `pncp-operations.integration.test.ts` (6) |
| Envio, arquivo, rejeição, falha, incerteza, reconciliação                                                      | `transmit.test.ts` (8)                    |

As telas passaram por typecheck e lint; não há teste de ponta a ponta para elas nesta fase.

### Pendente de credencial

Sem as variáveis `PNCP_*` no worker, estas partes param em "pendente de credencial", sem erro:

- teste de conexão;
- atualização das tabelas de domínio autenticadas;
- envio de qualquer operação.

Consulta e importação funcionam sem credencial, porque usam a API pública.

### Pendente de teste no treinamento

Itens montados pelo manual que só se confirmam no PNCP real:

1. O endereço `/v1/tipos-instrumentos-cobranca` da tabela de tipos de instrumento de cobrança.
2. A inclusão do contrato em JSON seguida do envio do arquivo em `<Location>/arquivos` (o manual também admite multipart).
3. O preenchimento de `partesEnvolvidas` na inclusão da ata.
4. Os campos do termo de contrato: qualificações, valor acrescido e prazo acrescido.
5. Os textos de erro do PNCP, que hoje são mostrados como chegam.
6. A busca de reconciliação pelas listas (contratos da contratação, termos e atas), que depende do formato real das listas.

## Pendências e limites

- **Divergência**: a coluna `divergent` existe e a reconciliação a limpa, mas ainda não há tarefa periódica que compare o publicado com o cadastro.
- **Empenho e termo de rescisão**: fora desta fase (D2 e D8).
- **Painel NexMind**: a liberação de produção é a primeira ação de escrita do painel. A evidência e o responsável ficam na própria conexão; a trilha de auditoria geral da plataforma continua pendente desde a fundação.
- **Testes de tela**: sem Playwright para as telas novas.

## Como ativar quando a credencial chegar

1. Preencher `PNCP_TREINAMENTO_LOGIN` e `PNCP_TREINAMENTO_PASSWORD` no cofre do worker e reiniciá-lo.
2. Em cada cliente: registrar a autorização das entidades e rodar o teste de conexão.
3. Testar no treinamento os itens da seção anterior.
4. Preencher as variáveis de produção e liberar produção no Painel NexMind.

Guia completo em [PNCP.md](../product/PNCP.md); segredos em [SECRETS.md](../security/SECRETS.md).

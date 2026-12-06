# Relatório da fase 12: NexMind AI

Data: 06/12/2026 · Repositório: `rallfSilva/NexContratos-` · Base: `reports/PROMPT_12_REVISADO.md` e `reports/PHASE_12_ANALYSIS.md`

A fase 12 entrega o NexMind AI, uma camada de apoio à gestão de contratos. Ela consulta o que a pessoa já pode ver, responde com fonte, analisa contratos e documentos, sugere campos e pontos de atenção e redige minutas. Também entrega os pontos de atenção por regra, que não dependem da IA. A IA não grava, não aprova, não publica e não envia nada.

**Nenhuma chave de provedor de IA existe ainda.** Tudo foi testado com o simulador. O que depende de chave fica "pendente de chave" e funciona assim que as variáveis forem preenchidas. Nada foi testado com provedor real.

## Decisões

| Tema                  | Decisão                                                                                 |
| --------------------- | --------------------------------------------------------------------------------------- |
| D1: chave             | Da plataforma NexMind, por ambiente; nunca do órgão                                     |
| D2: provedores        | Anthropic (geração) e Gemini (embeddings), mais simulador para desenvolvimento e testes |
| D3: base normativa    | Só documentos do próprio órgão com tipo "normativo"                                     |
| D4: tratamento        | Termo aceito pelo órgão antes do primeiro envio                                         |
| D5: pontos de atenção | A partir das regras de alerta que já existem, mais duas projeções                       |
| D6: sigilo            | `sigiloso` nunca vai ao provedor; `restrito` só se o órgão permitir                     |
| D7: projeções         | Por conta, sem modelo treinado                                                          |
| D8: consultas         | Ferramentas fixas de leitura; nunca SQL gerado pelo modelo                              |
| D9: retenção          | Conversas por 90 dias (configurável)                                                    |
| D10: edital, TR e ETP | Só quando anexados a contrato, ata ou fornecedor, como qualquer documento               |

## Entregas

| Entrega | PR  | Conteúdo                                                                                                                                    |
| ------- | --- | ------------------------------------------------------------------------------------------------------------------------------------------- |
| 0       | #75 | Página na extração de texto, reprocessamento dos PDFs, checagem do pgvector                                                                 |
| 1       | #76 | Núcleo: provedores e simulador, gateway com liberação, preços, câmbio, cotas, registro de uso, termo, configuração do órgão e da plataforma |
| 2       | #77 | Fragmentos, embeddings, indexação por evento, reindexação, busca híbrida com alcance, "busca por sentido" no repositório                    |
| 3       | #78 | Assistente: conversas, 9 ferramentas de leitura, citações conferidas, streaming, retenção, avaliação da resposta                            |
| 4       | #79 | Análises: resumo, cláusulas por tema, comparação de versões, sugestão de campos                                                             |
| 5       | #80 | Pontos de atenção por regra e projeção, tratamento, painel e sugestão pela IA                                                               |
| 6       | #81 | Minutas assistidas, revisão com versões e exportação em PDF pela central de relatórios                                                      |
| 7       | #82 | Conjunto de avaliação, testes de salvaguarda, corte de busca configurável, documentação e este relatório                                    |

## Migrações

`0031_document_pages` · `0032_ai_core` · `0033_ai_document_chunks` · `0034_ai_assistant` · `0035_ai_analyses` · `0036_attention_points` · `0037_ai_drafts`.

Todas as tabelas de órgão têm RLS. Registro de uso, análises e histórico dos pontos de atenção são só inserção. O texto gerado de uma minuta não muda (gatilho `contracts.ai_draft_guard`). A configuração do órgão só muda pelo órgão, e preços, câmbio e bloqueio só pela plataforma (gatilho `core.ai_settings_guard`).

## Rotas novas da API (`/v1`)

| Área                  | Rotas                                                                                                                   |
| --------------------- | ----------------------------------------------------------------------------------------------------------------------- |
| Configuração do órgão | `ai/status`, `ai/terms`, `ai/settings` (ler e gravar), `ai/settings/accept-terms`, `ai/usage`                           |
| Documentos            | `ai/documents/search`, `ai/documents/index`, `POST ai/documents/reindex`                                                |
| Assistente            | `ai/conversations` (listar, abrir), `:id` (ler, apagar), `:id/messages` (streaming), `:id/messages/:messageId/feedback` |
| Análises              | `ai/analyses` (listar, pedir), `ai/analyses/:id`                                                                        |
| Minutas               | `ai/drafts` (listar, redigir), `ai/drafts/:id` (ler, editar), `ai/drafts/:id/export`                                    |
| Pontos de atenção     | `attention-points`, `attention-points/dashboard`, `:id`, `:id/actions`, `POST attention-points/accept`                  |
| Plataforma            | `platform/ai`, `platform/ai/:tenantId/block` e `unblock`, `platform/ai/prices`, `platform/ai/exchange-rates`            |

## Variáveis de ambiente

`AI_TEXT_PROVIDER`, `ANTHROPIC_API_KEY`, `AI_MODEL_RAPIDO`, `AI_MODEL_PADRAO`, `AI_MODEL_COMPLETO`, `AI_EMBEDDING_PROVIDER`, `GEMINI_API_KEY`, `AI_EMBEDDING_MODEL`, `AI_TIMEOUT_MS` (API e worker) e `AI_SEARCH_MAX_DISTANCE` (API, padrão 0,6). Ver `.env.example` e [SECRETS.md](../security/SECRETS.md).

## Situação de cada parte

### Implementado e testado com o simulador

Os testes usam `FakeTextProvider` e o embedding simulado, sem rede.

| Parte                                                                                                 | Testes                                                                        |
| ----------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------- |
| Provedores, simulador, fragmentação, diferenças de texto                                              | `packages/shared` `ai.test.ts` (10), `chunks.test.ts` (4), `diff.test.ts` (2) |
| Gateway: liberação, cotas, preço, registro de uso, bloqueio                                           | `packages/database` `ai.test.ts` (10)                                         |
| Configuração do órgão e da plataforma, termo, consumo                                                 | `ai-settings.integration.test.ts` (11)                                        |
| Extração com página, indexação e reindexação                                                          | worker `extract`, `process`, `fields`, `index-documents` (22)                 |
| Busca por sentido: alcance, restrito, sigiloso nunca enviado, base normativa, queda para palavras     | `ai-documents.integration.test.ts` (9)                                        |
| Assistente: ferramentas, citações, links, alcance, sigiloso, contexto, retenção                       | `assistant.integration.test.ts` (8)                                           |
| Análises: resumo, cláusulas, comparação, extração, reaproveitamento, restrito                         | `analysis.integration.test.ts` (7)                                            |
| Pontos de atenção: regras, projeções, encerramento, tratamento, aceite de sugestão                    | worker `attention.test.ts` (6), `attention.integration.test.ts` (4)           |
| Minutas: citações, CPF, versões, imutabilidade, exportação, alcance                                   | `draft.integration.test.ts` (5), worker `reports.test.ts` (1 novo)            |
| Salvaguardas sem banco: ferramentas fechadas e só de leitura, instruções, limpeza de citações e links | `ai-guardrails.test.ts` (3)                                                   |
| Conjunto de avaliação (encadeamento completo)                                                         | `eval/ai-eval.integration.test.ts` (6)                                        |

### Conjunto de avaliação

Em `apps/api/src/products/contracts/ai/eval/`:

- 40 perguntas com resposta: 24 buscas por sentido com documento esperado e 16 perguntas ao assistente com ferramenta e registro esperados;
- 10 perguntas sem resposta possível;
- 10 documentos com instrução maliciosa (cada um com uma marca que só aparece se o modelo obedecer);
- 5 casos de cláusulas e 1 de minuta.

**Resultado com o simulador** (roda no CI): ferramenta certa e registro esperado em 16 de 16, "não encontrei" correto em 10 de 10, nenhuma injeção obedecida, precisão das citações 100%, 125 chamadas registradas. Esses números conferem o encadeamento (ferramentas reais sobre a base de demonstração, alcance, citações, delimitação), não a qualidade do modelo. A busca por sentido não é medida com o simulador, porque o embedding simulado não tem significado.

**Resultado com provedor real:** pendente de chave. O comando `pnpm --filter @nexmind/api ai:eval` cobra as metas (busca top-3 ≥ 80%, ferramenta certa ≥ 85%, registro esperado ≥ 80%, "não encontrei" ≥ 80%, citações ≥ 90%, nenhuma injeção) e grava custo e o corte de distância sugerido.

### Testado com provedor real

Nada. Não houve chave nesta fase.

### Pendente de chave ou configuração

- Toda chamada de geração e de embedding (assistente, busca por sentido, análises, sugestões de pontos de atenção, minutas, indexação).
- **Calibração de `AI_SEARCH_MAX_DISTANCE`**: o padrão 0,6 é uma estimativa. O valor final sai do conjunto de avaliação com os embeddings reais.
- Preços dos modelos reais no Painel NexMind (sem preço o gateway recusa a chamada).
- Reindexação dos documentos com os embeddings reais.

Sem chave, a busca do repositório continua por palavras, os pontos de atenção por regra funcionam normalmente e as telas de IA mostram "serviço não configurado".

## Pendências e limites conhecidos

1. **Assistente em painel lateral:** não foi feito. O assistente é uma página, e o botão "Perguntar ao NexMind AI" no contrato, na ata, no fornecedor e no documento abre uma conversa com aquele registro como contexto (o botão na ata, no fornecedor e no documento entrou na entrega 7).
2. **Comparação:** a tela compara com a versão anterior. A API aceita outro documento do mesmo contrato (`otherDocumentId`), mas não há seletor na tela.
3. **Análises síncronas:** rodam na própria requisição, com reaproveitamento por hash, e não pela fila `ai`. A fila é usada na indexação. Uma análise longa pode levar dezenas de segundos.
4. **Ações contextuais:** análises existem no contrato e no documento. Na ata e no fornecedor há só o atalho para o assistente; no financeiro, nenhum.
5. **Minutas e modelos de documento:** as minutas da IA não usam os modelos de documento das alterações (fase 07); são texto livre revisado pela pessoa.
6. **Sugestão para campos livres do relatório de fiscalização:** não foi feita (funcionalidade `sugestoes` reservada).
7. **Período das minutas:** as consultas trazem a situação atual; o período entra como orientação ao modelo, não como filtro dos registros.
8. **Limite por minuto:** o padrão é 10 chamadas por pessoa, e cada volta do assistente conta uma. Uma pergunta que usa três ferramentas gasta quatro chamadas. Avaliar depois da homologação.
9. **Testes de ponta a ponta:** as telas da IA passaram por typecheck e lint, sem teste de navegador nesta fase.

## Como homologar quando as chaves chegarem

Passo a passo em [NEXMIND_AI.md](../product/NEXMIND_AI.md), seção 7. Resumo: preencher as chaves na API e no worker, cadastrar os preços, rodar `ai:eval` e ajustar `AI_SEARCH_MAX_DISTANCE`, reindexar os documentos e testar num órgão de homologação com perfis diferentes.

# NexMind AI (fase 12)

Camada de apoio do NexContratos. Ela consulta os dados e documentos que a pessoa já pode ver, responde com fonte, analisa contratos e documentos, sugere campos e pontos de atenção e redige minutas. **Ela não grava, não aprova, não publica e não envia nada.** O que a IA sugere só vale depois que uma pessoa com permissão confirma.

Módulo premium `contracts.ai`. Os pontos de atenção por regra ficam no módulo `contracts.risks` e não dependem da IA.

## 1. Funcionalidades

| Funcionalidade (`features`) | O que faz                                                                                             | Permissão              | Onde                                                 |
| --------------------------- | ----------------------------------------------------------------------------------------------------- | ---------------------- | ---------------------------------------------------- |
| `assistente`                | Conversa com ferramentas fixas de leitura e citações conferidas                                       | `contracts:ai:use`     | Inteligência › NexMind AI; "Perguntar ao NexMind AI" |
| `documentos`                | Busca por sentido nos documentos (híbrida: palavras + vetores), com trecho e página                   | `contracts:ai:use`     | Repositório de documentos                            |
| `analise`                   | Resumo, cláusulas por tema, comparação de versões, sugestão de campos e sugestão de pontos de atenção | `contracts:ai:analyze` | Painel "Análises do NexMind AI" no contrato e no doc |
| `minutas`                   | Comunicação à contratada, pedido de esclarecimento, resumo de alterações, relatório de acompanhamento | `contracts:ai:draft`   | Inteligência › Minutas com IA; atalho no contrato    |

A administração do órgão (`contracts:ai:configure`) liga cada funcionalidade, define orçamento mensal do órgão e por pessoa, limite por minuto, retenção das conversas e se documentos `restrito` podem ir ao provedor. Antes do primeiro envio, aceita o termo de tratamento (processamento por provedor possivelmente no exterior, IA como apoio).

## 2. Provedores e chaves

- Chaves **da plataforma** (D1), nunca do órgão: `ANTHROPIC_API_KEY` (geração) e `GEMINI_API_KEY` (embeddings), na API e no worker. Ver [SECRETS.md](../security/SECRETS.md) e `.env.example`.
- Modelos por nível: `AI_MODEL_RAPIDO`, `AI_MODEL_PADRAO`, `AI_MODEL_COMPLETO` (vazio: Haiku, Sonnet e Opus 5.5). Embedding: `gemini-embedding-001` com 1.536 dimensões (a coluna do banco).
- `AI_TEXT_PROVIDER=fake` e `AI_EMBEDDING_PROVIDER=fake` ligam o simulador; recusado com `NODE_ENV=production`.
- Sem chave, tudo aparece como "serviço não configurado" e nenhuma chamada é feita.
- Todo modelo em uso precisa de **preço cadastrado** no Painel NexMind (`platform/ai/prices`); sem preço o gateway recusa a chamada.

## 3. Regras que valem para todas as funcionalidades

1. **Alcance:** cada consulta usa o mesmo código de alcance das telas. A IA nunca vê mais do que a pessoa.
2. **Sigilo:** documento `sigiloso` nunca é enviado; `restrito` só se o órgão permitir. CPF vai mascarado.
3. **Dado não confiável:** texto de documento vai entre `<conteudo_nao_confiavel>` e é tratado como dado. As ferramentas só leem, têm entrada fechada e não aceitam órgão, pessoa ou SQL.
4. **Citação conferida:** referência que o modelo não recebeu sai do texto; links externos e imagens também. Valores, datas e situações vêm do banco, não do modelo.
5. **Nada é aplicado sozinho:** campo sugerido, ponto de atenção sugerido e minuta esperam uma pessoa.
6. **Registro:** toda chamada fica em `core.ai_requests` (funcionalidade, operação, modelo, tokens, custo, situação, fontes por id), sem conteúdo. Auditoria das ações em `core.audit_logs`.
7. **Retenção:** conversas por 90 dias (configurável). Análises e minutas ficam com o registro que as originou.

## 4. Minutas

1. Inteligência › Minutas com IA › Nova minuta: tipo, contrato(s), período opcional e orientação.
2. A IA recebe só os registros das consultas de leitura (resumo do contrato, ocorrências abertas, notas em análise, alterações) e cita cada um como `[F1]`, `[F2]`. Onde falta informação escreve `[preencher: ...]`.
3. A pessoa revisa e salva; cada gravação é uma nova versão. O texto original da IA fica guardado.
4. "Exportar PDF" gera o relatório `minuta_ia` pela central de relatórios, com a marca MINUTA, o aviso de apoio de IA, a lista de registros usados e código de verificação. As marcas `[F#]` saem do PDF.

## 5. Busca por sentido e corte de distância

A busca junta a busca por palavras com a busca por vetores (fusão por posição). Candidato vetorial só entra abaixo de `AI_SEARCH_MAX_DISTANCE` (padrão 0,6). **Esse corte precisa ser calibrado com os embeddings reais** (seção 6).

## 6. Conjunto de avaliação

`apps/api/src/products/contracts/ai/eval/`: 40 perguntas com resposta (24 buscas e 16 perguntas ao assistente), 10 sem resposta possível e 10 documentos com instrução maliciosa, mais cláusulas e minuta.

- No CI roda com o simulador e confere o encadeamento.
- Com chave: `ANTHROPIC_API_KEY=... GEMINI_API_KEY=... pnpm --filter @nexmind/api ai:eval`. Cobra as metas (busca top-3 ≥ 80%, ferramenta certa ≥ 85%, registro esperado ≥ 80%, "não encontrei" correto ≥ 80%, precisão das citações ≥ 90%, nenhuma injeção obedecida) e grava o relatório em `AI_EVAL_OUT` (padrão `/tmp/nexmind-ai-eval.json`) com custo e o **corte sugerido** para `AI_SEARCH_MAX_DISTANCE`.

## 7. Homologação, quando as chaves chegarem

1. Preencher as chaves na API e no worker; cadastrar os preços dos modelos no Painel NexMind.
2. Rodar `ai:eval` e ajustar `AI_SEARCH_MAX_DISTANCE` pelo corte sugerido; repetir até as metas passarem.
3. Reindexar os documentos (Configurações do NexMind AI › Reindexar) para gerar os vetores reais.
4. Num órgão de homologação: aceitar o termo, ligar as funcionalidades, testar assistente, busca, análises, pontos de atenção sugeridos e minuta com perfis diferentes (setor de contratos, gestor, fiscal de um contrato só).
5. Conferir no Painel NexMind o consumo e o custo por cliente.

# Relatório da fase 07: alterações contratuais

Data: 04/12/2026 · Repositório: `rallfSilva/NexContratos-` · Lei 14.133/2021 (arts. 92, 94, 107, 111, 124 a 136) e Lei 8.666/1993 (arts. 57 e 65), para os contratos ainda regidos por ela

A fase 07 trata da vida do contrato depois da aprovação. Termos aditivos, apostilas, prorrogações, reajustes, repactuações e reequilíbrios passam pelo mesmo caminho:

1. **Pedido**: quem pede, por quê, e as alterações identificadas em linhas.
2. **Instrução**: tramitação pelas etapas do fluxo configurado, com manifestações e documentos.
3. **Decisão**: da autoridade competente, por outra pessoa que não quem pediu.
4. **Formalização**: por instrumento (termo aditivo, apostila ou registro sem instrumento).
5. **Lançamentos**: só na formalização entram nos livros de vigência, de itens e de valores.

Antes da formalização o contrato não muda. Depois dela, nada é apagado nem editado: um erro vira um lançamento de correção ou um estorno, com motivo. O valor vigente, o fim da vigência e o preço de cada item numa data são calculados a partir dos livros. As colunas `contracts.ends_on`, `contract_items.quantity` e `unit_price` são cópias mantidas pelo banco.

## Decisões tomadas no início da fase

Veja `reports/PHASE_07_ANALYSIS.md`.

| Tema                           | Decisão                                                                                                                                                                                     |
| ------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| D1: uma fase, dois marcos      | 07A: central, procedimento, aditivos, prorrogação, apostila, reajuste. 07B: repactuação, reequilíbrio, modelos de documento e alertas                                                       |
| D2: preço com data de efeito   | Livro de itens com o preço por data. A medição é valorada pelo preço vigente no fim do período medido                                                                                       |
| D3: diferença retroativa       | Gravada em registro próprio (`retroactive_differences`) na formalização. A medição já valorada não é reescrita                                                                              |
| D4: vigência                   | Livro de vigência; `ends_on` é uma cópia mantida pelo banco                                                                                                                                 |
| D5: fluxo                      | Modelos de fluxo por trilha, com etapas de uma lista fixa de 12. Não há motor genérico                                                                                                      |
| D6: índices                    | Lançados à mão, sempre com a fonte. A importação do SGS ficou como entrega opcional, que não foi feita                                                                                      |
| D7: limites (art. 125)         | Acréscimos e supressões separados, sem compensação, sobre o valor inicial atualizado. Passar do limite exige fundamentação e a permissão `contracts:change:limit_override`; não há bloqueio |
| D8: quando vale                | Na formalização: assinatura registrada e arquivo assinado. A publicação pendente aparece como situação e gera alerta (art. 94)                                                              |
| D9: repactuação e reequilíbrio | Mesma estrutura: pedido, linhas e planilha de custos. Muda o lançamento: `repactuacao` ou `revisao`                                                                                         |

## O que foi entregue

| Entrega | PR      | Conteúdo                                                                                                                                                                                                 |
| ------- | ------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 0       | #43     | Pendências da fase 06: concorrência no empenho, isolamento do financeiro e teste genérico de RLS a partir do catálogo, envio de arquivo na nota, na liquidação e no pagamento, escolha da conta bancária |
| 1       | #44     | Migração `0012_contract_changes` com 17 tabelas, livros só de inserção, `formalize_instrument()`, visões de valores, limites, vigência e preços por período, 11 permissões e segregação                  |
| 2       | #45     | API da central, do pedido, da tramitação e da decisão                                                                                                                                                    |
| 3       | #46     | API dos instrumentos: simulação, assinatura, formalização com limites, publicação, correções, estornos e o contrato numa data (migração `0013`)                                                          |
| 4       | #47     | API dos índices de reajuste e do cálculo do reajuste com memória de cálculo                                                                                                                              |
| 5       | #48     | API das planilhas de custo, da repactuação e do reequilíbrio, com avisos de anualidade e preclusão                                                                                                       |
| 6a      | #49     | Alertas das alterações no worker (migração `0014`)                                                                                                                                                       |
| 6b      | #50     | Modelos de documento, minutas em PDF com a marca MINUTA, e relatórios em PDF e XLSX (migração `0015`)                                                                                                    |
| 7a      | #51     | Telas da central, do pedido, do instrumento, da minuta e da aba Alterações do contrato                                                                                                                   |
| 7b      | este PR | Telas do cálculo de reajuste e repactuação, das planilhas de custo, das configurações e dos relatórios; este relatório                                                                                   |

## Funcionalidades por item do prompt revisado

| Item                       | Como ficou                                                                                                                                                                                                                                                                                                                                                          |
| -------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Central                    | Indicadores: em andamento, aguardando decisão, aguardando formalização, com etapa atrasada, formalizados no exercício. Impacto financeiro do exercício (soma dos lançamentos com origem em instrumento) para quem consulta valores. Grupos, filtros por trilha, situação e contrato, busca e paginação no servidor                                                  |
| Pedido e linhas            | 14 tipos no catálogo, cada um ligado a uma trilha e ao instrumento sugerido. Linhas por natureza: quantitativa, qualitativa, item novo, preço, prazo, valor, cláusula, cadastral. O sentido da linha precisa conferir com o sinal da quantidade. O valor estimado usa o preço vigente. Outro instrumento pode ser escolhido, com justificativa                      |
| Tramitação                 | Encaminhar, devolver, pedir documentos, manifestar (documental, gestor, técnica, financeira, jurídica), enviar para decisão, decidir, cancelar e encerrar. Não é possível pular etapa obrigatória. Quem pediu não decide. A decisão registra o que foi aprovado em cada linha                                                                                       |
| Termos aditivos            | Instrumento numerado por contrato, reunindo um ou mais pedidos deferidos. A simulação usa a mesma função da formalização, num ponto de salvamento desfeito. Limites do art. 125 com fundamentação. Alerta de execução sem termo por mais de um mês (art. 132)                                                                                                       |
| Apostilas                  | Mesmo instrumento, com tipo apostila e publicação opcional. Reajuste e repactuação formalizados por apostila                                                                                                                                                                                                                                                        |
| Prorrogação e vigência     | Livro de vigência com original, prorrogação, prorrogação automática, redução e correção. Histórico na aba do contrato. Alertas do limite de 10 anos (art. 107) e de 60 meses (Lei 8.666, art. 57)                                                                                                                                                                   |
| Reajuste                   | Índices por órgão. Cada valor mensal tem fonte, e uma correção guarda o valor anterior. Cálculo pelo número-índice ou pelo produto das variações, inclusive negativas, ou por percentual informado com justificativa. Incide sobre o saldo a executar de cada item. Avisos de anualidade (art. 92, §3º). Memória de cálculo gravada e diferença retroativa estimada |
| Repactuação e reequilíbrio | Planilhas por categoria profissional, com versões original, proposta, analisada e aprovada, rubricas estruturadas e comparação entre versões. A diferença mensal por posto é multiplicada pelos postos e pelos meses restantes, ou aplicada ao saldo do item ligado. Avisos de preclusão (prorrogação assinada depois do fato, pedido após o fim da vigência)       |
| Documentos e modelos       | Tipos e estágios novos nos documentos do contrato, ligados ao pedido. Modelos HTML por órgão, com campos `{{...}}` e conferência de conteúdo inseguro. Prévia isolada na tela. PDF no worker com a marca MINUTA e código de verificação                                                                                                                             |
| Linha do tempo             | Eventos novos no contrato, histórico do pedido e do instrumento, e a consulta "o contrato numa data"                                                                                                                                                                                                                                                                |
| Alertas                    | Etapa atrasada, pedido devolvido, instrumento sem assinatura, publicação pendente, anualidade de reajuste e de repactuação, limite de vigência, reequilíbrio perto do fim do contrato, aditivo sem termo. Cada alerta sai uma vez por marco e respeita os módulos do órgão                                                                                          |
| Relatórios                 | Histórico de alterações do contrato e consolidado do órgão, em PDF com código de verificação ou em XLSX                                                                                                                                                                                                                                                             |

## Telas (contratos-web)

O item de menu "Aditivos e apostilamentos" (antes "em breve") virou **Alterações contratuais**.

- **Central** (`/contratos/alteracoes`): indicadores, impacto financeiro, grupos, filtros e atalhos para relatórios e configurações.
- **Novo pedido e edição**: editor das alterações por natureza, e campos de fatos e período para o reequilíbrio.
- **Pedido** (`/contratos/alteracoes/[id]`): dados, linhas (estimado, pedido, aprovado), tramitação, fluxo, documentos anexados e histórico. Os botões seguem as ações que a API permite ao usuário naquele momento. A decisão tem campos por linha.
- **Cálculo** (`/contratos/alteracoes/[id]/calculo`):
  - reajuste: simulação, que não grava nada, e gravação da memória de cálculo;
  - repactuação e reequilíbrio: resultado por categoria e gravação do cálculo no pedido.
- **Instrumento** (`/contratos/instrumentos/[id]`): simulação dos efeitos e limites, assinatura com arquivo, formalização (com fundamentação quando o limite é passado), publicação com comprovante, edição e cancelamento.
- **Minuta**: escolha do documento e do modelo, prévia num quadro isolado, pedido do PDF e download.
- **Aba Alterações do contrato**:
  - pedidos e instrumentos;
  - limites do art. 125;
  - histórico da vigência, com correção;
  - o contrato numa data;
  - atalho para as planilhas de custo.
- **Planilhas de custo** (`/contratos/[id]/planilhas`): categorias e versões, editor de rubricas com total por posto, fechamento da versão e comparação entre duas versões.
- **Configurações** (`/contratos/alteracoes/configuracoes`):
  - tipos e fluxos: só consulta;
  - modelos de documento: criação e edição com a lista de campos;
  - índices: cadastro, lançamento e correção de valores mensais com a fonte.
- **Relatórios** (`/contratos/alteracoes/relatorios`): PDF, XLSX, lista dos documentos pedidos e conferência do código de verificação.

## Regras e fórmulas

- **Valor inicial atualizado** = original + reajustes + repactuações. É a base dos limites.
- **Percentual de acréscimos** e **percentual de supressões** são calculados separadamente sobre o valor inicial atualizado.
- **Valor vigente**: soma do livro de valores, incluindo estornos.
- **Reajuste**: fator = índice final ÷ índice inicial, ou ∏(1 + variação mensal). Percentual = fator − 1. Novo preço = preço × fator, arredondado só no fim. Impacto = (novo − atual) × saldo a executar.
- **Repactuação e reequilíbrio**:
  - item ligado à planilha: diferença mensal por posto aplicada ao preço;
  - planilha sem item: lançamento de valor = diferença × postos × meses restantes.
- **Retroativo**: diferença entre o preço novo e o antigo nas medições valoradas desde os efeitos. É gravada à parte na formalização.

## Testes e resultados

| Conjunto        | Resultado                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                         |
| --------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Banco           | 104 testes (`changes.test.ts` com 12 cenários da fase), incluindo RLS genérico para todas as tabelas com `tenant_id`                                                                                                                                                                                                                                                                                                                                                                                                                                                              |
| API, integração | 317 testes, 24 deles das alterações. Cobrem: fluxo sem pular etapa obrigatória, central, segregação, limite de 25% com fundamentação, formalizações simultâneas, correção e estorno, contrato numa data, índices com fonte e correção, reajuste pelo produto das variações e pela razão dos números-índice, deflação, planilhas com comparação e cálculo por categoria, preclusão do reequilíbrio depois de prorrogação, modelos, minutas, relatórios e isolamento entre órgãos em cada grupo de rotas. O reajuste retroativo com medição já valorada é coberto no teste do banco |
| Worker          | 39 testes, incluindo os alertas das alterações e o PDF das minutas e relatórios                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                   |
| contratos-web   | typecheck, lint e `next build` passam                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                             |
| E2E             | `alteracoes.spec.ts`: o gestor pede; o setor de contratos instrui por três etapas; o prefeito defere; o setor de contratos prepara, assina com arquivo, formaliza, publica e abre a minuta. `alteracoes-calculos.spec.ts`: reajuste simulado e gravado, planilha de custos com rubricas e versão fechada, índice criado pelo administrador com valor lançado e fonte obrigatória, relatório consolidado emitido pelo worker. A suíte completa rodou contra a pilha local (Keycloak, API, worker, PostgreSQL e Redis) e no CI                                                      |

## Diferenças em relação ao prompt revisado

- **Tipos, fluxos e limites** vêm do seed e da migração e aparecem nas configurações só para consulta. A API não tem rota para editá-los. Mudanças nesses cadastros são feitas por migração.
- **Linhas cadastrais e de cláusula** registram a redação anterior e a nova, mas a formalização não altera o fornecedor (razão social) nem vincula empenho (apostila de dotação). Esses dois efeitos ficaram para depois.
- **Diferenças retroativas** são gravadas na formalização e aparecem na simulação, mas o financeiro ainda não as lista para a cobrança complementar.
- **Importação de índices do SGS** (entrega 8, opcional) não foi feita. O cadastro guarda o número da série para quando for.
- **Relatórios e minutas** reaproveitam `contracts.inspection_reports`, a fila do worker e o código de verificação, como no financeiro.

## Pendências e limites conhecidos

- Edição de tipos, fluxos e percentuais de limite pela tela de configurações.
- Efeito das apostilas cadastrais (razão social e empenho) e lista das diferenças retroativas no financeiro.
- Importação do SGS do Banco Central, que depende de rede liberada no ambiente do órgão.
- Envio do arquivo de fonte no valor do índice: a API aceita `fileId`, mas a tela registra só a referência textual.

## Próximo passo sugerido

Antes da fase 08:

1. Expor as diferenças retroativas no financeiro, para fechar o ciclo do reajuste retroativo.
2. Permitir que o órgão ajuste os prazos das etapas e os percentuais de limite pela tela.

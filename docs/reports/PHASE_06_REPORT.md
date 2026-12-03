# Relatório da fase 06: gestão financeira e orçamentária

Data: 03/12/2026 · Repositório: `rallfSilva/NexContratos-` · Lei 14.133/2021 (arts. 117, 140, 141 e 143) e Lei 4.320/1964 (arts. 58 a 65)

A fase 06 leva para o sistema o acompanhamento financeiro de cada contrato:

- empenhos vinculados ao contrato, com reforço, anulação parcial ou total e estorno;
- notas fiscais e outros documentos de cobrança, com conferência pelo financeiro e atesto do gestor ou fiscal designado;
- vínculo entre nota e medição atestada, sem cobrar a mesma medição duas vezes;
- liquidação da nota atestada contra um empenho com saldo, com retenções na fonte;
- glosas propostas por quem fiscaliza e decididas por outra pessoa, com contestação e reversão;
- pagamentos com fila em ordem cronológica por entidade e fonte, e justificativa obrigatória para quebrá-la;
- saldos do contrato, do empenho e da nota calculados a partir dos lançamentos, por exercício e com restos a pagar;
- painel, alertas, relatórios em PDF com código de verificação e planilha XLSX.

O NexContratos **acompanha** a execução financeira. O empenho, a liquidação e o pagamento oficiais continuam no sistema contábil do órgão. Essa ressalva aparece nas telas, nas respostas da API e nos relatórios.

Saldos nunca são gravados. As visões `commitment_balances`, `invoice_balances`, `liquidation_balances`, `contract_financial_balances` e `contract_item_execution` os calculam. Os limites (anulação acima do saldo, liquidação acima do liquidável, pagamento acima do saldo a pagar) são conferidos por gatilho no banco e devolvidos pela API como erro de validação.

## Decisões tomadas no início da fase

| Tema                          | Decisão                                                                                                                                |
| ----------------------------- | -------------------------------------------------------------------------------------------------------------------------------------- |
| D1: empenho                   | Todo empenho é vinculado a um contrato. A nota de empenho como instrumento do contrato é recusada.                                     |
| D2: retenções                 | Ficam na liquidação. Tipos de retenção são configuráveis pelo órgão, com IRRF, contribuições federais, INSS, ISS, IBS e CBS de partida |
| D3: glosa                     | A glosa efetivada reduz o liquidável da nota; glosa sobre nota já liquidada exige estornar a liquidação antes                          |
| D4: ordem cronológica         | Fila por entidade e fonte de recursos (art. 141). Pagar à frente exige justificativa e a permissão `contracts:payment:out_of_order`    |
| D5: importação contábil       | Fora desta fase                                                                                                                        |
| D6: aditivos e apostilamentos | Fora desta fase. Os saldos avisam a data do último lançamento no livro de valores do contrato                                          |

## O que foi entregue

| Entrega | PR  | Conteúdo                                                                                                                                                                         |
| ------- | --- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 1       | #38 | Migração `0010_finance`: tabelas, gatilhos de limite, visões de saldo, histórico, 12 permissões, tipos de retenção padrão e regras de segregação                                 |
| 2       | #39 | API de empenhos: cadastro, movimentos com idempotência, alteração com motivo, restos a pagar, avisos de valor                                                                    |
| 3 a 5   | #40 | API de notas fiscais e medições valoradas, liquidação e retenções, glosas, pagamentos com ordem cronológica, saldos do contrato por exercício                                    |
| 6       | #41 | Painel e configurações do financeiro, relatórios PDF (worker) e XLSX, alertas financeiros, aviso de alíquota divergente e limpeza das chaves de idempotência                     |
| 7a a 7c | #42 | Telas: empenhos, notas, liquidações, pagamentos, glosas, tipos de retenção, painel, saldos, relatórios e configurações; usuário de desenvolvimento da tesouraria; este relatório |

## Funcionalidades por item do PROMPT 06

| Item                 | Como ficou                                                                                                                                                                                                                            |
| -------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Empenhos             | Número único por entidade e exercício; espécie ordinária, estimativa ou global; classificação orçamentária; distribuição opcional por item; reforço, anulação limitada ao saldo, anulação total calculada e estorno exato             |
| Restos a pagar       | Inscrição processada ou não processada com data e documento; os saldos por exercício separam RP processados (liquidado e não pago) e não processados (empenhado e não liquidado)                                                      |
| Notas fiscais        | NF-e, NFS-e, fatura, recibo e outros; chave de acesso validada pelo tipo; emitente diferente do fornecedor exige justificativa; número repetido é recusado enquanto a nota vale                                                       |
| Conferência e atesto | Recebida, em conferência, aguardando atesto ou correção, atestada, rejeitada ou cancelada. Só o gestor ou fiscal designado atesta, e não quem registrou a nota. Com medição, o atestado é a soma alocada                              |
| Medição na nota      | O financeiro vê a medição atestada valorada pelo preço do item e o que falta alocar; alocação acima do atestado é recusada                                                                                                            |
| Liquidação           | Só nota atestada; empenho do mesmo contrato com saldo; quem registrou a nota não liquida; retenções com base, alíquota e valor, e aviso quando base × alíquota não confere; estorno com motivo                                        |
| Glosas               | Proposta pelo gestor ou fiscal designado sobre nota ou medição; análise, efetivação ou indeferimento por outra pessoa; contestação da contratada, manutenção e reversão parcial ou total; cancelamento pela própria pessoa que propôs |
| Pagamentos           | Valor líquido e retenções recolhidas; pagamento parcial; conta bancária só do fornecedor do contrato; estorno devolve o saldo; liquidação com pagamento não é estornada                                                               |
| Ordem cronológica    | Fila por entidade e fonte, ordenada pela data da liquidação ou do atesto (configurável); trava por entidade para dois pagamentos simultâneos não furarem a fila; o pagamento à frente fica marcado e aparece no relatório             |
| Saldos               | Valor atual, empenhado, a empenhar, faturado, atestado, glosado, liquidado, retido, pago, a liquidar, a pagar e saldo do contrato; quebra por exercício; aviso da data do último lançamento de valor do contrato                      |
| Painel               | Totais do exercício, situações (empenho insuficiente, nota parada além do prazo, pagamento vencido, regular), notas e glosas pendentes e lista de contratos                                                                           |
| Alertas              | Nota parada na conferência ou no atesto, saldo de empenho baixo ou insuficiente, pagamento a vencer ou vencido e glosa sem análise, sem repetir o mesmo aviso                                                                         |
| Relatórios           | Resumo do contrato, empenhos, notas, liquidações, pagamentos com a fila e execução consolidada; PDF com código de verificação gerado no worker; XLSX com valores numéricos e datas formatadas                                         |
| Configurações        | Prazos da conferência, do atesto, do pagamento e da análise da glosa, percentual de saldo baixo e base da fila; alteração com motivo e auditoria                                                                                      |

## Telas (contratos-web)

O menu Financeiro abre:

- **Visão financeira** (`/financeiro`, tela "Painel financeiro"): totais do exercício, situações com atalho para a lista filtrada, pendências e contratos.
- **Empenhos** (`/financeiro/empenhos`): lista, cadastro com distribuição por item, detalhe com saldo e movimentos, edição com restos a pagar e diálogo de movimento.
- **Notas fiscais** (`/financeiro/notas`): lista com filtros, registro com medições cobradas e itens, passos da conferência, atesto ou devolução, edição, e os atalhos "Liquidar" e "Propor glosa".
- **Liquidações** (`/financeiro/liquidacoes`): liquidação a partir da nota, com o valor já descontada a glosa; retenções; pagamentos; estorno.
- **Pagamentos** (`/financeiro/pagamentos`): fila em ordem cronológica e pagamentos registrados; o diálogo de pagamento pede a justificativa quando há liquidação mais antiga na fila.
- **Glosas** (`/financeiro/glosas`): proposta, análise, decisão, contestação, reversão e cancelamento.
- **Tipos de retenção**, **Saldos** (lista e por contrato), **Relatórios financeiros** (PDF, XLSX e conferência do código) e **Configurações do financeiro**.

O contrato ganhou o botão "Financeiro", que abre os saldos dele.

## Testes e resultados

| Conjunto                          | Resultado                                                                                                                                                                                                                                                                                         |
| --------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| API, integração (todas as suítes) | 276 testes passando, incluindo 35 do financeiro (empenhos, notas, liquidação e glosas, pagamentos, painel e relatórios)                                                                                                                                                                           |
| Worker                            | 35 testes passando, incluindo alertas financeiros e o PDF dos relatórios financeiros                                                                                                                                                                                                              |
| Banco                             | `db:check-drift` sem diferença depois da migração `0011_finance_reports_alerts`                                                                                                                                                                                                                   |
| contratos-web                     | typecheck, lint e `next build` passam                                                                                                                                                                                                                                                             |
| E2E                               | `financeiro-empenhos-notas.spec.ts`: empenho e reforço, nota e conferência, atesto, glosa proposta pelo fiscal e efetivada pelo gestor, liquidação com ISS pela tesouraria, pagamento, painel, saldos, PDF, XLSX e configurações. Roda no CI (não há Docker no ambiente de desenvolvimento usado) |

## Diferenças em relação ao prompt revisado

- **Nomes das permissões.** O prompt revisado sugeria `commitment:manage`, `invoice:manage`, `liquidation:manage`, `payment:manage` e `withholding:manage`. Ficaram `contracts:commitment:create`, `contracts:invoice:create`, `contracts:settlement:create`, `contracts:payment:create` e `contracts:withholding_type:manage`. A última também autoriza alterar as configurações do financeiro, para não criar uma 13ª permissão só para isso.
- **Relatórios financeiros** reaproveitam a tabela `contracts.inspection_reports` (tipos `financeiro_*`), a fila do worker e o código de verificação. A lista de relatórios da fiscalização exclui esses tipos, e a conferência do código tem tela própria no financeiro.
- **Ordem da fila no relatório de pagamentos.** O relatório usa a data da liquidação. A fila da tela e da API segue a base configurada (liquidação ou atesto).
- **Entregas juntadas.** As entregas 3 a 5 da API saíram num só PR (#40), porque liquidação, glosa e pagamento dependem dos mesmos saldos. As telas 7a a 7c saíram juntas no #42, porque o E2E cobre o fluxo inteiro.
- **Usuário de desenvolvimento novo.** `tesouraria@norte.exemplo.invalid` (setor financeiro), porque a regra de segregação impede quem registrou a nota de liquidá-la e o seed tinha um só usuário do financeiro.

## Pendências e limites conhecidos

- **Importação do sistema contábil** (D5) e **aditivos e apostilamentos** (D6) ficam para fases próprias.
- **Concorrência.** Duas anulações ou liquidações simultâneas no mesmo empenho são serializadas por bloqueio de linha e conferidas pelos gatilhos, mas não há teste automatizado que dispare as duas ao mesmo tempo.
- **Isolamento entre órgãos.** As tabelas novas usam o mesmo RLS forçado das anteriores, mas o teste de isolamento da fase 03 ainda não foi estendido a elas.
- **Arquivos.** A API aceita o arquivo da nota, da liquidação e do pagamento (`fileId`), mas as telas ainda não oferecem o envio.
- **Contas bancárias no pagamento.** A API aceita a conta do fornecedor; a tela registra o pagamento sem escolher a conta.

## Próximo passo sugerido

Estender o teste de isolamento da fase 03 às tabelas do financeiro e criar o teste de concorrência no empenho. Depois disso, a fase de aditivos e apostilamentos pode alimentar o valor atual do contrato e retirar o aviso de D6.

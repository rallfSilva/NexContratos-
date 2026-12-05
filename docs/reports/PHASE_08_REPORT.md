# Relatório da fase 08: atas de registro de preços e adesões

Data: 05/12/2026 · Repositório: `rallfSilva/NexContratos-` · Lei 14.133/2021 (arts. 82 a 86) e Decreto 11.462/2023 (referência para estados e municípios)

A fase 08 traz as atas de registro de preços para o NexContratos. O órgão pode ter três papéis numa ata:

- **Gerenciador**: conduz a ata.
- **Participante**: entrou na intenção de registro de preços (IRP) e recebe quantidades.
- **Aderente** (não participante): pede adesão à ata de outro órgão.

As atas e os procedimentos seguem o mesmo padrão da fase 07:

1. **Cadastro em rascunho**: dados gerais, órgãos, fornecedores e itens, com a distribuição entre os órgãos.
2. **Entrada em vigor**: quantidades e preços viram lançamentos de livros somente de inserção.
3. **Procedimentos**: adesão, remanejamento, revisão de preço e cancelamento do registro. Cada um passa por instrução, decisão de outra pessoa e lançamentos.
4. **Contratação decorrente**: o contrato em rascunho é ligado à ata e aos itens. O saldo é consumido quando o contrato é aprovado.

A adesão autorizada só reserva quantidade; a contratação é que consome. Nenhum saldo fica negativo, porque o banco trava o item a cada lançamento.

## Decisões tomadas no início da fase

Veja `reports/PHASE_08_ANALYSIS.md`.

| Tema                                 | Decisão                                                                                                                   |
| ------------------------------------ | ------------------------------------------------------------------------------------------------------------------------- |
| D1: papéis                           | Os três papéis no mesmo cadastro, com cadastro de órgãos externos                                                         |
| D2: adesão entre dois clientes       | Fora da fase. Cada lado registra o seu lado e o outro órgão entra como órgão externo                                      |
| D3: quantidades                      | Livro único somente de inserção, saldos por visão e trava no banco                                                        |
| D4: consumo                          | Na aprovação do contrato decorrente. A adesão autorizada só reserva                                                       |
| D5: acréscimo em contrato decorrente | Não consome saldo da ata. Há um parâmetro por regulamento para quem exigir o contrário                                    |
| D6: regras de adesão                 | Regra da Lei 14.133 semeada (50% por órgão, dobro no total, 90 dias para contratar); o órgão cadastra o regulamento local |
| D7: fluxos                           | Modelos de fluxo por trilha, com etapas de uma lista fixa, e prazos editáveis pela tela                                   |
| D8: importação                       | CSV e XLSX com prévia e gravação tudo ou nada                                                                             |
| D9: gráficos                         | Recharts no `contratos-web`, com tabela alternativa para leitores de tela                                                 |
| D10: NexMind AI                      | Fora da fase. Cada item guarda a origem do dado (digitado ou importado)                                                   |

## O que foi entregue

| Entrega | PR      | Conteúdo                                                                                                                                                                                    |
| ------- | ------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 0       | #53     | Pendências das fases 06 e 07: diferença retroativa cobrada por nota complementar, apostilas cadastrais (razão social e empenho), tipos, limites e fluxos das alterações editáveis pela tela |
| 1       | #54     | Migração `0017_price_registrations`: 15 tabelas com RLS, livros de vigência, preço e quantidade, entrada em vigor, permissões, segregação e regras semeadas                                 |
| 2       | #55     | API da ata: central com indicadores, cadastro, partes, fornecedores, itens, situação, prorrogação, saldos, importação e configurações                                                       |
| 3       | #56     | API de adesões nas duas direções (migração `0018`): requisitos do art. 86, limites, impedimentos, reserva, prazo para contratar e expiração                                                 |
| 4       | #57     | Remanejamento, revisão de preço, cancelamento com contraditório e vínculo do contrato com a ata                                                                                             |
| 5       | #58     | Documentos da ata, alertas no worker (migração `0019`) e seis relatórios em PDF e XLSX                                                                                                      |
| 6a      | #59     | Telas da ata: painel com gráficos, lista, cadastro em etapas, detalhe com abas e importação                                                                                                 |
| 6b      | este PR | Telas dos pedidos (central, novo pedido e detalhe com as ações), contratação decorrente, configurações e relatórios; consulta do vínculo do contrato com a ata; este relatório              |

## Funcionalidades

| Item                   | Como ficou                                                                                                                                                                                                                                                                                                                                                         |
| ---------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| Painel                 | Atas vigentes, a vencer em 30, 60 e 90 dias, rascunhos e pedidos em andamento. Gráficos de atas por situação e por papel e o consumo (contratado e disponível) para quem consulta valores                                                                                                                                                                          |
| Lista                  | Busca por número, objeto ou fornecedor; filtros por situação, papel, ano e vencimento; paginação no servidor                                                                                                                                                                                                                                                       |
| Cadastro               | Cinco etapas: identificação, órgãos, licitação e fundamento, vigência e publicação, revisão. O formulário abre a etapa do primeiro erro. Depois da entrada em vigor, número, entidade, gerenciador, regime e vigência ficam travados e qualquer mudança pede motivo                                                                                                |
| Estrutura              | Órgãos (entidades do cliente e órgãos externos), fornecedores titulares e cadastro de reserva, itens com distribuição entre gerenciador e participantes. No rascunho, um cartão mostra as etapas e o que falta para entrar em vigor                                                                                                                                |
| Importação             | CSV ou XLSX, com prévia linha a linha e gravação tudo ou nada. O fornecedor é localizado pelo CNPJ no cadastro                                                                                                                                                                                                                                                     |
| Saldos                 | Por item (registrada, reservada, contratada, disponível), por órgão e no livro de movimentações                                                                                                                                                                                                                                                                    |
| Vigência               | Prorrogação com prova de vantajosidade, até um ano mais igual período na Lei 14.133 (art. 84), registrada no livro de vigência                                                                                                                                                                                                                                     |
| Adesões                | Recebida (o órgão é gerenciador) e solicitada (o órgão adere à ata de outro). Exigem vantagem e compatibilidade com o mercado; aceites do gerenciador e do fornecedor; limites por órgão e total com impedimentos explicados. Autorizar apesar de um impedimento exige fundamentação                                                                               |
| Remanejamento          | Do gerenciador para participantes e entre eles, com a concordância de quem cede, linha a linha                                                                                                                                                                                                                                                                     |
| Revisão de preço       | Redução com aceite do fornecedor; aumento limitado ao preço de mercado; o preço novo vale a partir de uma data e não muda contratos assinados                                                                                                                                                                                                                      |
| Cancelamento           | Hipóteses do art. 28, com notificação e defesa antes da decisão, e opção de manter o registro sem novas contratações                                                                                                                                                                                                                                               |
| Tramitação             | Encaminhar, manifestar, registrar aceite, enviar para decisão, decidir (com quantidade ou preço aprovado por linha), prorrogar o prazo para contratar, cancelar e encerrar. Só aparecem as ações permitidas ao perfil naquele momento, e quem pediu não decide                                                                                                     |
| Contratação decorrente | Na página do contrato em rascunho, botão "Ata de registro de preços": escolha da ata vigente do fornecedor, da adesão autorizada e do item da ata para cada item do contrato. Os avisos de preço, unidade, saldo e vigência aparecem na hora. O saldo é consumido na aprovação, e a aba Contratações da ata mostra o contratado, o empenhado, o liquidado e o pago |
| Documentos             | Da ata e de cada pedido, com versões, cancelamento e download                                                                                                                                                                                                                                                                                                      |
| Configurações          | Órgãos externos (cadastro e inativação), regras de adesão (cadastro e inativação com motivo) e prazos e obrigatoriedade das etapas de cada fluxo                                                                                                                                                                                                                   |
| Relatórios             | Seis relatórios: relação de atas, itens e saldos, consumo, adesões, procedimentos e contratações. Saem em PDF pelo worker, com código de verificação, ou em XLSX na hora. A tela também confere um código                                                                                                                                                          |
| Alertas                | Vigência da ata, prazo para contratar pela adesão, etapa atrasada, 80% e 100% do limite das adesões, certidão de fornecedor registrado e contrato decorrente fora da vigência ou acima do preço                                                                                                                                                                    |

## Testes e resultados

| Conjunto        | Resultado                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                            |
| --------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Banco           | 121 testes, incluindo saldo nunca negativo, reservas simultâneas, livros somente de inserção, preço por data e RLS genérico                                                                                                                                                                                                                                                                                                                                                                                          |
| API, integração | 349 testes. As atas cobrem papéis diferentes, importação com linha inválida, os limites de 50% e do dobro, federal em ata municipal, decisões simultâneas, expiração da adesão, remanejamento com e sem concordância, revisão para cima e para baixo, cancelamento com contraditório, contrato decorrente com consumo na aprovação, e isolamento entre órgãos. A consulta do vínculo do contrato com a ata entrou no teste do contrato decorrente                                                                    |
| Worker          | 43 testes, com os alertas e o PDF dos relatórios das atas                                                                                                                                                                                                                                                                                                                                                                                                                                                            |
| contratos-web   | Typecheck, lint e `next build` passam                                                                                                                                                                                                                                                                                                                                                                                                                                                                                |
| E2E             | `atas.spec.ts`: cadastro em etapas (com a recusa e a volta à etapa do erro), fornecedor, item, entrada em vigor e conferência do saldo; a autoridade só consulta. `atas-adesao.spec.ts`: o setor de contratos cadastra o órgão externo e a ata do estado e pede a adesão; registra os dois aceites e envia à decisão; o prefeito autoriza; o setor de contratos cadastra o contrato e o liga à ata e à adesão; o prefeito aprova; o financeiro empenha; a ata mostra o contrato empenhado e o pedido como contratado |

## Diferenças em relação ao prompt revisado

- **Gráficos** ficaram no `contratos-web`, e não num componente do `@nexmind/ui`. Eles usam as cores do tema (`--chart-1` e `--chart-2`), claro e escuro. Mover para o pacote compartilhado faz sentido quando o painel executivo (fase 11) precisar deles.
- **Fluxos**: a tela edita prazos e obrigatoriedade das etapas. A ordem das etapas e a inclusão de etapas novas continuam pela API (`PUT /v1/price-registration-workflows/:id/steps`).
- **Pedido entre dois clientes** do NexContratos (D2) não foi feito: cada órgão registra o seu lado.
- **PNCP**: a publicação guarda veículo e referência, sem integração.

## Pendências e limites conhecidos

- Edição de um pedido já registrado (a API aceita `PATCH /v1/pr-requests/:id`; a tela ainda não oferece).
- Situação do fornecedor e do item mudada fora dos procedimentos (suspensão manual) não tem tela; hoje sai pelo cancelamento.
- O remanejamento para órgão não participante é feito pela API; a tela só lista os órgãos que já estão na ata como destino.
- Integração com o PNCP e adesão entre dois clientes do NexContratos.

## Próximo passo sugerido

1. Tela de edição do pedido em rascunho e da situação de fornecedores e itens.
2. Levar os gráficos para o `@nexmind/ui` quando o painel executivo for construído.

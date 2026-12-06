# Fluxo de trabalho genérico (fase 10)

O NexContratos encaminha, cobra prazo e registra o histórico; não decide pelo órgão. O motor
genérico atende só o que não tem fluxo próprio (decisão D3): **análise de documento** e **processo
administrativo avulso**. Alterações contratuais (fase 07) e pedidos da ata (fase 08) continuam nos
próprios módulos e aparecem listados em `GET workflow-specialized`, com link para a tela e a
configuração de cada um.

Módulo de plano próprio, `contracts.workflows` (decisão D9), ligado pela migração onde a gestão
documental já está.

## Modelos e versões

- `workflow_definitions`: código, nome, assunto (`documento` ou `processo`), ativo.
- `workflow_definition_versions`: rascunho, publicada (uma por modelo) e retirada. A versão
  publicada não muda (gatilho); editar é criar um rascunho a partir dela
  (`POST workflow-definitions/:id/drafts`), e publicar retira a anterior. Processo em curso segue a
  versão em que começou.
- `workflow_stages`: lista ordenada (construtor estruturado, decisão D8, sem grafo). Cada etapa tem
  tipo (início, análises técnica, administrativa, financeira e jurídica, conferência documental,
  aprovação, autorização, complementação, encerramento, personalizada), responsável (pessoa, perfil,
  unidade ou quem iniciou), prazo em dias úteis ou corridos no calendário do órgão, dias para
  escalonar, próxima etapa na aprovação (vazio: a seguinte), etapa de volta na devolução (vazio: a
  anterior), se admite rejeição e complementação, e condição de **lista fechada**: valor acima de,
  categoria do documento, tipo do documento ou unidade. A condição é avaliada sobre os dados
  gravados no início; falsa, a etapa é dispensada e o histórico registra.
- Antes de salvar e de publicar: código repetido, destino inexistente, etapa que aprova para ela
  mesma, ciclo sem fim no caminho de aprovação e responsável inexistente ou inativo são recusados.
  `POST workflow-definition-versions/:id/preview` mostra o caminho para um valor, categoria, tipo e
  unidade.

Modelos semeados por órgão (`contracts.seed_workflow_definitions`): "Análise de documento"
(conferência documental pelo setor de contratos, 5 dias úteis) e "Processo administrativo avulso"
(análise administrativa pelo setor de contratos e autorização pela autoridade competente). Nenhuma
análise jurídica obrigatória por padrão.

## Execução

- `workflow_instances` (número `WF-AAAA-NNNNNN`, versão otimista), `workflow_tasks` (uma aberta
  por processo, versão otimista) e `workflow_events` (só de inserção, `core.forbid_change`).
- Eventos: criação, início, encaminhamento, recebimento, liberação, aprovação, rejeição, devolução,
  complementação pedida e atendida, suspensão, retomada, prorrogação, cancelamento, encerramento,
  etapa dispensada e escalonamento, com usuário, data e hora, etapa, responsável anterior e
  seguinte, justificativa e documentos.
- **Decidir exige estar designado** na tarefa: a pessoa; ou alguém do perfil ou da unidade, que
  assume a tarefa (trava contra duas pessoas ao mesmo tempo; decidir assume se estiver livre).
  Quem iniciou não aprova nem rejeita etapa de aprovação ou autorização
  (`workflow_start_vs_decide` em `sod_rules`).
- Justificativa obrigatória em rejeição, devolução, pedido de complementação, encaminhamento,
  suspensão, retomada, prorrogação e cancelamento.
- Suspensão congela o processo; na retomada, o prazo da tarefa anda os dias corridos suspensos.
  Prorrogação conta os dias no calendário do órgão a partir do prazo atual.
- Análise de documento (decisão D2): a situação da análise no índice acompanha o processo
  (pendente, em análise com o responsável, complementação, aprovado ou rejeitado; cancelado volta a
  "não submetido") para todas as versões do documento. Um documento tem no máximo uma análise em
  curso.
- Visibilidade: alcance de `contracts:workflow:read` pela unidade do processo (análise de documento
  exige também ver o documento) ou participação (iniciou, está ou esteve com uma tarefa).

## Prazos e escalonamento (worker)

Tarefa vencida avisa quem está com ela (a pessoa, quem assumiu ou, livre, quem pode assumir).
Vencida há mais dias que o escalonamento da etapa, avisa quem tem `contracts:workflow:assign` na
unidade do processo e registra "escalonamento" no histórico. Um aviso por prazo e pessoa
(`workflow_task_overdue`, `workflow_escalation`).

## Rotas

`GET workflow-specialized`, `GET|POST workflow-definitions`, `GET|PATCH workflow-definitions/:id`,
`POST workflow-definitions/:id/drafts`, `PUT workflow-definition-versions/:id/stages`,
`POST workflow-definition-versions/:id/publish|preview`, `GET|POST workflow-instances`,
`GET workflow-instances/:id`, `POST workflow-instances/:id/complement|suspend|resume|cancel`,
`POST workflow-tasks/:id/claim|release|decide|forward|extend`.

## Minhas tarefas (entrega 6)

`GET /v1/my-tasks` junta as pendências de quem está logado em todos os módulos ativos. Cada fonte só entra se o módulo estiver no plano e a pessoa tiver a permissão de leitura dele, com o mesmo alcance das telas de origem (entidade, unidade ou designação no contrato):

| Fonte                | Quando é sua                                                                                                                                             | Abre em                          |
| -------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------- |
| Alteração contratual | etapa encaminhada a você, a um perfil seu (no alcance do contrato), à análise do gestor designado ou, sem designação, ao setor da trilha ou à autoridade | `/contratos/alteracoes/:id`      |
| Pedido da ata        | rascunho seu, etapa do seu perfil, ou setor de contratos e autoridade no alcance da ata                                                                  | `/atas/procedimentos/:id`        |
| Nota fiscal          | conferência pelo setor financeiro (`contracts:invoice:create` no alcance); atesto pela designação no contrato                                            | `/financeiro/notas/:id`          |
| Comunicação          | rascunho seu; aprovação pelo gestor designado; envio e resposta pela designação                                                                          | `/fiscalizacao/comunicacoes/:id` |
| Providência          | responsável é você; responsável externo fica com a designação, aguardando terceiros                                                                      | `/fiscalizacao/providencias/:id` |
| Inspeção             | agendada ou em andamento com você como responsável                                                                                                       | `/fiscalizacao/inspecoes/:id`    |
| Fluxo genérico       | tarefa designada a você, ao seu perfil ou à sua unidade                                                                                                  | `/fluxos/processos/:id`          |

Grupos, nesta ordem de precedência: **concluídas** (seus atos nos últimos 30 dias), **vencidas** (prazo anterior a hoje, em Brasília), **aguardando terceiros** (documentos, fornecedor, gerenciador, correção da nota, resposta da comunicação, complementação), **devolvidas** (última movimentação foi devolução), **em andamento** (você já agiu na etapa ou assumiu) e **pendentes**. Filtros: `group`, `source` e `q`. Cada fonte traz até 200 itens.

**Assumir.** `POST /v1/my-tasks/:fonte/:id/claim` vale para pendência de perfil, unidade ou designação (não para a designada a uma pessoa). A trava fica em `contracts.task_claims`, uma por pendência, com a etapa em que foi feita: outra pessoa recebe 409 e deixa de ver a pendência, e a trava cai sozinha quando a pendência muda de etapa. `POST .../release` libera (só quem assumiu). Tarefas do fluxo genérico continuam travadas na própria tarefa (`workflow-tasks/:id/claim`). A trava organiza a fila; a permissão para agir continua sendo conferida pela tela do módulo.

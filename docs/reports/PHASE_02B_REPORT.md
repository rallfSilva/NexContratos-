# Relatório da fase 02B: módulo de contratos

Data: 02/12/2026 · Repositório: `rallfSilva/NexContratos-` · PRs #12 a #15

A fase 02B cria o domínio de contratos (fornecedores, contratos, itens e designações de gestor e fiscais) e liga o painel, os alertas, a Minha área e a busca global aos dados reais. No mapa de módulos, ela cobre a parte de fornecedores da fase 02 e a de contratos e designações da fase 03.

## O que foi entregue

| Entrega | PR  | Conteúdo                                                                                                                                                                    |
| ------- | --- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 1       | #12 | Banco: tabelas no schema `contracts` com RLS forçado, chaves compostas por órgão e checks; permissões `contracts:*` nos perfis padrão, inclusive dos órgãos que já existiam |
| 2       | #13 | API: fornecedores, contratos (rascunho, aprovação com segregação de funções, suspensão, retomada, encerramento, rescisão) e designações, com auditoria e outbox             |
| 3       | #14 | Telas: Fornecedores, Contratos (lista, cadastro com itens, detalhe com ações) e Gestores e fiscais; menu real por permissão e módulo                                        |
| 4       | #15 | Painel com indicadores e alertas contratuais reais, Minha área com os contratos sob responsabilidade, busca global com contratos e fornecedores                             |

## Regras que valem ser lembradas

- **Quem vê qual contrato.** Gestor e fiscais (`read_assigned`) veem só os contratos em que têm designação vigente. Os demais perfis (`read`) seguem o escopo do perfil (entidade ou unidade gestora). Fora do alcance, a API responde 404.
- **Ciclo de vida.** A área de contratos registra o rascunho; a autoridade competente aprova, e quem registrou não aprova (regra `request_vs_approve`). Depois da aprovação, partes, objeto, vigência, valor e itens ficam travados: mudam só por aditivo ou apostilamento (fase 04).
- **Motivo obrigatório** para suspender, retomar, encerrar, rescindir, designar e revogar. Tudo vai para a trilha de auditoria na mesma transação.
- **LGPD.** O CPF de fornecedor pessoa física aparece mascarado para quem não edita fornecedores e não vai inteiro para a auditoria.
- **Sem números inventados.** Indicadores que dependem de aditivos (valor atualizado), financeiro (empenhado, liquidado, pago, saldo) e fiscalização continuam como "Ainda sem dados", com o motivo.
- **Core sem depender de produto** (ADR-001): o painel e a busca do core recebem as contribuições do módulo de contratos por um registro de extensões (`ExtensionRegistry`).

## Números

- Testes: API 76, banco 37, worker 9, shared 15, contracts 2, **E2E 20** (16 no NexContratos, 4 no Painel NexMind). Lint, typecheck e build verdes.

## Pendências e limites conhecidos

1. **Aditivos e apostilamentos** (fase 04): sem eles, prorrogação e reajuste não têm como ser registrados depois da aprovação.
2. **Importação de dados** (`contracts.import`) e catálogo de itens: os itens têm descrição e unidade livres.
3. **Escopo por designação no banco**: a regra (D) está no serviço e testada; a política RLS adicional prevista na matriz ainda não foi criada.
4. **Fornecedor sem consulta externa** (Receita, SICAF, certidões): o cadastro valida só o dígito verificador.
5. **Aviso de designação** só no sistema (sem e-mail).
6. **Alertas** cobrem vigência vencida, vencimento próximo (janela em `contracts.expiry_alert_days`, padrão 90 dias), contrato sem gestor e rascunhos para aprovar. Garantias, fiscalizações, documentos, notas, ocorrências, saldo e certidões dependem dos módulos seguintes.
7. **Seed**: a área de contratos do órgão de exemplo passou a ter alcance sobre a entidade Prefeitura inteira (antes, só o DECON).
8. O ramo remoto `feat/design-system-02a` continua precisando ser apagado manualmente no GitHub.

## Próximo passo sugerido

Fase 04: aditivos, apostilamentos e garantias, que destravam prorrogação, reajuste e o "valor atualizado" do painel.

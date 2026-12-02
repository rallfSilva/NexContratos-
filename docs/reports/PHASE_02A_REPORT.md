# Relatório da fase 02A: experiência base do NexContratos

Data: 02/12/2026 · Repositório: `rallfSilva/NexContratos-` · PRs #7 a #11

A fase 02A entrega a casca do produto (visual, navegação, avisos, busca e painel) usando só dados que já existem. Os indicadores contratuais ficam para a fase 02B, quando o domínio de contratos existir.

## O que foi entregue

| Entrega | PR  | Conteúdo                                                                                                                                                         |
| ------- | --- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 1       | #7  | Design system: tokens semânticos, tema claro/escuro/sistema sem piscar, ícones Lucide, Dialog, Drawer, Dropdown, Tabs, Tooltip, DataTable, formulários e estados |
| 2       | #8  | AppShell: sidebar agrupada e recolhível, menu mobile, breadcrumb, cabeçalho com instituição, busca, sino, ajuda, tema e usuário; módulos futuros em "Em breve"   |
| 3       | #9  | Central de notificações: contador no sino, filtros por situação e categoria, paginação por cursor, marcar uma ou todas como lidas, links só internos             |
| 4       | #10 | Busca global (Ctrl+K ou "/"): usuários e unidades do próprio órgão, cada tipo só com a permissão de leitura; tipos contratuais listados como indisponíveis       |
| 5       | #11 | Painel com indicadores do núcleo, "Atenção do gestor", últimas movimentações e grade contratual "Em breve"; página Minha área                                    |

## Números

- Testes: API 57, banco 32, shared 15, worker 9, contracts 2, **E2E 17** (13 no NexContratos, 4 no Painel NexMind). Lint, typecheck e build verdes; CI verde em todos os PRs.

## Decisões

- **Nenhum número fictício.** Indicador sem domínio volta da API como `unavailable` e a tela mostra "Em breve".
- **Permissão decide o que é calculado**, não só o que é exibido: a API nem consulta o bloco que o perfil não pode ver.
- Movimentações recentes mostram o órgão inteiro para quem lê auditoria e só as próprias ações para os demais perfis.
- Preferências de tema e de menu ficam em cookie e são lidas no servidor, então a página não pisca.

## Pendências e limites conhecidos

1. **Swagger/OpenAPI** não foi exposto e o `pnpm dev` da API com tsx continua quebrado (dispensados pelo usuário nesta fase; a API roda por `node dist/main.js`).
2. **Testes de componentes** (unitários de UI) não foram escritos; a cobertura de interface é por E2E.
3. Os **alertas do núcleo** cobrem auditoria, falhas de login e convites antigos. Os oito alertas contratuais dependem da fase 02B.
4. A busca cobre usuários e unidades; contratos, fornecedores e documentos entram com os respectivos domínios.
5. O ramo remoto `feat/design-system-02a` sobrou de uma tentativa anterior e precisa ser apagado manualmente no GitHub.

## Próximo passo

Fase 02B: domínio de contratos e os indicadores e alertas contratuais que hoje aparecem como "Em breve".

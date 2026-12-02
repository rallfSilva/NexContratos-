# Frontend: design system, login e telas administrativas

> Implementado na Etapa E. Marca em [BRAND.md](../brand/BRAND.md); acesso em [AUTHENTICATION.md](../security/AUTHENTICATION.md).

## Design system (`packages/ui`)

- Tokens oficiais NexMind (Tailwind 4, `@nexmind/config/tailwind/nexmind.css`) e foco visível em anel duplo.
- `NexMindLogo` e `NexMindSymbol` (variantes `light`, `dark`, `mono`) saem dos SVGs oficiais sem alterar o desenho: `pnpm --filter @nexmind/ui generate:logo` regenera `src/logo-markup.ts`.
- Componentes: `Button`, `Card`, `Badge` (situação sempre com ícone e texto), `Table`, `PageHeader`, `Stat`, `Field`, `EmptyState`.
- Contraste: o símbolo turquesa aparece só sobre branco ou sobre fundos escuros (decisão T6). Navegação em #1E5470 com texto branco; botões primários em #34729C com texto branco (5,21:1).

## Login (`apps/contratos-web`)

Authorization Code + PKCE (S256) feito **no servidor do Next**:

1. `/login` gera `state`, `nonce` e `code_verifier` (guardados no Redis por 10 min; o `state` também vai em cookie httpOnly) e redireciona ao Keycloak.
2. `/callback` confere `state` (uso único) e `nonce`, troca o código por tokens pelo canal servidor-a-servidor e cria a sessão.
3. Os tokens ficam **no Redis**; o navegador recebe só um identificador aleatório em cookie httpOnly (`SameSite=Lax`, `Secure` em HTTPS). Nenhum token chega ao JavaScript da página, e o logout apaga a sessão de verdade.
4. O access token é renovado com o refresh token quando faltam menos de 30 s; se a renovação falha, a sessão termina.
5. `/logout` (POST) apaga a sessão e encerra a sessão no Keycloak. O `returnTo` aceita só caminhos internos (sem redirecionamento aberto).

Quem tem vínculo com mais de um órgão cai em `/orgao`; a escolha vira o cabeçalho `X-Tenant`, sempre revalidado pela API.

## Telas

| Rota                | Permissão                                    | Conteúdo                                                                       |
| ------------------- | -------------------------------------------- | ------------------------------------------------------------------------------ |
| `/`                 | login                                        | painel: indicadores do núcleo, atenção do gestor, movimentações                |
| `/minha-area`       | login                                        | dados, perfis, notificações e ações do próprio usuário                         |
| `/busca`            | login                                        | busca global; cada tipo só aparece com a permissão de leitura                  |
| `/usuarios`         | `core:user:read`                             | servidores, perfis e alcance (entidade/unidade), busca e filtro                |
| `/unidades`         | `core:org_unit:read`                         | cada CNPJ como entidade, com a árvore de unidades                              |
| `/perfis`           | `core:role:read`                             | perfis e quantidade de permissões                                              |
| `/auditoria`        | `core:audit:read`                            | trilha paginada; "Verificar integridade" com `core:audit:verify`               |
| `/acessos`          | `core:access_log:read`                       | entradas, saídas e falhas de acesso                                            |
| `/configuracoes`    | `core:settings:read`                         | parâmetros do órgão; edição (com motivo) com `core:settings:update`            |
| `/contratos`        | `contracts:contract:read` ou `read_assigned` | lista com busca, situação e vencimento; detalhe com itens, designações e ações |
| `/contratos/novo`   | `contracts:contract:create`                  | rascunho com itens; aprovação pela autoridade na página do contrato            |
| `/fornecedores`     | `contracts:supplier:read`                    | lista, detalhe com contratos, cadastro e edição (`create`/`update`)            |
| `/gestores-fiscais` | `contracts:designation:read`                 | designações vigentes ou todas, por função                                      |
| `/notificacoes`     | `core:notification:read`                     | notificações do próprio usuário, filtros e marcar como lidas                   |
| `/modulos/<slug>`   | login                                        | módulo previsto, sem dados (`ModulePlaceholder`)                               |

O menu mostra só o que o perfil abre, mas **quem protege é a API**: digitar o endereço de uma tela sem permissão mostra o aviso de acesso negado, vindo do 403 do servidor.

## Painel e Minha área (fase 02A)

O painel lê `GET /v1/dashboard/summary`, `/alerts` e `/recent-activity`; a Minha área lê `GET /v1/me/dashboard`. A API calcula cada bloco só quando o perfil tem a permissão (por exemplo, usuários ativos exigem `core:user:read`), sempre no contexto do órgão.

Com o módulo de contratos, o painel mostra os indicadores contratuais reais (total, vigentes, encerrados, suspensos, próximos do vencimento e valor global), sempre no alcance do perfil, e os alertas de vigência vencida, vencimento próximo, contrato sem gestor e rascunhos para aprovar. A Minha área lista os contratos em que o servidor está designado. Essas contribuições chegam ao core pelo `ExtensionRegistry`, sem o core importar o produto.

**Sem números inventados.** Os indicadores e alertas contratuais (total de contratos, valores, fiscalizações, garantias etc.) vêm com `status: 'unavailable'` e aparecem como "Em breve", sem valor, até o domínio de contratos existir (fase 02B). As ações da auditoria ganham rótulos legíveis em `AUDIT_ACTION_LABELS` (`@nexmind/contracts`).

## Formulários do módulo de contratos

Os formulários usam ações de servidor com `useActionState`: a API valida, e o erro volta campo a campo (RFC 7807, `errors[]`) sem perder o que foi digitado. Ações que exigem motivo (suspender, encerrar, rescindir, revogar designação) abrem um diálogo com o campo de motivo. Os botões só aparecem quando a API informa em `can` que a ação é permitida; o servidor confere de novo.

## Teste de ponta a ponta

`pnpm --filter @nexmind/contratos-web e2e` (Playwright, contra a pilha real no ar) cobre: rota protegida → entrada; login → tela de usuários com perfil e alcance, busca e logout; menu e telas conforme o perfil; escolha de órgão para quem tem dois vínculos; administrador caindo na verificação em duas etapas; shell (menu agrupado, recolher, tema); notificações; busca global; painel e Minha área; fornecedores, contratos (rascunho, aprovação, designação) e o alcance do fiscal.

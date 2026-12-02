# Relatório da fundação: NexMind / NexContratos (fase 01, etapas A a F)

Data: 01/12/2026 · Repositório: `rallfSilva/NexContratos-` · PRs #1 a #6

## O que foi entregue

| Etapa | Entrega                                                                                                                                     | Evidência                                                                         |
| ----- | ------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------- |
| A     | Monorepo pnpm + Turborepo, config compartilhada, Docker Compose (PostgreSQL 18, Redis, Keycloak, S3, Mailpit, OpenTelemetry), health checks | `pnpm dev:up` com tudo saudável; CI                                               |
| B     | Banco, migrações, RLS forçado, papéis sem BYPASSRLS, seed fictício                                                                          | 6 testes de isolamento obrigatórios + estruturais, contra PostgreSQL real         |
| C     | Keycloak (realm único, MFA condicional), AuthGuard, tenant por vínculo validado, módulos por plano, RBAC com escopo, SoD, RFC 7807          | testes de token, órgão, módulo, permissão, escopo por unidade, negação por padrão |
| D     | Auditoria com cadeia de hashes no banco, logs de acesso, outbox, worker BullMQ, e-mail                                                      | adulteração detectada até por superusuário; e-mail chegando no Mailpit            |
| E     | Design system, login OIDC (PKCE) no servidor, telas administrativas reais                                                                   | Playwright: login → tela de usuários                                              |
| F     | Painel NexMind (somente leitura), login compartilhado (`web-auth`), E2E no CI, documentação                                                 | Playwright do painel; CI                                                          |

## Números

- Testes: banco 32, API 50, worker 8, shared 15, contracts 2, **E2E 9** (5 no NexContratos, 4 no Painel). Lint, typecheck e build verdes em todos os pacotes.
- Segurança: `pnpm audit --prod --audit-level=high` sem achados altos (restam 4 moderados em dependências de desenvolvimento).

## Decisões que valem ser lembradas

- **Cliente = prefeitura; cada CNPJ (secretaria ou fundo) = entidade dentro dele**, com unidades próprias. Isolamento entre clientes pelo banco (RLS); entre entidades e unidades, pelo escopo dos perfis.
- **Fiscal setorial** criado como perfil próprio, limitado a unidade.
- **Três planos fictícios** até a definição dos planos comerciais.
- **Turquesa da logo só na marca**, sempre com contraste; o resto da interface usa a paleta oficial.
- **MFA por papel de realm** (`mfa-required`) em vez de grupo; administradores do órgão e da plataforma recebem o papel.
- **Tokens no servidor**: o navegador nunca vê access nem refresh token (ficam no Redis; cookie httpOnly com identificador).
- SeaweedFS como S3 de desenvolvimento (as imagens do MinIO não estavam disponíveis).

## Pendências e limites conhecidos (sem maquiagem)

1. **Telas de usuários, perfis e unidades são de consulta.** As permissões de convidar, suspender, criar unidade e atribuir perfil existem na matriz, mas as ações (e a API delas) ainda não foram feitas. Só **configurações** têm edição.
2. **Painel NexMind é somente leitura.** Suspender cliente, trocar plano e acesso de suporte precisam de trilha de auditoria própria da plataforma (decisão de modelagem pendente).
3. **Logs de acesso** registram só falha de autenticação. Entrada, saída e renovação de sessão ainda não são gravadas.
4. **Sincronização do MFA por órgão** (`security.mfa_required_for_all` → papel no Keycloak) ainda não existe; hoje o papel vem do seed de desenvolvimento.
5. **Realm de produção** não foi definido (SMTP, política de senha, tempo de sessão, brute force). O realm gerado é só para desenvolvimento e inclui o cliente `dev-cli`, que nunca deve ir para produção.
6. **E2E de administrador** para no formulário de OTP (a configuração do autenticador não é automatizada).
7. **IP real atrás de proxy**: falta configurar `trust proxy` e o encaminhamento do IP antes de ir para produção.
8. **Modo escuro** do design system está especificado na marca, mas não implementado.
9. **Valores legais que variam por ente** (CONFLICTS J1) continuam em `tenant_settings` com sinalização de validação local; nenhuma regra foi fixada em código.
10. A Etapa F foi validada localmente; o **E2E no CI** roda pela primeira vez neste PR.

## Próximos passos sugeridos

1. Ações de gestão de usuários e unidades (convite, suspensão, atribuição de perfil com SoD, criação e arquivamento de unidades), todas com auditoria.
2. Trilha de auditoria da plataforma e ações do Painel NexMind.
3. Cadastros base (fornecedores) e o módulo de contratos e designações da fase 01.
4. Realm de produção e pipeline de implantação.

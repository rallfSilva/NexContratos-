# Relatório da fase 13: Portal do Contratado e experiência mobile

Data: 12/12/2026 · Repositório: `rallfSilva/NexContratos-` · Base: `reports/PROMPT_13_REVISADO.md` e `reports/PHASE_13_ANALYSIS.md` · PRs #84 a #93

A fase 13 abre um canal externo, seguro e rastreável entre o órgão e a empresa contratada durante a execução do contrato. Também revisa as telas internas de campo para o celular e torna os dois apps instaláveis como PWA. O foco segue sendo gestão de contratos: não há compras, licitação, marketplace, autocadastro de empresa nem cadastro comercial. A fase 09 (terceirização) não foi tocada. O modo offline fica para a fase 13B, que **não** foi iniciada.

## Decisões aplicadas

| Decisão                              | Como ficou                                                                                                                                 |
| ------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------ |
| D1: portal agora, offline na 13B     | O service worker guarda só a casca e a página "sem conexão"                                                                                |
| D2: mesmo realm, identidade separada | Cliente `portal-contratado` e papel `external` no realm `nexmind`; a conta externa é `contracts.portal_accounts`, nunca `core.memberships` |
| D3: app separado                     | `apps/portal-web` (porta 3002), cookie e subdomínio próprios                                                                               |
| D4: obrigações leves                 | `contracts.contract_obligations` com periodicidade simples                                                                                 |
| D5: comunicações da fase 05          | Canal `portal` em `occurrence_communications`, sem tabela nova de comunicação                                                              |
| D7: dois perfis                      | `consulta` e `atuacao`, por contrato                                                                                                       |
| D8: quem concede                     | Gestor do contrato ou quem tem `contracts:portal:manage`                                                                                   |
| D9: nota fiscal                      | A contratada envia o arquivo; o financeiro registra e vincula                                                                              |
| D10: MFA                             | Obrigatório para externos (papel `mfa-required` e `amr` com `otp`)                                                                         |
| D11: visibilidade                    | Só dados básicos por padrão; o resto, por "Disponibilizar à contratada" ou pela configuração do órgão                                      |

## Entregas e PRs

| Entrega | PR       | Conteúdo                                                                                                                                                                  |
| ------- | -------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 0       | #84      | Limpeza diária das chaves de idempotência, limite de requisições no Redis (por IP e por conta), antivírus obrigatório para envio externo                                  |
| 1       | #85      | Identidade externa, concessões, `PortalGuard`, convite pelo Keycloak, suspensão e revogação com fim de sessão, logs de acesso, teste de isolamento por varredura de rotas |
| 2       | #86      | `apps/portal-web` (entrada, início, contratos), "Disponibilizar à contratada", configuração do órgão, gestão interna em `/acessos-externos` e na aba do contrato          |
| 3       | #87, #88 | Comunicações pelo portal: ciência, resposta com anexos, manifestação espontânea em ocorrência                                                                             |
| 4       | #89      | Solicitações, documentos com análise e versões, obrigações                                                                                                                |
| 5       | #90      | Medições disponibilizadas, documentos de medição, envio de nota fiscal e vínculo pelo financeiro                                                                          |
| 6       | #91      | Avisos à contratada e à equipe, prazo próximo e vencido no worker, preferências de e-mail                                                                                 |
| 7       | #92      | Painel de campo em Minha área, PWA dos dois apps, revisão em 360 px                                                                                                       |
| 8       | #93      | E2E do portal contra a pilha completa, três correções encontradas por ele, guia de implantação, manuais e este relatório                                                  |

## Arquitetura do portal

```
contratada ──► portal-web (Next, cookie próprio) ──► Keycloak (cliente portal-contratado, OTP)
                    │
                    └──► API /v1/portal/*  (@Portal)
                           TenancyGuard: token do portal só nas rotas @Portal; servidor recebe 403 nelas
                           PortalGuard: amr otp, contas do sub, X-Tenant entre as próprias contas,
                                        conta suspensa → 403, módulo contracts.supplier_portal
                           PortalAccess.contractOr404 → contracts.portal_can_access (função única)
                           RLS do órgão com a participação sentinela PORTAL_MEMBERSHIP_ID
```

- Toda consulta externa parte das concessões ativas e passa por `contracts.portal_can_access`: conta ativa, concessão não revogada e dentro da validade, contrato do mesmo fornecedor, nem rascunho nem cancelado, e no máximo N dias depois do fim da vigência (padrão 90).
- Inexistente e não concedido dão o mesmo 404. Os IDs são uuidv7.
- O que a contratada grava (resposta, ciência, manifestação, envio de nota) é protegido por gatilhos `guard_*`: não muda depois e nunca é apagado.
- Os avisos usam `contracts.portal_notifications` com chave de deduplicação por conta. O e-mail sai pelo worker só com aviso e link, e respeita `core.notification_preferences` e a chave do órgão.

## Tabelas e migrações

| Migração                            | Tabelas e funções                                                                                                                                                   |
| ----------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `0045_portal_identity`              | `portal_accounts`, `portal_contract_grants`, `portal_can_access`, `portal_resolve_accounts`, guards de conta e concessão, `portal_account_id` em `core.access_logs` |
| `0046_portal_sharing`               | `portal_shares` (quem disponibilizou, quando, desfazer com motivo)                                                                                                  |
| `0047_portal_communications`        | Origem, ciência e resposta por conta em `occurrence_communications`; `portal_communication_attachments`                                                             |
| `0048_portal_obligations`           | `contract_obligations` e eventos, `contractor_requests` e eventos, `portal_document_reviews`; documento ligado a solicitação e obrigação                            |
| `0049_portal_measurements_invoices` | `portal_invoice_submissions`; documento ligado à medição; `contracts:portal:read` para o financeiro                                                                 |
| `0050_portal_notifications`         | `portal_notifications`, `core.notification_preferences`, alerta `contractor_request_overdue`                                                                        |

Todas as tabelas novas têm RLS por órgão (`core.apply_tenant_rls`), chave composta `(tenant_id, id)` e nenhuma permissão de DELETE para o papel da aplicação. O modelo está em `docs/database/DATABASE_MODEL.md`.

## Permissões

| Permissão                       | Perfis padrão                                            |
| ------------------------------- | -------------------------------------------------------- |
| `contracts:portal:read`         | gestor, fiscais, contratos, financeiro, controle interno |
| `contracts:portal:manage`       | gestor, contratos                                        |
| `contracts:portal:share`        | gestor, fiscais, contratos                               |
| `contracts:request:manage`      | gestor, fiscais, contratos                               |
| `contracts:obligation:read`     | gestor, fiscais, contratos, controle interno             |
| `contracts:obligation:manage`   | gestor, fiscais, contratos                               |
| `contracts:obligation:validate` | gestor, contratos                                        |

A matriz completa está em `docs/security/PERMISSIONS_MATRIX.md`. O externo não tem permissão interna nenhuma: o perfil da concessão (`consulta` ou `atuacao`) decide o que ele pode fazer no portal.

## Testes e resultados

### Integração da API (`portal.integration.test.ts`, 51 testes, Testcontainers com Postgres e Redis reais)

Cobrem convite e ativação, MFA, escolha de órgão, concessão, troca de perfil, suspensão, reativação, revogação, vencimento, contrato encerrado, disponibilização e desfazer, comunicações, solicitações, documentos, obrigações, medições, notas fiscais, avisos, preferências e painel de campo. Junto com eles rodam `rate-limit.test.ts` (8 testes, limite no login e no envio) e `portal-alerts.test.ts` no worker (3 testes, prazo próximo e vencido sem duplicata).

### Matriz de isolamento

| Quem                            | Rotas internas    | Rotas do portal        | Contrato concedido | Não concedido, mesmo fornecedor | Outro fornecedor | Outro órgão |
| ------------------------------- | ----------------- | ---------------------- | ------------------ | ------------------------------- | ---------------- | ----------- |
| Contratada (consulta)           | 403 em todas      | permitidas, só leitura | vê                 | 404                             | 404              | 404         |
| Contratada (atuação)            | 403 em todas      | permitidas             | vê e envia         | 404                             | 404              | 404         |
| Contratada suspensa ou revogada | 403               | 403                    | não                | não                             | não              | não         |
| Servidor do órgão               | conforme o perfil | 403 em todas           | —                  | —                               | —                | —           |

As linhas de rotas são verificadas por varredura automática: o teste lê todas as rotas declaradas na API, confere que encontrou as do portal e as internas, e chama cada uma com os dois tokens. As colunas de contrato passam por todas as rotas do portal que recebem contrato. A mesma pessoa com contas em dois órgãos só vê, em cada órgão, o contrato daquele órgão.

### Ponta a ponta (Playwright)

- `portal.spec.ts` (novo): convite e concessão pela API, entrada real no Keycloak com cadastro do autenticador (TOTP), contrato concedido na lista, aviso da solicitação uma vez só, resposta com PDF, análise e aprovação pela equipe, aviso "foi aprovado". Tudo a 360 px, conferindo que não há rolagem lateral.
- `pwa.spec.ts`: manifesto válido, service worker registrado, cache só da casca, página sem conexão.
- **Resultado local contra a pilha completa** (API, worker, Postgres, Redis, Keycloak, armazenamento S3, Mailpit, `contratos-web` e `portal-web` em build de produção): **65 de 65 testes E2E passaram**, nas 22 especificações, inclusive as das fases anteriores. Não houve regressão.
- Correções feitas por causa do E2E: `view-realm` na conta de serviço do Keycloak (o convite real falhava com 503), cabeçalho do portal largo demais a 360 px com avisos não lidos, e o rótulo `sr-only` das tabelas criando rolagem lateral na página do contrato.

### CI

Cada entrega passou no CI completo antes do merge: lint, tipos, testes unitários, integração com Testcontainers, verificação de deriva das migrações e build.

## Pendências de configuração externa

Detalhes em `docs/operations/PORTAL_DEPLOY.md`.

1. **Keycloak:** conta de serviço com `view-realm` (num realm já existente, o papel precisa ser adicionado à mão), SMTP do realm para o e-mail de ativação, URLs do subdomínio no cliente `portal-contratado`.
2. **Subdomínio do portal** com certificado TLS.
3. **SMTP de produção** com TLS e `PORTAL_EMAIL_ENABLED=true`.
4. **ClamAV** acessível ao worker, com `ANTIVIRUS_MODE=worker` (a API não sobe com o portal ligado e o antivírus desligado em produção).
5. **Termo de uso e aviso de privacidade** revisados pelo órgão.
6. Ícones definitivos, se o órgão quiser marca própria.

## Limitações conhecidas

- **Sem offline** (fase 13B), sem notificação push e sem recurso nativo. As telas não anunciam nada disso.
- **O e-mail de convite não foi exercitado de ponta a ponta.** Ele sai do próprio Keycloak (`execute-actions-email`) e depende do SMTP do realm. No E2E, a ativação foi feita pela conta de serviço; o cadastro do autenticador e a entrada foram reais.
- **O antivírus não rodou no E2E** (`ANTIVIRUS_MODE=off` no desenvolvimento). O fluxo pendente, liberado e barrado está coberto pelos testes do worker com um clamd falso, e a recusa de subir sem antivírus em produção está coberta na API.
- **Termo de uso e aviso de privacidade** ainda não existem no portal.
- A sessão do portal expira por inatividade conforme o realm (30 min) e de forma absoluta em `PORTAL_SESSION_TTL_SECONDS` (4 h). A lista de sessões ativas fica no console de conta do Keycloak, não no portal.
- **No CI, o E2E do portal é pulado.** A pilha Docker do CI usa as imagens de produção sem ClamAV, e a API recusa ligar o portal sem antivírus. O teste exige `PORTAL_ENABLED=true` e roda na pilha local de desenvolvimento (resultado acima). Para rodá-lo no CI, é preciso subir o perfil `antivirus` com `ANTIVIRUS_MODE=worker`, o que acrescenta o download da base do ClamAV a cada execução.
- O E2E usa o contrato do seed e acumula solicitações e documentos a cada execução. Isso não afeta o resultado, mas é recomendável recriar o banco de homologação depois de uma bateria longa.

## Instruções de homologação

1. Suba a pilha: `pnpm dev:up` (gera o realm com `view-realm`), `pnpm --filter @nexmind/database db:migrate` e `db:seed`.
2. No `.env`: `PORTAL_ENABLED=true` e um `DATA_ENCRYPTION_KEY`; para avisos por e-mail, `PORTAL_EMAIL_ENABLED=true` (o Mailpit em `localhost:8025` recebe tudo).
3. Faça o build e suba a API, o worker, o `contratos-web` (3000) e o `portal-web` (3002).
4. Rode `pnpm --filter @nexmind/contratos-web exec playwright test e2e/portal.spec.ts` com o `.env` carregado e `KEYCLOAK_ADMIN_CLIENT_SECRET` definido.
5. Para homologar à mão, siga os manuais: `docs/product/PORTAL_MANUAL_SERVIDOR.md` (como servidor `contratos@norte.exemplo.invalid`) e `docs/product/PORTAL_MANUAL_CONTRATADA.md`. Confira o checklist do item 6 de `docs/operations/PORTAL_DEPLOY.md`.

## Critérios de aceite

| Critério                                                                                                              | Situação                                                                                                          | Evidência                                                                                                                             |
| --------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------- |
| O externo entra com MFA e só vê contratos concedidos                                                                  | Atendido                                                                                                          | E2E com Keycloak e TOTP reais; integração "sem segundo fator, o portal recusa" e "só o contrato concedido aparece"                    |
| Nenhuma rota interna aceita o externo                                                                                 | Atendido                                                                                                          | Varredura automática: 403 em todas as rotas internas para o token do portal                                                           |
| A disponibilização explícita controla o que aparece                                                                   | Atendido                                                                                                          | "sem marcação, nada além dos dados básicos", "disponibilizado aparece", "desfeito some"                                               |
| Comunicação, ciência, resposta, manifestação, solicitação, documento, obrigação e envio de NF funcionam com auditoria | Atendido                                                                                                          | Blocos de integração das entregas 3 a 5; E2E da solicitação com resposta e análise                                                    |
| Nenhuma ação do externo produz efeito administrativo oficial                                                          | Atendido                                                                                                          | "enviar não é aprovar", "não consegue marcar cumprida", "nota fiscal enviada não cria registro financeiro", gatilhos de imutabilidade |
| As notificações chegam sem duplicata                                                                                  | Atendido                                                                                                          | "um aviso por conta, sem duplicar"; worker "uma vez por prazo"; E2E confere um aviso só                                               |
| As telas internas principais funcionam em 360 px                                                                      | Atendido, com correção nesta entrega                                                                              | E2E a 360 px sem rolagem lateral; a correção do `Table` vale para todas as tabelas                                                    |
| Os dois apps instalam como PWA                                                                                        | Atendido para o `contratos-web` no E2E; o `portal-web` usa o mesmo código (`@nexmind/ui/pwa`) e o mesmo manifesto | `pwa.spec.ts`                                                                                                                         |
| Os testes de isolamento passam                                                                                        | Atendido                                                                                                          | Matriz acima, no CI de cada entrega                                                                                                   |
| Não há regressão                                                                                                      | Atendido                                                                                                          | 65 de 65 E2E na pilha completa e CI verde em todas as entregas                                                                        |

Ficam fora do aceite técnico e dependem do órgão e da infraestrutura: SMTP, ClamAV, subdomínio, conta de serviço em produção e termos. Com eles configurados, a homologação real segue o roteiro acima.

**A fase 13 está pronta para validação. A fase 13B (offline) não foi iniciada.**

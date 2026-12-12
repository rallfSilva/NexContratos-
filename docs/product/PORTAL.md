# Portal do Contratado (fase 13)

> Em construção, uma entrega por PR. Base: `reports/PROMPT_13_REVISADO.md`. Só gestão de contratos: nada de compras, licitação, marketplace ou autocadastro de empresa.

## Princípios

- A pessoa externa nunca é usuário interno. A conta é de um órgão e ligada a um contato do fornecedor.
- O acesso a um contrato existe só por concessão explícita. Ser representante do fornecedor não dá acesso a nada.
- A contratada envia, responde e informa. Nunca aprova, atesta, liquida, paga nem altera registro oficial.
- Registro no portal não substitui intimação ou notificação formal quando o procedimento exigir outro meio.

## Entrega 0: pendências (PR #84)

Limite de requisições no Redis (`@RateLimit('portal')` e `@RateLimit('portal-upload')`), `PORTAL_ENABLED` e antivírus obrigatório para envio externo em produção. A limpeza diária das chaves de idempotência já existia no worker.

## Entrega 1: identidade externa e concessões

### Rotas internas (módulo `contracts.supplier_portal`)

| Rota                                                                        | Permissão                                        |
| --------------------------------------------------------------------------- | ------------------------------------------------ |
| `GET /v1/portal-accounts`, `GET /v1/portal-accounts/:id`                    | `contracts:portal:read`                          |
| `POST /v1/portal-accounts` (`contactId`)                                    | `contracts:portal:manage`                        |
| `POST /v1/portal-accounts/:id/resend-invite`                                | `contracts:portal:manage`                        |
| `POST /v1/portal-accounts/:id/suspend`, `/reactivate`, `/revoke` (motivo)   | `contracts:portal:manage`                        |
| `GET /v1/contracts/:id/portal-grants`                                       | `contracts:portal:read`                          |
| `POST /v1/contracts/:id/portal-grants` (conta, perfil, validade, motivo)    | `contracts:portal:manage` no alcance do contrato |
| `PATCH /v1/portal-grants/:id`, `POST /v1/portal-grants/:id/revoke` (motivo) | `contracts:portal:manage` no alcance do contrato |

### Rotas do portal (`@Portal()`, só token do cliente `portal-contratado`)

| Rota                           | O que faz                                                          |
| ------------------------------ | ------------------------------------------------------------------ |
| `GET /v1/portal/me`            | Pessoa e órgãos em que tem conta (sem escolher órgão)              |
| `POST /v1/portal/session`      | Registra a entrada ou a troca de órgão no log de acesso            |
| `GET /v1/portal/contracts`     | Contratos concedidos e acessíveis hoje                             |
| `GET /v1/portal/contracts/:id` | Dados básicos do contrato concedido (404 igual para não concedido) |

Dados mostrados nesta entrega: número, objeto, entidade, situação, vigência, processo e o perfil da concessão. Valor, unidade, gestor e fiscal dependem da configuração do órgão (entrega 2).

### Regras

- Perfis: **consulta** (vê o que for disponibilizado) e **atuação** (também envia, responde e dá ciência, a partir da entrega 3).
- A concessão vale de `validFrom` até `validUntil` (opcional). Contrato em rascunho ou cancelado não recebe concessão. Depois do fim da vigência, o acesso continua pelos dias configurados no órgão (`daysAfterEnd` da chave `contracts.portal`, padrão 90).
- Revogar a conta revoga todas as concessões dela. Conta revogada não volta; convide de novo.
- Tudo grava auditoria; a pessoa externa aparece como `actor_type = external`.

### Configuração

`PORTAL_ENABLED`, `PORTAL_CLIENT_ID` (padrão `portal-contratado`), `PORTAL_MFA_REQUIRED`, `PORTAL_INVITE_REDIRECT_URL`, conta de serviço do Keycloak (`KEYCLOAK_ADMIN_*`, com `manage-users` e `view-realm`) e o cliente `portal-contratado` com o papel `external` no realm (já no `realm-nexmind.json`).

## Entrega 2: app do portal, disponibilização e gestão interna

### App `apps/portal-web` (porta 3002)

App Next separado, com cliente `portal-contratado`, cookies próprios (`nx_portal_*`), sessão com duração absoluta de `PORTAL_SESSION_TTL_SECONDS` (padrão 4 h) e faixa fixa "Área da contratada". Telas: entrar, escolha do órgão (quando a pessoa tem conta em mais de um), Início, Contratos, detalhe do contrato (com download dos documentos disponibilizados) e Minha conta (dados, órgãos, contratos e link para senha, segundo fator e sessões no Keycloak). Comunicações entraram na entrega 3; pendências entram no menu na entrega 4.

Variáveis: `PORTAL_APP_URL`, `PORTAL_CLIENT_ID`, `PORTAL_SESSION_TTL_SECONDS`, `OIDC_ISSUER_URL`, `API_INTERNAL_URL`, `REDIS_URL`. No Docker Compose, serviço `portal-web` no perfil `apps`.

### Disponibilizar à contratada

Nada além dos dados básicos aparece no portal sem a marcação explícita do servidor (`contracts.portal_shares`, quem e quando). Desfazer exige motivo e fica no histórico. Não entram: documento sigiloso ou cancelado, ocorrência cancelada, medição em rascunho ou cancelada, termo não formalizado.

| Rota                                                                       | Permissão                                       |
| -------------------------------------------------------------------------- | ----------------------------------------------- |
| `GET /v1/contracts/:id/portal-sharing` (registros do contrato e histórico) | `contracts:portal:read`                         |
| `POST /v1/contracts/:id/portal-shares` (`resourceType`, `resourceId`)      | `contracts:portal:share` no alcance do contrato |
| `POST /v1/portal-shares/:id/revoke` (motivo)                               | `contracts:portal:share` no alcance do contrato |
| `GET /v1/portal-settings`                                                  | `contracts:portal:read`                         |
| `PUT /v1/portal-settings` (opções e motivo)                                | `contracts:portal:manage`                       |

### Novas rotas do portal

| Rota                                                      | O que faz                                                                                                                          |
| --------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------- |
| `GET /v1/portal/home`                                     | Contratos concedidos, vigências perto do fim (dias de aviso do órgão) e últimas disponibilizações                                  |
| `GET /v1/portal/contracts/:id`                            | Agora traz documentos, ocorrências, medições e alterações disponibilizados, e valor, unidade, gestor e fiscais só se o órgão ligar |
| `GET /v1/portal/contracts/:id/documents/:documentId/file` | Baixa documento disponibilizado (404 igual para não disponibilizado; grava auditoria)                                              |

### Telas internas (contratos-web)

- Aba **Portal da contratada** no contrato: concessões (convidar contato, conceder, alterar, revogar) e a lista de registros com "Disponibilizar" e "Desfazer".
- **Portal da contratada** no menu (`/acessos-externos`): contas por fornecedor, situação e último acesso; detalhe com concessões, atividade (entradas e acessos negados) e suspender, reativar, revogar e reenviar convite.
- **Configuração do portal** (`/acessos-externos/configuracao`): valor, unidade, gestor, fiscais, dias depois da vigência e dias de aviso.

## Entrega 3: comunicações pelo portal

O órgão escolhe **Portal do Contratado** como meio de envio de uma comunicação já aprovada (o envio exige concessão ativa no contrato e a data é a do registro). A contratada vê, dá ciência, responde com anexos e pode mandar manifestação por iniciativa própria. A comunicação pelo portal não substitui intimação ou notificação formal quando o procedimento exigir outro meio; o aviso aparece nas telas.

### Banco (migração 0047)

- `occurrence_communications` ganhou `origin` (`orgao` ou `contratada`), `portal_account_id` (autor da manifestação), `acknowledged_at` e `acknowledged_by_account` (ciência) e `response_by_account` (quem respondeu). Ciência, resposta e autoria valem uma vez só; origem e autor não mudam (gatilho `guard_portal_communication`).
- Manifestação da contratada nasce com tipo `manifestacao_fornecedor`, situação `recebida` e destinatário "Gestão do contrato", sem passar por aprovação.
- `contracts.portal_communication_attachments`: anexos enviados pelo portal (arquivo em `core.files` com origem `external`, verificação antivírus), sem UPDATE nem DELETE.

### Rotas do portal

| Rota                                                               | O que faz                                                                                                                                  |
| ------------------------------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------ |
| `GET /v1/portal/communications` (`?contractId`)                    | Comunicações enviadas pelo portal e manifestações da empresa, com `pending` (precisa de ciência ou resposta) e `overdue`                   |
| `GET /v1/portal/communications/:id`                                | Detalhe, anexos e o que a pessoa pode fazer agora                                                                                          |
| `POST /v1/portal/communications/:id/acknowledge`                   | Dá ciência (`enviada` vira `recebida`), uma vez                                                                                            |
| `POST /v1/portal/communications/:id/response`                      | Resposta (multipart: `dados` com `responseText` e até 5 `arquivos` de 10 MB). Ocorrência em "aguardando manifestação" passa a "em análise" |
| `POST /v1/portal/contracts/:id/manifestations`                     | Manifestação (multipart: `subject`, `body`, `occurrenceId` opcional de ocorrência disponibilizada). Avisa gestor e fiscais designados      |
| `GET /v1/portal/communications/:id/attachments/:attachmentId/file` | Baixa anexo (só depois da verificação)                                                                                                     |

Só o perfil **atuação** dá ciência, responde e manifesta (403 para consulta). Comunicação de outro contrato ou sem concessão responde 404. Tudo é auditado com ator externo.

### Telas

- Portal: menu **Comunicações** (lista e detalhe com ciência, resposta e anexos), bloco de comunicações no contrato, **Nova manifestação** (também a partir de uma ocorrência) e aviso de pendências no Início.
- Interno: o detalhe da comunicação mostra ciência no portal, quem respondeu e os anexos da contratada (`GET /v1/communications/:id/portal-attachments/:attachmentId/file`); manifestação da contratada aparece na lista com o rótulo próprio e não pode ser cancelada.
- Ainda fora: as evidências das ocorrências não são disponibilizadas no portal.

## Entrega 4: solicitações, documentos e obrigações

### Banco (migração 0048)

- `contracts.contract_obligations`: obrigação do contrato (número `OBR-n` por contrato), critério de cumprimento, periodicidade (única, mensal, trimestral, anual), prazo, item e etapa opcionais, evidência exigida e situação. Situação final (cumprida, cumprida em parte, não cumprida) exige quem decidiu; as duas últimas e "em esclarecimento" exigem motivo. Final só volta a "pendente" ao abrir o próximo período.
- `contracts.contractor_requests`: solicitação à contratada (`SOL-n`): documento, esclarecimento ou comprovação de obrigação, com prazo e situação (`aguardando_envio`, `respondida`, `em_analise`, `atendida`, `complementacao`, `nao_atendida`, `cancelada`). O pedido não muda depois de criado.
- Histórico só de inclusão: `contract_obligation_events` e `contractor_request_events`. Ator externo só pode levar a obrigação a `em_analise` e a solicitação a `respondida` (checagem no banco).
- `contract_documents` ganhou `portal_account_id`, `request_id` e `obligation_id` (imutáveis) e os tipos `documento_contratada`, `resposta_solicitacao` e `comprovacao_obrigacao`. O documento enviado entra no índice documental com análise `pendente`; a nova versão substitui a anterior e volta a `pendente`.
- `contracts.portal_document_reviews`: uma análise por versão (aprovado, rejeitado, complementação; motivo para devolver), só inclusão.

### Rotas internas

| Rota                                                                                                                                       | Permissão                       |
| ------------------------------------------------------------------------------------------------------------------------------------------ | ------------------------------- |
| `GET /v1/contracts/:id/obligations`, `GET /v1/obligations/:id`                                                                             | `contracts:obligation:read`     |
| `POST /v1/contracts/:id/obligations`, `PUT /v1/obligations/:id`, `POST /v1/obligations/:id/status`, `POST /v1/obligations/:id/next-period` | `contracts:obligation:manage`   |
| `POST /v1/obligations/:id/validate`                                                                                                        | `contracts:obligation:validate` |
| `GET /v1/contracts/:id/portal-work`, `GET /v1/contractor-requests/:id`                                                                     | `contracts:portal:read`         |
| `POST /v1/contracts/:id/contractor-requests`, `POST /v1/contractor-requests/:id/decision`                                                  | `contracts:request:manage`      |
| `POST /v1/portal-documents/:id/review`                                                                                                     | `contracts:document:review`     |

### Rotas do portal

| Rota                                                                           | O que faz                                                                                                |
| ------------------------------------------------------------------------------ | -------------------------------------------------------------------------------------------------------- |
| `GET /v1/portal/pending`                                                       | Solicitações abertas, obrigações a comprovar e documentos devolvidos                                     |
| `GET /v1/portal/requests` (`?contractId`), `GET /v1/portal/requests/:id`       | Solicitações e detalhe                                                                                   |
| `POST /v1/portal/requests/:id/response`                                        | Resposta (multipart: `responseText` e até 5 `arquivos`; documento e comprovação exigem arquivo)          |
| `GET /v1/portal/obligations` (`?contractId`), `GET /v1/portal/obligations/:id` | Obrigações e detalhe                                                                                     |
| `POST /v1/portal/obligations/:id/proof`                                        | Comprovação (arquivos e observação); leva a "em análise"                                                 |
| `GET/POST /v1/portal/contracts/:id/sent-documents`                             | Documentos da empresa; envio por iniciativa própria ou nova versão de documento devolvido (`replacesId`) |
| `GET /v1/portal/sent-documents/:id/file`                                       | Baixa documento que a empresa enviou                                                                     |

Perfil consulta vê tudo e não envia (403). As obrigações do contrato aparecem para a contratada sem marcação de disponibilização, porque são dirigidas a ela. Gestor e fiscais designados recebem aviso no sistema a cada envio.

### Telas

- Interno: aba **Obrigações** no contrato (cadastrar, editar, mudar situação, decidir, abrir próximo período, página com histórico e comprovações) e, na aba **Portal da contratada**, **Solicitações à contratada** (criar, analisar, página com histórico) e **Documentos enviados pela contratada** (analisar e baixar).
- Portal: menu **Pendências**, detalhe da solicitação com resposta, detalhe da obrigação com comprovação, **Enviar documento** e **Enviar nova versão**, e no contrato as listas de solicitações, obrigações e documentos enviados.

## Entrega 5: medições e notas fiscais

### Banco (migração 0049)

- `contract_documents` ganhou `measurement_id` (imutável, mesmo contrato) e os tipos `documento_medicao` e `nota_fiscal`. Documento de medição entra na análise como `pendente`; nota fiscal fica fora da fila de análise documental (`nao_submetido`), porque quem confere é o financeiro.
- `contracts.portal_invoice_submissions`: nota enviada pela contratada com número, série, emissão, valor declarado, medição opcional e arquivo. Os dados declarados não mudam. O vínculo com a nota registrada em `contracts.invoices` (`invoice_id`, quem e quando) vale uma vez só, e cada nota registrada liga a um envio só.
- O perfil padrão **Setor financeiro** passou a ter `contracts:portal:read`, para acompanhar as notas enviadas.

### Rotas

| Rota                                          | O que faz                                                                                                             |
| --------------------------------------------- | --------------------------------------------------------------------------------------------------------------------- |
| `GET /v1/portal/measurements/:id`             | Medição disponibilizada: período, situação, motivo da devolução, documentos e notas. Não disponibilizada responde 404 |
| `POST /v1/portal/measurements/:id/documents`  | Documentos da medição (multipart, até 5 `arquivos`)                                                                   |
| `GET/POST /v1/portal/contracts/:id/invoices`  | Notas enviadas pela empresa e envio de nota (um arquivo e os dados; a medição precisa estar disponibilizada)          |
| `POST /v1/portal-invoices/:id/link` (interna) | Liga o envio à nota já registrada no financeiro. Permissão `contracts:invoice:create`; segunda vez responde 409       |

Enviar nota pelo portal não cria nota no financeiro, não é atesto, liquidação nem autorização de pagamento. A contratada vê só "registrada pelo órgão" ou "aguardando registro". Perfil consulta não envia (403).

### Telas

- Interno: na aba **Portal da contratada**, **Notas fiscais enviadas pela contratada** com download, atalho para registrar a nota no financeiro e o botão **Vincular** (para quem registra notas). Documentos enviados mostram a medição.
- Portal: página da medição (motivo da devolução, documentos, notas e envio), **Enviar nota fiscal** (do contrato ou da medição) e, no contrato, a lista de notas enviadas e o link de cada medição.

## Entrega 6: avisos e preferências

### Banco (migração 0050)

- `contracts.portal_notifications`: aviso à contratada, por conta, com categoria (`comunicacao`, `solicitacao`, `prazo`, `documento`, `medicao`, `obrigacao`, `acesso`), título, link interno do portal e `dedupe_key`. O índice único por conta e chave impede aviso repetido do mesmo fato. Depois de gravado, só muda a leitura (uma vez) e nada é apagado.
- `core.notification_preferences`: e-mail sim ou não por pessoa e categoria, para servidor (`user_id`) ou contratada (`portal_account_id`). Sem linha, o e-mail vale. A chave do órgão `contratos.alertas.email` desligada vence a preferência.
- `alert_deliveries` aceita `contractor_request_overdue`.

### Quando avisa

| Para quem                                                 | Evento                                                                                                                                                                       |
| --------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Contratada (quem tem acesso em vigor ao contrato)         | comunicação enviada pelo portal, nova solicitação, complementação pedida, documento analisado (aprovado, rejeitado, complementação), medição disponibilizada, nova obrigação |
| Contratada (a conta da concessão)                         | acesso concedido e acesso encerrado                                                                                                                                          |
| Contratada, rotina diária                                 | prazo próximo (dias de aviso das opções do portal) de solicitação, resposta a comunicação e obrigação, uma vez por prazo                                                     |
| Gestor e fiscais designados                               | documento, resposta, manifestação, comprovação e nota enviados pela contratada (como antes), agora com e-mail conforme a preferência                                         |
| Gestor, fiscais e quem gerencia o contrato, rotina diária | prazo da contratada vencido em solicitação, uma vez por prazo                                                                                                                |

O e-mail leva só o aviso e o link, nunca o conteúdo nem anexos. Ele sai pela outbox só quando `PORTAL_EMAIL_ENABLED=true`, há endereço do app (`PORTAL_APP_URL` ou `CONTRACTS_APP_URL`), o órgão não desligou os e-mails e a pessoa não recusou a categoria. Sem isso, o aviso fica só no sistema, e a tela de configuração do portal diz qual é o caso. Os alertas diários internos que já existiam passaram a respeitar a preferência da pessoa.

### Rotas

| Rota                                                                                           | O que faz                                                |
| ---------------------------------------------------------------------------------------------- | -------------------------------------------------------- |
| `GET /v1/portal/notifications` (`?status=unread`), `GET /v1/portal/notifications/unread-count` | Avisos da própria conta                                  |
| `POST /v1/portal/notifications/:id/read`, `POST /v1/portal/notifications/read-all`             | Leitura                                                  |
| `GET/PUT /v1/portal/notification-preferences`                                                  | Preferências de e-mail da contratada                     |
| `GET/PUT /v1/notifications/preferences` (interna)                                              | Preferências de e-mail do servidor                       |
| `GET /v1/portal-settings/email-status` (interna, `contracts:portal:read`)                      | Se o e-mail do portal está configurado e ligado no órgão |

### Telas

- Portal: menu e atalho **Avisos** com o número de não lidos, lista com "marcar todos como lidos" e **Avisos por e-mail** em Minha conta.
- Interno: **Avisos por e-mail** na página de notificações e a situação do e-mail na configuração do portal.

## Entrega 7: celular e PWA

### Painel de campo

`GET /v1/me/field-panel` (módulo `contracts.inspection`, `contracts:inspection:read`) traz o dia de quem fiscaliza, só nos contratos em que a pessoa tem designação vigente:

- inspeções de hoje em que ela é a responsável;
- ocorrências abertas;
- prazos dos próximos 7 dias e vencidos (resposta da contratada a comunicação, solicitação, obrigação);
- respostas e manifestações da contratada nos últimos 15 dias.

Em **Minha área**, o bloco "Hoje em campo" mostra esse painel numa coluna, com links grandes, além do total de **Minhas tarefas**. Quem não tem a fiscalização não vê o bloco.

### PWA (contratos-web e portal-web)

- Manifesto (`/manifest.webmanifest`), ícones 192 e 512 (inclusive maskable) e ícone da tela inicial do iPhone.
- Service worker em `/sw.js`. Ele guarda **só a casca**: a página `/offline`, o manifesto e os ícones. Navegação vai sempre à rede e, sem conexão, mostra "Sem conexão". Nenhum dado de contrato, documento ou resposta da API fica no aparelho.
- Aviso de versão nova com o botão "Atualizar". A versão vem de `APP_VERSION` no build; sem ela, vale a data do build. A versão aparece na página de instalação e na página sem conexão.
- Tela **Instalar no aparelho** (`/instalar`), com link em Minha área e em Minha conta do portal. Tem botão quando o navegador oferece a instalação e instruções para Android, iPhone e computador quando não oferece.
- Não há funcionamento offline, notificação push nem recurso nativo. As telas não anunciam nada disso.

### Revisão em 360 px

As tabelas já rolam na horizontal dentro do componente `Table`. O painel de campo e as telas novas do portal usam uma coluna até o tablet. O teste `apps/contratos-web/e2e/pwa.spec.ts` confere, a 360 px, o manifesto, a instalação sem erro, o cache só da casca, a página sem conexão e a ausência de rolagem lateral.

## Entrega 8: ponta a ponta, documentação e relatório

### E2E do portal (`apps/contratos-web/e2e/portal.spec.ts`)

A 360 px, contra a pilha completa (API, worker, Keycloak, `contratos-web` e `portal-web`):

1. O setor de contratos cria o contato, convida e concede o contrato com perfil atuação (`e2e/support/portal-setup.ts`, pela API e pela conta de serviço do Keycloak).
2. A contratada entra no portal pelo Keycloak e cadastra o autenticador (TOTP calculado no teste).
3. Vê só o contrato concedido; o órgão faz uma solicitação; o aviso aparece uma vez em **Avisos**.
4. A contratada responde com um PDF; a equipe abre a aba do portal no contrato e aprova o documento.
5. A contratada recebe o aviso "foi aprovado".

Cada passo confere que não há rolagem lateral. O teste é pulado sem `KEYCLOAK_ADMIN_CLIENT_SECRET` no ambiente.

### Correções que o E2E encontrou

- A conta de serviço `nexmind-api-admin` não tinha `view-realm` e o convite dava 503 ao ler o papel `external`. O gerador do realm passou a incluir o papel (ver `docs/operations/PORTAL_DEPLOY.md` para realms existentes).
- O cabeçalho do portal passava da tela a 360 px quando havia avisos não lidos.
- O `Table` de `@nexmind/ui` não continha o rótulo `sr-only` "Ações": sem `position: relative` no contêiner com rolagem, o rótulo escapava e criava rolagem lateral na página do contrato.

### Documentos

- Implantação: `docs/operations/PORTAL_DEPLOY.md` (cliente Keycloak, conta de serviço, subdomínio, SMTP, ClamAV).
- Manuais: `docs/product/PORTAL_MANUAL_SERVIDOR.md` e `docs/product/PORTAL_MANUAL_CONTRATADA.md`.
- Relatório: `docs/reports/PHASE_13_REPORT.md`.

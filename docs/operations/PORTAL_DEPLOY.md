# Implantação do Portal do Contratado

Guia para ligar o portal (fase 13) em homologação ou produção. O código não depende de nenhum destes itens para compilar e passar nos testes. Sem eles, a homologação real fica bloqueada.

## 1. Keycloak

O portal usa o mesmo realm `nexmind` dos servidores, com cliente e papel próprios. O arquivo `infrastructure/keycloak/realm-nexmind.json` já traz tudo; num realm importado antes da fase 13, crie à mão:

| Item                 | Valor                                                                                                                                                                                       |
| -------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Cliente              | `portal-contratado`, público, fluxo padrão com PKCE `S256`, audiência `api` (mapper igual ao do `contratos-web`)                                                                            |
| Redirect URIs        | `https://<subdomínio-do-portal>/*`                                                                                                                                                          |
| Web origins          | `https://<subdomínio-do-portal>`                                                                                                                                                            |
| Post logout redirect | `https://<subdomínio-do-portal>/*`                                                                                                                                                          |
| Papéis de realm      | `external` (pessoa da contratada) e `mfa-required` (força o OTP)                                                                                                                            |
| Conta de serviço     | cliente confidencial `nexmind-api-admin` (`KEYCLOAK_ADMIN_CLIENT_ID`/`_SECRET`) com os papéis do cliente `realm-management`: `view-users`, `query-users`, `manage-users` e **`view-realm`** |

`view-realm` é necessário para a API ler os papéis `external` e `mfa-required` antes de atribuí-los no convite. Sem ele, o convite responde 503 ("O provedor de identidade não respondeu como esperado"). Num realm que já existe:

```sh
kcadm.sh add-roles -r nexmind --uusername service-account-nexmind-api-admin \
  --cclientid realm-management --rolename view-realm
```

Confira também no realm: proteção contra força bruta ligada, política de OTP `totp`, e o SMTP do realm (é o Keycloak que manda o e-mail de ativação com `VERIFY_EMAIL`, `UPDATE_PASSWORD` e `CONFIGURE_TOTP`).

## 2. Subdomínio e aplicação

- Publique `apps/portal-web` num subdomínio próprio (ex.: `contratada.<dominio>`), com certificado TLS. O cookie de sessão é do portal e não é compartilhado com o `contratos-web`.
- Variáveis do `portal-web`: `OIDC_ISSUER_URL`, `OIDC_INTERNAL_URL` (se o Keycloak tiver endereço interno), `PORTAL_CLIENT_ID`, `PORTAL_APP_URL`, `API_INTERNAL_URL`, `REDIS_URL`, `PORTAL_SESSION_TTL_SECONDS` (expiração absoluta, padrão 4 h; a ociosa vem do realm, 30 min).
- Variáveis da API e do worker: `PORTAL_ENABLED=true`, `PORTAL_CLIENT_ID`, `PORTAL_MFA_REQUIRED=true`, `PORTAL_INVITE_REDIRECT_URL`, `PORTAL_APP_URL`, `CONTRACTS_APP_URL`, os limites `PORTAL_RATE_LIMIT_*` e `PORTAL_UPLOAD_*` e `API_TRUST_PROXY` atrás de balanceador (sem isso, o limite por IP vira um limite global).
- Ligue o módulo `contracts.supplier_portal` no plano do órgão (Painel NexMind).

## 3. Antivírus (obrigatório)

Em produção, a API **não sobe** com `PORTAL_ENABLED=true` e `ANTIVIRUS_MODE=off`. Configure `ANTIVIRUS_MODE=worker`, um `clamd` acessível ao worker (`CLAMAV_HOST`/`CLAMAV_PORT`) e acompanhe a atualização da base de assinaturas. Todo arquivo da contratada fica "em verificação" até o ClamAV liberar.

## 4. E-mail

- `SMTP_*` com TLS no worker, e `PORTAL_EMAIL_ENABLED=true` para avisos à contratada. O e-mail leva só o aviso e o link, nunca o conteúdo nem anexos.
- Sem SMTP, os avisos continuam no portal e na central de notificações, e a tela **Portal da contratada → Configuração** mostra que o e-mail está desligado.
- O órgão pode desligar o e-mail de vez (`contratos.alertas.email`); isso vence a preferência da pessoa.

## 5. Itens que o órgão precisa fornecer

- Termo de uso e aviso de privacidade do portal, revisados pelo órgão (o portal ainda não tem essas páginas).
- Ícones definitivos do app, se o órgão quiser marca própria (hoje são os do NexContratos).
- Decisão sobre o que mostrar além dos dados básicos (valor, unidade, gestor, fiscal), dias de acesso após o fim da vigência e dias de aviso de prazo, na tela de configuração.

## 6. Conferência depois de implantar

1. Convide um contato de teste a partir do fornecedor, na aba **Portal da contratada** do contrato.
2. Ative a conta pelo e-mail, cadastre o autenticador e entre no portal.
3. Confira que só o contrato concedido aparece e que um endereço de contrato não concedido dá "não encontrado".
4. Envie um PDF por uma solicitação: ele deve ficar "em verificação" e depois "aguardando análise".
5. Suspenda a conta: a próxima ação no portal deve ser recusada, e a sessão encerrada no Keycloak.

O teste `apps/contratos-web/e2e/portal.spec.ts` faz os passos 2 a 4 automaticamente contra a pilha local (veja o relatório da fase 13).

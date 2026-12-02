# ADR-003 — Autenticação com Keycloak (realm único nexmind)

- **Status:** Proposto (Entrega 1, aguardando aprovação)

## Contexto

Os usuários (servidores públicos) podem atuar em mais de um órgão e em mais de um produto da suíte. O mercado público exige, cada vez mais, Login gov.br e certificado ICP-Brasil.

## Decisão

- Um realm **`nexmind`** para toda a suíte. Tenant não é realm: é a tabela `core.memberships`.
- Clientes OIDC: `contratos-web` (público, PKCE), `admin` (público, PKCE, usado só pela equipe NexMind), `api` (bearer-only). Padrão de nomes para os próximos: `planejamento-web`, `licitacoes-web`, `almox-web`, `portal`.
- Frontends Next.js fazem o fluxo PKCE no servidor (BFF) e guardam a sessão em cookie `httpOnly` cifrado; o access token não fica exposto ao JavaScript do navegador.
- A API valida emissor, audiência, assinatura (JWKS em cache) e validade com `jose`. Guards separados: autenticação, tenancy, módulo do plano e permissão.
- Logout com back-channel; MFA obrigatório para administradores e opcional por órgão via fluxo condicional (papel de realm `mfa-required`, atribuído ao usuário); política de senha no realm.
- Usuários de plataforma (NexMind) ficam em `core.platform_users` e só acessam o cliente `admin`.

## Preparado, não implementado

- **Login gov.br:** identity provider OIDC no realm, com vínculo por CPF a um usuário existente (sem criação automática de membership).
- **Certificado ICP-Brasil:** autenticação por certificado (mTLS/X.509) no Keycloak ou assinatura de documentos na fase 05.

## Consequências

SSO entre produtos e órgãos com um único login. O modelo de autorização fica todo no banco da aplicação (perfis por órgão), e o Keycloak só autentica.

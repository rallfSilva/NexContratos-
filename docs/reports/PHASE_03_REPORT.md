# Relatório da fase 03: gestão institucional

Data: 02/12/2026 · Repositório: `rallfSilva/NexContratos-` · PRs #16 a #20

A fase 03 completa os cadastros de base do órgão:

- entidades contratantes e estrutura organizacional;
- usuários com convite, lotação e perfis com alcance;
- perfis configuráveis com matriz de permissões;
- cadastro completo de fornecedores, com contatos, dados bancários cifrados, documentos e certidões com arquivo.

Todos os cadastros persistem no PostgreSQL com RLS forçado, passam pela checagem de permissão no backend e gravam auditoria na mesma transação.

## O que foi entregue

| Entrega | PR  | Conteúdo                                                                                                                                                                                                                                                                                                                            |
| ------- | --- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 1       | #16 | Banco (migração `0004_institutional_registry`): dados institucionais da entidade, tipos e situação das unidades, lotação e datas de convite e ativação no vínculo, perfis arquiváveis, endereço e inscrições do fornecedor, tabelas de contatos, contas bancárias e documentos; 5 permissões novas e o perfil Agente de contratação |
| 2       | #17 | API institucional: entidades, unidades, usuários e convites pelo Keycloak, perfis e catálogo de permissões, histórico de acesso, paginação e ordenação, documentação OpenAPI em `/docs`; migração `0005_invitations`                                                                                                                |
| 3       | #18 | API de fornecedores: contatos, contas bancárias cifradas (AES-256-GCM) com revelação auditada, documentos e certidões com arquivo no S3, alertas de certidões vencidas e a vencer, histórico                                                                                                                                        |
| 4       | #19 | Telas: Instituições, Estrutura organizacional, Usuários (lista, convite, ficha), Perfis e permissões (matriz, histórico)                                                                                                                                                                                                            |
| 5       | #20 | Telas de fornecedores (cadastro completo, contatos, dados bancários, documentos com upload e download), teste de isolamento rota por rota e este relatório                                                                                                                                                                          |

## Funcionalidades

- **Instituições.**
  - Cada CNPJ do órgão é uma entidade, com:
    - natureza e poder;
    - código PNCP;
    - endereço com código IBGE;
    - contato e representante legal.
  - A alteração exige motivo.
  - A entidade principal não pode ser inativada.
- **Estrutura organizacional.**
  - Árvore de secretarias, departamentos, coordenadorias, divisões, setores e unidades administrativas, cada uma com tipo, sigla, UASG e SIAFI.
  - O banco impede que a unidade superior seja de outra entidade e que a árvore forme ciclo (gatilho `check_unit_hierarchy`).
  - Só é possível arquivar uma unidade sem subunidades ativas e sem servidores lotados.
- **Usuários e convites.**
  - O convite cria a conta no Keycloak e envia o e-mail de verificação e definição de senha.
  - O vínculo fica como "convidado" até o primeiro acesso com o e-mail verificado.
  - O CPF fica cifrado e mascarado na tela, salvo para quem tem `core:user:read_sensitive`.
  - É possível suspender, reativar e desligar o servidor, sempre com motivo.
  - Ninguém altera a própria situação nem atribui ou retira o próprio perfil (regra `role_assign_self`).
  - O órgão nunca fica sem administrador.
- **Perfis e permissões.**
  - Há perfis padrão e perfis próprios do órgão, com matriz por módulo e aviso de módulo não contratado.
  - Cada atribuição tem alcance: órgão inteiro, entidade, ou unidade com ou sem subunidades. Também tem validade.
  - O administrador institucional mantém as permissões de gestão de acesso, que ficam travadas.
  - Há histórico de alterações por perfil e por servidor.
- **Fornecedores.**
  - Cadastro completo: inscrições estadual e municipal e endereço.
  - Contatos e representantes.
  - Dados bancários:
    - agência, conta e Pix ficam cifrados;
    - para todos, só os quatro últimos dígitos aparecem;
    - os números completos aparecem apenas para o financeiro, e cada consulta vai para a auditoria.
  - Documentos e certidões:
    - aceitam PDF, PNG ou JPEG de até 10 MB, com tipo conferido pelo conteúdo e SHA-256 gravado;
    - a certidão nova substitui a anterior do mesmo tipo;
    - o download passa pela API, com a mesma checagem de permissão.
  - Alertas:
    - Certidões vencidas e a vencer aparecem no painel e na ficha, e servem de filtro na lista.
    - A janela de "a vencer" é a configuração `contracts.certificate_alert_days`, padrão 30 dias.

## Migrations

| Migração                      | O que faz                                                                                                                                                                                                                                                                                                                                                                                                                            |
| ----------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `0004_institutional_registry` | Colunas novas em entidades, unidades, usuários, vínculos, perfis e fornecedores. Tabelas `supplier_contacts`, `supplier_bank_accounts` e `supplier_documents` com RLS forçado, chaves compostas por órgão, checks, gatilhos de `updated_at` e sem DELETE para a aplicação. Remove `departments`, substituída pelo tipo da unidade. Gatilho de hierarquia das unidades, permissões e perfil novos, e concessões nos órgãos existentes |
| `0005_invitations`            | Funções `core.invite_identity` e `core.accept_invitations` (SECURITY DEFINER, restritas ao necessário) para criar a identidade do convidado e ativar o vínculo no primeiro login                                                                                                                                                                                                                                                     |

## Endpoints criados ou ampliados

| Recurso      | Rotas                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                   |
| ------------ | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Entidades    | `GET/POST /v1/organizations`, `GET/PATCH /v1/organizations/:id`, `POST /v1/organizations/:id/status`                                                                                                                                                                                                                                                                                                                                                                                                                                    |
| Unidades     | `GET/POST /v1/org-units`, `GET/PATCH /v1/org-units/:id`, `POST /v1/org-units/:id/archive`, `POST /v1/org-units/:id/restore`                                                                                                                                                                                                                                                                                                                                                                                                             |
| Usuários     | `GET /v1/users` (paginada e ordenada), `GET/PATCH /v1/users/:id`, `POST /v1/users/invite`, `POST /v1/users/:id/resend-invite`, `POST /v1/users/:id/status`, `POST /v1/users/:id/roles`, `POST /v1/users/:id/roles/:grantId/revoke`                                                                                                                                                                                                                                                                                                      |
| Perfis       | `GET/POST /v1/roles`, `GET/PATCH /v1/roles/:id`, `POST /v1/roles/:id/archive`, `GET /v1/roles/permissions`, `GET /v1/roles/history` (`?roleId=`, `?membershipId=`)                                                                                                                                                                                                                                                                                                                                                                      |
| Fornecedores | `GET /v1/suppliers` (filtro `certidoes`, ordenação), `POST /v1/suppliers/:id/contacts`, `PATCH /v1/supplier-contacts/:id`, `POST /v1/supplier-contacts/:id/remove`, `GET/POST /v1/suppliers/:id/bank-accounts` (`?revelar=true`), `POST /v1/supplier-bank-accounts/:id/primary`, `POST /v1/supplier-bank-accounts/:id/remove`, `GET/POST /v1/suppliers/:id/documents` (multipart), `PATCH /v1/supplier-documents/:id`, `POST /v1/supplier-documents/:id/remove`, `GET /v1/supplier-documents/:id/file`, `GET /v1/suppliers/:id/history` |
| Documentação | `GET /docs` e `/docs-json` (OpenAPI gerado a partir dos schemas Zod), fora de produção ou com `API_DOCS_ENABLED=true`                                                                                                                                                                                                                                                                                                                                                                                                                   |

As rotas e permissões estão em `apps/api/src/core/README.md` e `apps/api/src/products/contracts/README.md`, e a matriz em `docs/security/PERMISSIONS_MATRIX.md`.

## Arquivos e módulos principais

- **Banco:**
  - `packages/database/src/schema/*`;
  - `migrations/0004*`, `0005*`;
  - `src/seed/catalog.ts` e `seed.ts`;
  - `test/institutional.test.ts`.
- **Contratos compartilhados:**
  - `packages/contracts/src/common.ts`, `institutional.ts`, `suppliers.ts`.
- **API (core):**
  - `organization/` (entidades e unidades), `users/`, `roles/`;
  - `identity-provider/` (Admin API do Keycloak), `files/` (armazenamento S3);
  - `common/crypto/field-crypto.service.ts`, `common/openapi/`, `common/http/pagination.ts`.
- **API (contratos):**
  - `supplier-registry.controller.ts` e `supplier-registry.service.ts`;
  - alertas de certidões em `contracts-extensions.ts`.
- **Web:**
  - Telas: `instituicoes/`, `unidades/`, `usuarios/`, `perfis/`, `fornecedores/`.
  - Componentes: `form-dialog`, `kit-field`, `reason-action`, `sort-header`, `detail-item`.
  - Rota de download: `fornecedores/documentos/[id]/arquivo`.
- **Autenticação web:** `packages/web-auth` passa a enviar multipart e a repassar arquivos da API (`apiStream`).

## Testes e resultados

| Conjunto           | Testes | Destaques                                                                                                                                                                                                                                                                                                                                      |
| ------------------ | ------ | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Banco              | 47     | RLS das tabelas novas, hierarquia sem ciclo, unidade superior da mesma entidade, uma conta principal por fornecedor, sem DELETE                                                                                                                                                                                                                |
| API                | 126    | Institucional (27), fornecedores (10), **isolamento e acesso indevido rota por rota (13)**, além dos da fase 02                                                                                                                                                                                                                                |
| E2E (NexContratos) | 21     | Somente leitura da autoridade; administrador com TOTP cria unidade, convida, atribui e retira perfil, cria e arquiva perfil; contratos cadastra fornecedor completo, contato e certidão com PDF; download confere o conteúdo; arquivo inválido é recusado; financeiro inclui conta, e os números completos só aparecem sob demanda e auditados |

Lint, typecheck e build verdes no CI (job "Lint, typecheck, testes e build"). O job "Ambiente Docker" sobe a pilha completa e roda o E2E.

## Evidências do isolamento multi-tenant

`apps/api/src/phase03-isolation.integration.test.ts` testa cada rota nova contra dados reais de um órgão (Norte), criados pela própria API:

- **Outro órgão (Sul).** O administrador do Sul recebeu também os perfis de cadastro de fornecedores e financeiro, para que a recusa venha do isolamento e não da falta de permissão.
  - Recebe **404** nas 9 leituras: entidade, unidade, usuário, perfil, fornecedor, contas com `revelar`, documentos, arquivo e histórico.
  - Recebe **404** nas 19 alterações.
  - A lista de usuários, as unidades e o histórico por servidor não trazem nada do Norte.
- **Mesmo órgão, sem permissão (fiscal técnico):** **403** nas 19 alterações.
- **Sem token:** **401** em todas as 28 rotas.
- Depois das tentativas, uma impressão digital (md5) das linhas do Norte em 9 tabelas continua idêntica.

Além disso:

- os testes do banco conferem, com a conexão da aplicação, o isolamento das tabelas de contatos, contas e documentos e a lotação que não aponta para unidade de outro órgão;
- o E2E confirma que a autoridade competente vê as telas em modo leitura, sem botões de alteração.

## Problemas encontrados e como foram resolvidos

1. **Usuário invisível antes do vínculo.** A política RLS de `core.users` só mostra quem já tem vínculo no órgão. Por isso, telefone e CPF do convidado passaram a ser gravados depois de criar o vínculo. A identidade nova é criada por função SECURITY DEFINER.
2. **Keycloak recusa colchetes no nome** (`error-person-name-invalid-character`). Os nomes enviados ao provedor passam a ser saneados; o nome completo fica no NexContratos.
3. **Lockfile fora de sincronia** com o especificador do `@nestjs/swagger` derrubou o CI do #17. O lockfile foi corrigido.
4. **Formulário de contrato e tela de unidades** dependiam das unidades embutidas em `/v1/organizations`. Passaram a usar `/v1/org-units`.
5. **Rótulo "Motivo" do diálogo apontava para o campo do formulário da página** (ids repetidos). Agora cada diálogo usa ids únicos.
6. **E2E do administrador.** O TOTP obrigatório exigia um autenticador. O teste passou a cadastrar o TOTP lendo o segredo e calculando o código, e devolve o usuário ao estado inicial ao final, para não afetar o teste de MFA existente.
7. **Upload de documento respondia 503 no ambiente Docker do CI.** O serviço `api` do Compose não recebia as variáveis `S3_*` nem `DATA_ENCRYPTION_KEY`. Agora o Compose as repassa (S3 interno em `http://s3:9000`, com a API esperando o bucket ficar pronto), o CI gera uma chave de cifragem só para a execução, e uma variável vazia passa a contar como ausente em vez de impedir a API de subir.

## Pendências e limites conhecidos

1. **Novo órgão (backoffice da plataforma):** adiado por decisão do plano. O cadastro de órgãos continua pelo seed e pela plataforma.
2. **Consulta externa de fornecedor e certidões** (Receita, SICAF, emissores): o cadastro valida o dígito verificador e guarda o arquivo enviado, sem consulta automática.
3. **Antivírus nos uploads:** o tipo é conferido pelo conteúdo e o tamanho é limitado, mas ainda não há varredura.
4. **Chave de cifragem:** `DATA_ENCRYPTION_KEY` vem do ambiente. A rotação de chave e o uso de KMS ficam para a preparação de produção.
5. **Lotação no seed:** os bancos já criados antes da fase 03 continuam sem lotação nos usuários de exemplo; um banco novo recebe a lotação pelo seed.
6. **Aviso de certidão por e-mail:** os alertas aparecem no painel e na ficha; ainda não há notificação ativa.
7. Os testes E2E criam unidades, usuários convidados (depois desligados) e fornecedores marcados como teste no banco de desenvolvimento.

## Critérios de aceite

| Critério                                    | Situação                                                                                                       |
| ------------------------------------------- | -------------------------------------------------------------------------------------------------------------- |
| Cadastros persistem no PostgreSQL           | Atendido (migrações 0004 e 0005, testes do banco e da API)                                                     |
| Relacionamentos funcionam                   | Atendido (chaves compostas por órgão, hierarquia validada no banco, vínculos com lotação e perfis com alcance) |
| Permissões aplicadas no backend             | Atendido (403 em todas as alterações para quem não tem a permissão; alcance conferido por entidade e unidade)  |
| Isolamento multi-tenant validado por testes | Atendido (seção de evidências)                                                                                 |
| Auditoria das operações relevantes          | Atendido (toda alteração e a revelação de dados bancários, com motivo quando exigido)                          |
| Telas integradas à API                      | Atendido (nenhum botão sem ação; E2E de ponta a ponta)                                                         |
| Testes automatizados executados             | Atendido (banco 47, API 126, E2E 21 no NexContratos)                                                           |
| Build sem erros                             | Atendido (CI verde)                                                                                            |

## Próximo passo sugerido

Fase 04: aditivos, apostilamentos e garantias.

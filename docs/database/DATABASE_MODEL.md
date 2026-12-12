# Modelo de dados da fundação

> **Status:** proposta da Entrega 1 (sem código). Os nomes de tabelas e colunas seguem o glossário do PROMPT 01: código em inglês, interface em português.

## 1. Organização física

| Schema                             | Conteúdo                                                                                      | Fase                                        |
| ---------------------------------- | --------------------------------------------------------------------------------------------- | ------------------------------------------- |
| `core`                             | NexMind Core: tenants, organização, identidade, acesso, planos, plataforma, auditoria, outbox | 01                                          |
| `contracts`                        | NexContratos: contratos, atas, aditivos, fiscalização, financeiro...                          | criado vazio na 01, populado a partir da 02 |
| `planning`, `bidding`, `warehouse` | NexPlanGov, GovBid, NexAlmox                                                                  | reservados                                  |

Extensões: `pgcrypto` (hash e `gen_random_bytes`), `vector` (pgvector, só habilitada), `citext` (e-mails), `btree_gist` (restrições de vigência em fases futuras).

### 1.1 Papéis do banco

| Papel              | Uso                                                                | Atributos                                                                                                                              |
| ------------------ | ------------------------------------------------------------------ | -------------------------------------------------------------------------------------------------------------------------------------- |
| `nexmind_owner`    | Dono dos objetos; usado só pelas migrações                         | `NOLOGIN` fora do pipeline de migração                                                                                                 |
| `nexmind_app`      | Conexão da API e do worker                                         | `LOGIN`, **sem** `BYPASSRLS`, sem `UPDATE`/`DELETE` em `audit_logs` e `access_logs`                                                    |
| `nexmind_platform` | Rotas do Painel NexMind que leem dados agregados de vários tenants | `LOGIN`, sem `BYPASSRLS`; políticas próprias liberam leitura via `app.platform_scope = 'on'` apenas em visões agregadas e tabelas SaaS |
| `nexmind_readonly` | Relatórios e backups lógicos                                       | somente leitura, sujeito a RLS                                                                                                         |

### 1.2 Convenções

- Chave primária `id uuid` com **UUID v7** gerado na aplicação (ordenável no tempo, bom para índices B-tree).
- Toda tabela institucional tem `tenant_id uuid not null`, `created_at timestamptz`, `updated_at timestamptz`, `created_by uuid`, `updated_by uuid`.
- Entidades de negócio têm `deleted_at timestamptz` (exclusão lógica). Registros com valor legal nunca são excluídos fisicamente.
- Chave única composta `(tenant_id, id)` em toda tabela institucional, para permitir **chaves estrangeiras compostas** que impedem relacionar linhas de órgãos diferentes.
- Valores e quantidades: `numeric(18,2)` para dinheiro, `numeric(18,4)` para quantidades. Nunca `float`/`real`.
- Números de documento (contrato, processo, empenho, nota fiscal): `text`.
- Datas legais: `effective_date date` (data efetiva) separada de `created_at` (data de registro).
- Controle otimista: coluna `version integer` em entidades editáveis concorrentemente.

## 2. Diagrama entidade-relacionamento (schema `core`)

```mermaid
erDiagram
  TENANTS ||--|{ ORGANIZATIONS : "reúne (um por CNPJ)"
  ORGANIZATIONS ||--o{ ORGANIZATIONAL_UNITS : "estrutura"
  ORGANIZATIONAL_UNITS ||--o{ ORGANIZATIONAL_UNITS : "subordina"
  ORGANIZATIONAL_UNITS ||--o{ DEPARTMENTS : "agrupa"

  USERS ||--o{ MEMBERSHIPS : "associa-se"
  TENANTS ||--o{ MEMBERSHIPS : "tem"
  MEMBERSHIPS ||--o{ USER_ROLES : "recebe"
  ROLES ||--o{ USER_ROLES : "atribuído em"
  ORGANIZATIONAL_UNITS |o--o{ USER_ROLES : "escopo opcional"
  ROLES ||--o{ ROLE_PERMISSIONS : "concede"
  PERMISSIONS ||--o{ ROLE_PERMISSIONS : "concedida em"
  TENANTS ||--o{ ROLES : "define"
  TENANTS ||--o{ SOD_RULES : "configura"

  PRODUCTS ||--o{ PRODUCT_MODULES : "contém"
  PLANS ||--o{ PLAN_MODULES : "inclui"
  PRODUCT_MODULES ||--o{ PLAN_MODULES : "incluído em"
  TENANTS ||--o{ SUBSCRIPTIONS : "assina"
  PLANS ||--o{ SUBSCRIPTIONS : "assinado em"
  TENANTS ||--o{ TENANT_PRODUCTS : "contrata"
  PRODUCTS ||--o{ TENANT_PRODUCTS : "contratado em"
  TENANTS ||--o{ TENANT_MODULES : "ativa"
  PRODUCT_MODULES ||--o{ TENANT_MODULES : "ativado em"
  TENANTS ||--o{ TENANT_LIMITS : "limita"
  TENANTS ||--o{ USAGE_COUNTERS : "mede"

  TENANTS ||--o{ NOTIFICATIONS : "emite"
  USERS ||--o{ NOTIFICATIONS : "recebe"
  TENANTS ||--o{ FILES : "armazena"
  TENANTS ||--o{ TENANT_SETTINGS : "parametriza"
  TENANTS |o--o{ FEATURE_FLAGS : "sobrepõe"
  TENANTS ||--o{ AUDIT_LOGS : "audita"
  TENANTS |o--o{ ACCESS_LOGS : "registra"
  TENANTS ||--o{ OUTBOX_EVENTS : "publica"
  TENANTS ||--o{ SUPPORT_ACCESS_GRANTS : "autoriza"

  PLATFORM_USERS ||--o{ SUPPORT_ACCESS_GRANTS : "solicita"

  TENANTS {
    uuid id PK
    text slug UK "usado no seletor de cliente"
    text name "ex.: Prefeitura de Boa Vista"
    text billing_cnpj "CNPJ de quem assina o contrato SaaS"
    text sphere "municipal | estadual | federal | estatal"
    text status "trial | active | suspended | terminated"
    text timezone "America/Sao_Paulo"
    timestamptz terminated_at
  }
  ORGANIZATIONS {
    uuid id PK
    uuid tenant_id FK
    uuid parent_organization_id FK "ex.: fundo vinculado à prefeitura"
    text name "ex.: Fundo Municipal de Saúde"
    text legal_name
    text cnpj "UK (tenant_id, cnpj), validado com dígito"
    text kind "administracao_direta | fundo | autarquia | fundacao | estatal | camara"
    text legal_regime "lei_14133 | lei_13303"
    text pncp_unit_code "código de unidade no PNCP"
    text ibge_code
    text uf
    boolean is_primary "entidade principal do cliente"
    timestamptz deleted_at
  }
  ORGANIZATIONAL_UNITS {
    uuid id PK
    uuid tenant_id FK
    uuid organization_id FK "CNPJ ao qual a unidade pertence"
    uuid parent_id FK "hierarquia"
    text name
    text acronym
    boolean is_managing_unit "unidade gestora"
    text uasg_code "opcional"
    text siafi_code "opcional"
    ltree path "consulta de subárvore"
    timestamptz deleted_at
  }
  DEPARTMENTS {
    uuid id PK
    uuid tenant_id FK
    uuid organizational_unit_id FK
    text name
  }
  USERS {
    uuid id PK
    text keycloak_subject UK "sub do token"
    citext email UK
    text full_name
    text cpf_encrypted "pgcrypto, opcional"
    text cpf_hash "busca exata"
    text status "active | blocked"
  }
  MEMBERSHIPS {
    uuid id PK
    uuid tenant_id FK
    uuid user_id FK
    text job_title "cargo"
    text registration_number "matrícula"
    text status "invited | active | suspended | revoked"
    date valid_from
    date valid_until
  }
  ROLES {
    uuid id PK
    uuid tenant_id FK "null = perfil padrão do sistema"
    text code UK "tenant_admin, contract_manager..."
    text name
    boolean is_system
  }
  PERMISSIONS {
    uuid id PK
    text code UK "modulo:recurso:acao"
    text module_code
    text description
    boolean requires_reason "exige motivação"
  }
  ROLE_PERMISSIONS {
    uuid role_id FK
    uuid permission_id FK
    uuid tenant_id FK
  }
  USER_ROLES {
    uuid id PK
    uuid tenant_id FK
    uuid membership_id FK
    uuid role_id FK
    uuid organizational_unit_id FK "escopo opcional"
    boolean include_subunits
    date valid_from
    date valid_until
  }
  SOD_RULES {
    uuid id PK
    uuid tenant_id FK
    text code "ex.: measurement_register_vs_attest"
    text first_permission
    text second_permission
    boolean enabled
  }
  PRODUCTS {
    uuid id PK
    text code UK "contracts, planning, bidding, warehouse"
    text name
  }
  PRODUCT_MODULES {
    uuid id PK
    uuid product_id FK
    text code UK "contracts.inspection..."
    text name
    boolean is_premium
  }
  PLANS {
    uuid id PK
    text code UK
    text name
    integer max_users
    bigint max_storage_bytes
  }
  PLAN_MODULES {
    uuid plan_id FK
    uuid product_module_id FK
  }
  SUBSCRIPTIONS {
    uuid id PK
    uuid tenant_id FK
    uuid plan_id FK
    text status
    date starts_on
    date ends_on
  }
  TENANT_PRODUCTS {
    uuid tenant_id FK
    uuid product_id FK
    text status
  }
  TENANT_MODULES {
    uuid tenant_id FK
    uuid product_module_id FK
    text source "plan | addon | trial"
    boolean enabled
    date valid_until
  }
  TENANT_LIMITS {
    uuid tenant_id FK
    text limit_code "users, storage_bytes..."
    bigint limit_value
  }
  USAGE_COUNTERS {
    uuid tenant_id FK
    text counter_code
    date period
    bigint value
  }
  NOTIFICATIONS {
    uuid id PK
    uuid tenant_id FK
    uuid user_id FK
    text type
    text title
    jsonb payload
    text channel "in_app | email"
    timestamptz read_at
  }
  FILES {
    uuid id PK
    uuid tenant_id FK
    text bucket
    text object_key
    text original_name
    text mime_type
    bigint size_bytes
    text sha256
    text status "pending | stored | rejected"
  }
  FEATURE_FLAGS {
    uuid id PK
    uuid tenant_id FK "null = global"
    text code
    boolean enabled
  }
  TENANT_SETTINGS {
    uuid tenant_id FK
    text key "ex.: legal.limits.dispensa_valor"
    jsonb value
    boolean requires_local_validation
  }
  AUDIT_LOGS {
    uuid id PK
    uuid tenant_id FK
    bigint sequence "por tenant"
    timestamptz occurred_at
    uuid actor_user_id
    text actor_type "user | support | system"
    text action
    text entity_type
    uuid entity_id
    jsonb before_data "mascarado"
    jsonb after_data "mascarado"
    text reason
    inet ip
    text user_agent
    text correlation_id
    bytea prev_hash
    bytea hash
  }
  ACCESS_LOGS {
    uuid id PK
    uuid tenant_id FK "nullable"
    uuid user_id
    text event "login | logout | login_failed | support_access"
    inet ip
    text user_agent
    timestamptz occurred_at
  }
  OUTBOX_EVENTS {
    uuid id PK
    uuid tenant_id FK
    text event_type "contracts.contract.signed..."
    integer event_version
    jsonb payload
    text status "pending | published | failed"
    integer attempts
    timestamptz published_at
  }
  PLATFORM_USERS {
    uuid id PK
    text keycloak_subject UK
    text role "superadmin | support | billing"
  }
  SUPPORT_ACCESS_GRANTS {
    uuid id PK
    uuid tenant_id FK
    uuid platform_user_id FK
    text reason
    timestamptz starts_at
    timestamptz expires_at
    uuid approved_by
  }
```

Observações:

- **Cliente, entidade e unidade.** O tenant é o **cliente que contrata o NexMind** (por exemplo, a Prefeitura). Dentro dele, cada **CNPJ que contrata** é uma `organization` (Prefeitura, Fundo Municipal de Saúde, Fundo de Educação, autarquias). Cada entidade tem suas `organizational_units` (secretarias, departamentos, unidades gestoras). Contratos, atas, empenhos e publicações no PNCP (fases 03 a 10) sempre apontam para a `organization` contratante, cujo CNPJ é o que sai no documento. Uma secretaria sem CNPJ próprio é só unidade da entidade principal.
- **Isolamento entre secretarias** dentro do mesmo cliente é feito pelo escopo dos perfis (por entidade e por unidade), não por RLS. Se duas entidades precisarem de isolamento total (contratos e cobrança separados), cada uma vira um tenant próprio, e o mesmo usuário alterna entre elas pelo seletor.

- `products`, `product_modules`, `plans`, `plan_modules`, `permissions` e `platform_users` são **catálogos globais** (sem `tenant_id`, sem RLS de tenant, escrita só pelo papel de plataforma).
- `roles` com `tenant_id` nulo são os perfis padrão do sistema, copiados como modelo para cada órgão novo; o órgão pode criar perfis próprios.
- `organizational_units.path` usa a extensão `ltree` para consultar subárvores (escopo de perfil com `include_subunits`). Se preferirmos evitar a extensão, a alternativa é CTE recursiva com índice em `parent_id`.

## 3. Row-Level Security

Toda tabela com `tenant_id` recebe:

```sql
ALTER TABLE core.organizational_units ENABLE ROW LEVEL SECURITY;
ALTER TABLE core.organizational_units FORCE ROW LEVEL SECURITY;

CREATE POLICY tenant_isolation ON core.organizational_units
  USING      (tenant_id = core.current_tenant_id())
  WITH CHECK (tenant_id = core.current_tenant_id());
```

com a função:

```sql
CREATE FUNCTION core.current_tenant_id() RETURNS uuid
LANGUAGE sql STABLE AS $$
  SELECT nullif(current_setting('app.tenant_id', true), '')::uuid
$$;
```

- Sem `SET LOCAL app.tenant_id`, a função retorna `NULL`, a comparação nunca é verdadeira e **nenhuma linha é retornada** (requisito "consulta sem contexto").
- `SET LOCAL` vale só para a transação. A API abre toda operação em transação (`db.transaction`) e define o contexto como primeira instrução. Ao devolver a conexão ao pool, o contexto já foi descartado (requisito "não vaza entre requisições").
- `tenants` tem política própria: o usuário de um órgão só enxerga a linha do próprio tenant.
- `audit_logs` e `access_logs`: `GRANT INSERT, SELECT` para `nexmind_app`, sem `UPDATE`/`DELETE`, e trigger `BEFORE UPDATE OR DELETE` que lança erro mesmo para o dono (defesa em profundidade).

### 3.1 Cadeia de hashes da auditoria

```
hash(n) = SHA-256( prev_hash(n) || canonical_json(evento n sem hash) )
prev_hash(1) = SHA-256('nexmind:' || tenant_id)
```

A inserção usa `pg_advisory_xact_lock(hashtext(tenant_id))` para serializar a sequência de cada órgão sem bloquear os demais. O endpoint `GET /v1/audit/integrity` recalcula a cadeia e aponta o primeiro elo quebrado, se houver. **Implementado na Etapa D como gatilho no banco**, ver [AUDIT.md](../security/AUDIT.md).

## 4. Testes obrigatórios de isolamento (Etapa B)

| #   | Cenário                                                      | Verificação                                                |
| --- | ------------------------------------------------------------ | ---------------------------------------------------------- |
| 1   | Tenant A consulta seus dados                                 | retorna só linhas de A                                     |
| 2   | Tenant A tenta ler dados de B (inclusive por `id` conhecido) | 0 linhas                                                   |
| 3   | Consulta sem contexto                                        | 0 linhas em todas as tabelas protegidas                    |
| 4   | Inserir unidade de A com `parent_id` de B                    | erro de chave estrangeira composta                         |
| 5   | Pool com 1 conexão: requisição de A seguida de B             | B não vê dados de A; `current_setting` vazio após o commit |
| 6   | Módulo inativo no plano do órgão                             | rota do módulo devolve 403 (RFC 7807 `module-not-enabled`) |

Os testes rodam contra PostgreSQL real (Testcontainers) conectando como `nexmind_app`, nunca como superusuário.

## 5. Dados pessoais (prévia do LGPD.md)

| Tabela                       | Dado pessoal      | Finalidade                                          | Base legal (LGPD)          | Tratamento                                            |
| ---------------------------- | ----------------- | --------------------------------------------------- | -------------------------- | ----------------------------------------------------- |
| `users`                      | nome, e-mail, CPF | identificar o agente público responsável pelos atos | art. 7º, II e III; art. 23 | CPF cifrado + hash para busca; mascarado na auditoria |
| `memberships`                | cargo, matrícula  | vincular o servidor ao órgão e à designação         | art. 7º, III; art. 23      | visível só no próprio órgão                           |
| `access_logs` / `audit_logs` | IP, user agent    | segurança e rastreabilidade (Marco Civil, art. 15)  | art. 7º, II e IX           | retenção definida em política                         |

A tabela completa, com prazos de retenção, entra em `docs/security/LGPD.md` na Etapa F.

## 6. Implementação (Etapa B)

- Schema Drizzle em `packages/database/src/schema/core/*`; migrações em `packages/database/migrations` (`0000` gerada pelo drizzle-kit, `0001` escrita à mão com RLS, privilégios, funções e triggers). O CI falha se o schema e as migrações divergirem.
- O script de inicialização do PostgreSQL cria só papéis e extensões; schemas, tabelas e privilégios vêm das migrações, executadas como `nexmind_owner`.
- Ajustes em relação ao diagrama acima: `feature_flags` virou catálogo global, com sobreposição por cliente em `tenant_feature_flags`; `organizational_units.path` (ltree) ficou para quando houver consulta de subárvore com volume que justifique, usando por ora `parent_id` com índice; `sod_rules` ganhou `mode` (`block` ou `warn`).
- Detalhes do isolamento e dos testes: [MULTI_TENANCY.md](../security/MULTI_TENANCY.md).

## 7. Schema `contracts` (fase 02B)

| Tabela                  | Conteúdo                                                                                                        | Regras no banco                                                                                                               |
| ----------------------- | --------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------- |
| `suppliers`             | Fornecedor PJ (CNPJ, inclusive alfanumérico) ou PF (CPF), contato, situação                                     | documento único por órgão entre os ativos; formato conferido por `check`                                                      |
| `contracts`             | Número, processo, objeto, tipo, modalidade, situação, vigência, valor global, entidade (CNPJ) e unidade gestora | chaves compostas `(tenant_id, id)` com entidade, unidade e fornecedor; vigência e valor conferidos; número único por entidade |
| `contract_items`        | Itens com quantidade e preço unitário                                                                           | apagados junto com o contrato                                                                                                 |
| `contract_designations` | Gestor e fiscais (técnico, administrativo, setorial), titular ou substituto, ato de designação, período         | o designado precisa ser vínculo do mesmo órgão; revogação exige motivo                                                        |

- Todas com RLS forçado por órgão (`core.apply_tenant_rls`) e `updated_at` automático.
- A aplicação não apaga contratos, fornecedores nem designações: usa exclusão lógica e mudança de situação.
- Situações do contrato: `draft` → `active` (aprovação) → `suspended` ↔ `active` → `closed`; `terminated` (rescisão) e `cancelled` (rascunho descartado).
- O seed de desenvolvimento cria fornecedores e contratos marcados `[FICTÍCIO]` só no órgão de exemplo do norte.

## 8. Cadastros institucionais e de fornecedores (fase 03, migração 0004)

| Tabela                             | Mudança                                                                                                                                                               |
| ---------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `core.organizations`               | poder, endereço (logradouro, número, complemento, bairro, CEP, município), telefone, e-mail, responsável legal e cargo, situação                                      |
| `core.organizational_units`        | tipo (secretaria, departamento, coordenadoria, divisão, setor, unidade administrativa), telefone, e-mail, situação (ativa ou arquivada)                               |
| `core.departments`                 | removida: nunca foi usada e duplicava a hierarquia de unidades                                                                                                        |
| `core.users`                       | telefone                                                                                                                                                              |
| `core.memberships`                 | unidade de lotação (FK composta), datas de convite e ativação, matrícula única por órgão                                                                              |
| `core.roles`                       | `archived_at` para arquivar perfis criados pelo órgão                                                                                                                 |
| `contracts.suppliers`              | inscrição estadual e municipal, endereço completo e código IBGE                                                                                                       |
| `contracts.supplier_contacts`      | representantes e contatos (representante legal, procurador, preposto, comercial, técnico, financeiro)                                                                 |
| `contracts.supplier_bank_accounts` | banco, tipo de conta, agência, conta e chave PIX cifradas pela API, 4 últimos dígitos para exibição; uma conta principal por fornecedor                               |
| `contracts.supplier_documents`     | certidões e documentos (CND federal, estadual e municipal, CNDT, CRF do FGTS, contrato social, procuração, representação), emissão, validade, arquivo em `core.files` |

- A trigger `core.check_unit_hierarchy` exige que a unidade superior seja da mesma entidade e barra ciclos na hierarquia.
- As tabelas novas têm RLS forçado e a aplicação não as apaga fisicamente.
- A situação da certidão (vigente, a vencer, vencida) é calculada pela validade na consulta.

## 9. Núcleo de gestão contratual (fase 04, migração 0006)

| Tabela                                  | Conteúdo                                                                                                                                                                                                                                                                                                               | Regras no banco                                                                                                    |
| --------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------ |
| `contracts` (colunas novas)             | exercício, procedimento, tipo e número do instrumento, objeto detalhado, categoria, origem da contratação, modalidade da licitação, regime jurídico, fundamento, PNCP, representante legal, valor estimado, moeda, data-base, publicação, execução, prazo, regime de vigência, possibilidade de prorrogação, `version` | checks de domínio; FK composta com categoria e com o contato do fornecedor; `version` incrementada por gatilho     |
| `contract_categories`                   | catálogo configurável de categorias por órgão (8 padrão)                                                                                                                                                                                                                                                               | código único por órgão; sem DELETE (inativação)                                                                    |
| `contract_characteristics`              | catálogo configurável de características por órgão (7 padrão)                                                                                                                                                                                                                                                          | código único por órgão; sem DELETE (inativação)                                                                    |
| `contract_characteristic_links`         | características marcadas em cada contrato                                                                                                                                                                                                                                                                              | FK composta com contrato e característica do mesmo órgão                                                           |
| `contract_items` (colunas novas)        | código, especificação, marca ou modelo, observações, quantidade executada; `total` e `remaining_quantity` gerados pelo banco                                                                                                                                                                                           | sem exclusão em cascata; exclusão só enquanto o contrato é rascunho                                                |
| `contract_value_entries`                | livro de valores: original, acréscimo, supressão, reajuste, repactuação, revisão                                                                                                                                                                                                                                       | somente inserção; um único `original`; sinal conferido por tipo; origem (`source_type`, `source_id`) para aditivos |
| `contract_values` (visão)               | valor original, acréscimos, supressões, reajustes, repactuações, revisões e valor vigente por contrato                                                                                                                                                                                                                 | `security_invoker`: o RLS das tabelas vale para quem consulta                                                      |
| `contract_documents`                    | documentos do contrato com tipo, versão, situação e arquivo em `core.files`                                                                                                                                                                                                                                            | uma versão substitui só uma anterior; cancelamento exige motivo; sem DELETE                                        |
| `contract_designations` (colunas novas) | lotação na designação, data do ato, documento de designação, designação substituída                                                                                                                                                                                                                                    | FKs compostas do mesmo órgão                                                                                       |
| `contract_status_history`               | cada mudança de situação, com motivo e autor                                                                                                                                                                                                                                                                           | gravado por gatilho; somente inserção                                                                              |
| `contract_events`                       | linha do tempo do contrato, com referência opcional a documento                                                                                                                                                                                                                                                        | somente inserção (sem UPDATE nem DELETE para a aplicação)                                                          |

Gatilhos novos em `contracts.contracts`:

- `track_contract_status`: grava o histórico de situação e, quando o contrato sai do rascunho, o lançamento `original` no livro de valores (o valor original nunca depende da API).
- `guard_contract_value`: depois da aprovação, `global_value` não muda; acréscimos, supressões e reajustes entram no livro.
- `bump_contract_version`: incrementa `version` a cada alteração, para o controle de concorrência otimista da API.
- `fill_contract_classification` (transição): enquanto a API grava `kind` e `modality`, deriva exercício, origem, modalidade e categoria. A migração seguinte torna `year`, `category_id` e `procurement_origin` obrigatórios e remove `kind` e `modality`.

A carga da migração preenche os campos novos dos contratos existentes, grava o lançamento original dos já aprovados, a situação atual no histórico e reconstrói a linha do tempo a partir da auditoria e das designações. A função `contracts.seed_default_classifications(tenant)` é a única fonte do catálogo padrão e também é usada pelo seed.

### 9.1 Limpeza e alertas (migrações 0007 e 0008)

- **0007**: remove o gatilho de transição `fill_contract_classification`, torna `year`, `category_id` e `procurement_origin` obrigatórios, remove `kind` e `modality` e cria `core.unit_secretariat(uuid)` (secretaria de uma unidade) e `core.unit_subtree(uuid)` (unidade e descendentes).
- **0008**: `contracts.alert_deliveries` guarda cada aviso da rotina diária (tipo, registro, marco em dias, `-1` para vencido, e destinatário), com chave única que impede aviso repetido; somente inserção para a aplicação. Linha do tempo, livro de valores e histórico de situação ganham o gatilho `core.forbid_change`, que barra UPDATE e DELETE até para o superusuário. `contracts.alert_tenants()` (SECURITY DEFINER) devolve só os ids dos órgãos ativos ou em teste, para o worker abrir o contexto de cada um sem enxergar dados de outro.

## 10. Fiscalização da execução contratual (fase 05, migração 0009)

Todas as tabelas têm `tenant_id`, RLS forçado e FKs compostas `(tenant_id, id)`. Nada é apagado pela aplicação: as saídas são por situação (cancelada, encerrada, substituída). Só ligações de registros ainda abertos (perguntas de checklist em rascunho, participantes, itens de medição em rascunho, responsáveis e documentos de plano em elaboração) podem ser removidas, e um gatilho confere a situação do registro pai.

| Tabela                                                      | Conteúdo                                                                                               | Regras no banco                                                                                                                                 |
| ----------------------------------------------------------- | ------------------------------------------------------------------------------------------------------ | ----------------------------------------------------------------------------------------------------------------------------------------------- |
| `inspection_plans`                                          | plano por contrato, tipo de objeto, situação e versão vigente                                          | aponta só uma versão aprovada dele mesmo; contrato não muda                                                                                     |
| `inspection_plan_versions`                                  | objetivos, escopo, periodicidade, período, critérios, riscos, motivo da mudança, envio e decisão       | versão 2 em diante exige motivo; aprovada, reprovada ou substituída não muda; uma só versão aberta por plano                                    |
| `inspection_plan_responsibles`, `inspection_plan_documents` | responsáveis e documentos do contrato usados como referência                                           | só mudam com a versão em elaboração                                                                                                             |
| `checklist_templates`                                       | modelo por órgão, tipos de objeto, origem da duplicação; 5 modelos padrão                              | sem DELETE (inativação)                                                                                                                         |
| `checklist_template_versions`, `checklist_template_items`   | versões e perguntas (conformidade, sim/não, texto, número, data), obrigatoriedade, critério            | publicada não muda nem recebe pergunta; só publica com pelo menos uma pergunta                                                                  |
| `inspections`                                               | inspeção numerada por contrato e ano, tipo, agenda, responsável, checklist aplicado, resultado         | usa só checklist publicado; reagendar e cancelar exigem justificativa nova; concluída ou cancelada não muda                                     |
| `inspection_participants`                                   | servidores ou pessoas externas                                                                         | só mudam com a inspeção aberta                                                                                                                  |
| `inspection_checklist_responses`                            | uma resposta por pergunta, com observação                                                              | pergunta da versão aplicada; um único valor; só com a inspeção em andamento                                                                     |
| `contract_occurrences`                                      | ocorrência numerada (registro próprio do art. 117), item, inspeção, gravidade, prazo, tratamento       | descrição e data não mudam (correção = nova ocorrência em `corrects_id`); encerrar, cancelar, reabrir e mudar gravidade exigem justificativa    |
| `occurrence_communications`                                 | comunicação numerada com etapas separadas: elaboração, aprovação, envio (meio), recebimento, resposta  | transições fixas (sem envio antes da aprovação); conteúdo trava ao sair do rascunho; prazo em dias corridos                                     |
| `corrective_actions`                                        | providência ligada a ocorrência ou inspeção, responsável (servidor ou externo), prazo, prioridade      | mudar prazo, concluir, cancelar e reabrir exigem justificativa                                                                                  |
| `contract_measurements`, `measurement_items`                | medição preparatória (art. 140): período, quantidades informada, aceita e rejeitada, manifestações     | registrar exige manifestação técnica; atestar ou devolver exige manifestação de quem decide; itens travam depois do registro; não mexe no saldo |
| `inspection_evidences`                                      | evidência sobre `core.files`, hash recebido, metadados, localização opcional                           | liga exatamente um registro; localização só com consentimento; só a descrição e a situação mudam                                                |
| `inspection_reports`                                        | relatório emitido (inspeção, ocorrência, providências, fotográfico, consolidado), filtros, PDF, código | código de verificação único; emitido ou com falha não muda; nova emissão é nova linha (`supersedes_id`)                                         |
| `inspection_record_history`                                 | histórico de todos os registros acima: criação, situação, campos alterados, motivo e autor             | gravado por gatilho; somente inserção, inclusive para o superusuário                                                                            |
| `record_sequences`                                          | último número por contrato, tipo de registro e ano                                                     | a linha trava a contagem na transação (sem número repetido)                                                                                     |
| `idempotency_keys`                                          | respostas já dadas por `Idempotency-Key`, por usuário, com validade                                    | sem UPDATE; a limpeza apaga as vencidas                                                                                                         |

Funções de gatilho genéricas (argumentos no próprio `CREATE TRIGGER`): `assign_record_number` e `guard_record_number` (numeração), `guard_status_transition` (transições `de>para`), `guard_frozen_columns` (o que pode mudar com o registro fechado), `guard_parent_open` (linhas filhas), `guard_same_contract` (registros ligados do mesmo contrato), `require_change_reason` e `guard_inspection_links`. `contract_events` e `alert_deliveries` ganham os tipos da fiscalização. `contracts.seed_default_checklists(tenant)` é a única fonte dos modelos padrão e também é usada pelo seed.

## 11. Acompanhamento financeiro (fase 06, migração 0010)

O NexContratos registra o que aconteceu no sistema contábil oficial (empenho, liquidação, pagamento); não emite, não liquida e não paga. **Nenhum saldo fica gravado em coluna:** os valores entram por linhas somente de inserção ou por documentos que saem por estorno, e os saldos são visões (`security_invoker`). Antes de conferir um limite, o gatilho trava a linha do empenho, da nota, da medição ou da liquidação (`FOR UPDATE`), então duas operações simultâneas nunca passam do saldo. Todas as tabelas têm `tenant_id`, RLS forçado e FKs compostas `(tenant_id, id)`.

| Tabela                   | Conteúdo                                                                                                                                 | Regras no banco                                                                                                                                                                                                                                                                          |
| ------------------------ | ---------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `measurement_valuations` | valor de cada item da medição no atesto: quantidade aceita × preço unitário do item do contrato, congelados                              | gravada pelo gatilho do atesto; uma por item; a inserção direta é recalculada pelo banco; somente inserção. Itens sem item do contrato não são valorados                                                                                                                                 |
| `commitments`            | nota de empenho: entidade, unidade gestora, número, exercício, espécie (ordinário, estimativo, global), classificação, restos a pagar    | número único por entidade e ano; exercício = ano da emissão; natureza `c.g.mm.ee[.dd]`; fornecedor do contrato; contrato e fornecedor não mudam; alteração exige motivo novo                                                                                                             |
| `commitment_movements`   | inicial, reforço, anulação parcial ou total, estorno (valor com sinal)                                                                   | o primeiro é o inicial (um só); estorno desfaz o valor exato de um reforço ou anulação, uma vez; empenhado ≥ liquidado; anulação total zera o saldo; somente inserção                                                                                                                    |
| `commitment_items`       | valor previsto do empenho por item do contrato (opcional)                                                                                | item do mesmo contrato                                                                                                                                                                                                                                                                   |
| `invoices`               | nota ou documento de cobrança, chave de acesso, emitente, valores, competência, situação da conferência, atesto                          | chave com 44 dígitos (NF-e) ou 50 (NFS-e nacional); sem duplicidade por fornecedor + tipo + série + número e por chave (fora rejeitadas e canceladas); transições fixas; valores travam ao sair da conferência; atestada com medições = soma alocada; atestada só cancela sem liquidação |
| `invoice_items`          | itens da nota (compras atestadas pela própria nota)                                                                                      | só mudam com a nota em conferência; item do mesmo contrato                                                                                                                                                                                                                               |
| `invoice_reviews`        | conferência, inconsistência, correção pedida, encaminhamento, atesto, devolução, rejeição                                                | somente inserção                                                                                                                                                                                                                                                                         |
| `invoice_measurements`   | nota × medição atestada, com valor alocado                                                                                               | só medição atestada; soma por medição ≤ valorado − glosas sem nota; soma por nota ≤ bruto − descontos; só muda com a nota em conferência                                                                                                                                                 |
| `liquidations`           | registro da liquidação: nota atestada contra um empenho, documento, bruto, deduções                                                      | dentro do saldo do empenho e do liquidável da nota; estorno com motivo e só sem pagamento registrado; valores não mudam                                                                                                                                                                  |
| `withholding_types`      | tipos de retenção do órgão (IRRF, CSLL/PIS/Cofins, INSS, ISS, IBS, CBS, outra), **sem alíquota**                                         | `contracts.seed_default_withholding_types(tenant)` é a única fonte dos padrões                                                                                                                                                                                                           |
| `withholdings`           | retenções apuradas na liquidação: base, alíquota informada, valor                                                                        | só em liquidação registrada; soma ≤ valor a pagar da liquidação; somente inserção                                                                                                                                                                                                        |
| `payments`               | registro da ordem bancária: líquido, retenções quitadas, bruto gerado, conta do fornecedor, justificativa de quebra da ordem cronológica | só em liquidação registrada; pago ≤ a pagar; retenções quitadas ≤ apuradas; conta do fornecedor do contrato; estorno com motivo                                                                                                                                                          |
| `glosas`                 | glosa numerada por contrato e ano: item, medição, nota, ocorrência, comunicação, valor, análise, decisão, contestação, reversão          | transições fixas; decisão e reversão com responsável; `effective_amount` gerado; efetivar depois da liquidação não pode deixar a nota com liquidado acima do liquidável                                                                                                                  |

Histórico: `commitments`, `invoices`, `liquidations`, `payments` e `glosas` gravam em `inspection_record_history` pelo mesmo gatilho da fase 05. `contract_events` ganha os tipos financeiros e `record_sequences` o tipo `glosa`.

### 11.1 Visões de saldo (fórmulas)

| Visão                         | Colunas principais                                                                                                                      |
| ----------------------------- | --------------------------------------------------------------------------------------------------------------------------------------- |
| `contract_item_execution`     | executado por item = quantidade aceita das medições atestadas + itens de notas atestadas sem medição; restante em quantidade e em reais |
| `commitment_balances`         | inicial, reforços, anulações, estornos, empenhado, liquidado, saldo, pago, situação (ativo, liquidado, anulado)                         |
| `liquidation_balances`        | bruto, deduções, retido, líquido, a pagar, pago, saldo a pagar                                                                          |
| `invoice_balances`            | alocado, glosado, liquidável, liquidado, a pagar, pago e situação financeira calculada                                                  |
| `contract_financial_balances` | composição completa do contrato (fórmulas abaixo)                                                                                       |

- Empenhado = Σ movimentos (inicial + reforços − anulações ± estornos).
- Atestado = Σ valoração das medições atestadas + Σ valor atestado das notas sem medição.
- Glosado = Σ `effective_amount` (efetivada, contestada e mantida pelo total; revertida pela parte não revertida).
- Liquidado = Σ bruto das liquidações registradas. Pago = Σ bruto dos pagamentos registrados (líquido + retenções quitadas).
- Saldo a empenhar = valor atualizado − empenhado. Saldo de empenhos = empenhado − liquidado.
- Saldo a liquidar = atestado − glosado − liquidado. Saldo a pagar = liquidado − deduções − pago.
- Saldo contratual = valor atualizado − (atestado − glosado).

`contract_items.executed_quantity` (fase 04) nunca foi alimentada e deixa de ser usada: a execução vem de `contract_item_execution`.

## Portal do Contratado (fase 13, migração 0045)

| Tabela                             | Conteúdo                                                                                                                                                                                           | Regras                                                                                                                                                                                                      |
| ---------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `contracts.portal_accounts`        | pessoa externa por órgão: fornecedor, contato, e-mail, `sub` do Keycloak, situação (`invited`, `active`, `suspended`, `revoked`), datas de convite, ativação, suspensão, revogação e último acesso | RLS por órgão; sem DELETE; uma conta viva por contato e por `sub` no órgão; o contato precisa ser do fornecedor; `sub`, fornecedor e contato não mudam; revogada não volta (gatilho `portal_account_guard`) |
| `contracts.portal_contract_grants` | concessão por contrato: perfil (`consulta`, `atuacao`), validade, motivo, quem concedeu, quem revogou e por quê                                                                                    | RLS por órgão; sem DELETE; uma ativa por conta e contrato; só contrato do fornecedor da conta; depois de gravada só mudam perfil, validade e revogação (gatilho `portal_grant_guard`)                       |

| `contracts.portal_shares` | "disponibilizar à contratada" (entrega 2): contrato, tipo (`document`, `occurrence`, `measurement`, `instrument`), registro, quem e quando disponibilizou, quem retirou, quando e por quê | RLS por órgão; sem DELETE; uma ativa por registro; só registro do próprio contrato e em situação de ser mostrado (documento não cancelado nem sigiloso, ocorrência não cancelada, medição registrada, termo formalizado); retirada não volta (gatilho `portal_share_guard`) |
| `contracts.portal_communication_attachments` | anexos que a contratada envia pelo portal com a resposta ou a manifestação (entrega 3): comunicação, arquivo, conta | RLS por órgão; sem UPDATE nem DELETE; arquivo e comunicação do mesmo contrato |
| `contracts.contract_obligations` | obrigação do contrato (entrega 4 da fase 13): critério, periodicidade, prazo, item ou etapa, evidência exigida, situação e quem decidiu | RLS; sem DELETE; transições fixas; final exige decisor e, quando não cumprida ou em parte, motivo |
| `contracts.contract_obligation_events` | histórico de situação da obrigação (servidor ou contratada) | só inclusão; ator externo só leva a `em_analise` |
| `contracts.contractor_requests` | solicitação à contratada: tipo, assunto, pedido, prazo, resposta e situação | RLS; sem DELETE; pedido congelado; motivo para complementação, não atendida e cancelada |
| `contracts.contractor_request_events` | histórico da solicitação | só inclusão; ator externo só leva a `respondida` |
| `contracts.portal_document_reviews` | análise de cada versão de documento enviado pela contratada | só inclusão; uma por versão; motivo para rejeitar ou pedir complementação |
| `contracts.portal_invoice_submissions` | nota fiscal enviada pela contratada (entrega 5): número, série, emissão, valor declarado, medição, arquivo e o vínculo com a nota registrada no financeiro | RLS; sem DELETE; dados declarados imutáveis; vínculo uma vez só e uma nota registrada por envio (gatilho `guard_portal_invoice_submission`) |
| `contracts.portal_notifications` | aviso à contratada (entrega 6): conta, contrato, categoria, título, link do portal, chave contra repetição, leitura e marca de e-mail | RLS; sem DELETE; uma por conta e chave; depois de gravado só muda a leitura, uma vez (gatilho `guard_portal_notification`) |
| `core.notification_preferences` | e-mail sim ou não por pessoa e categoria, para servidor ou contratada (entrega 6) | RLS; uma por pessoa e categoria; exatamente um dono (usuário ou conta do portal) |

Também: `core.access_logs` ganhou `portal_account_id`, `details` (rota e recurso de acesso negado) e os eventos `tenant_selected` e `access_denied`; `core.audit_logs.actor_type` aceita `external`. Funções: `contracts.portal_can_access(conta, contrato)` e `contracts.portal_resolve_accounts(sub)`. `occurrence_communications` ganhou `origin`, `portal_account_id`, `acknowledged_at`, `acknowledged_by_account` e `response_by_account` (entrega 3; valem uma vez só, gatilho `guard_portal_communication`). `contract_documents` ganhou `portal_account_id`, `request_id` e `obligation_id` (entrega 4) e `measurement_id` (entrega 5), todos imutáveis (gatilho `guard_portal_document`). Opções do portal no órgão: `core.tenant_settings`, chave `contracts.portal` (`showValue`, `showUnit`, `showManager`, `showInspectors`, `daysAfterEnd`, `warningDays`), com tela própria (a via genérica de configurações recusa a chave).

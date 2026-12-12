# Matriz de permissões (perfil × módulo × ação)

> **Status:** proposta da Entrega 1. Os perfis são **padrões editáveis por órgão**: cada órgão pode ajustar permissões e criar perfis próprios, sempre respeitando as regras de segregação de funções da seção 4.

## 1. Modelo

- Permissão no formato `modulo:recurso:acao`, por exemplo `contracts:amendment:approve`.
- Um usuário recebe perfis **por cliente** (`memberships` → `user_roles`), com **escopo opcional por entidade (CNPJ) e por unidade organizacional** (e subunidades). Assim o gestor do Fundo de Saúde não vê os contratos da Educação, mesmo sendo a mesma prefeitura.
- Nos módulos de execução, o acesso de gestores e fiscais também é limitado aos **contratos em que estão designados** (escopo "D"), regra aplicada no serviço e reforçada por política RLS adicional na tabela de designações (fase 03).
- A verificação é sempre no backend: `PermissionGuard` (permissão) + serviço (escopo e segregação). O frontend só esconde o que o usuário não pode fazer.
- Ações que exigem **motivação** (campo `reason`) estão marcadas com ✎ e ficam gravadas na auditoria.

### Perfis padrão do órgão

| Código                     | Perfil                      | Papel resumido                                                                                                                                            |
| -------------------------- | --------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `tenant_admin`             | Administrador institucional | Usuários, unidades, perfis, configurações. Não executa atos de gestão contratual por padrão.                                                              |
| `competent_authority`      | Autoridade competente       | Aprova e assina atos: contratos, aditivos, sanções, designações.                                                                                          |
| `contract_manager`         | Gestor de contratos         | Coordena a execução dos contratos em que é designado.                                                                                                     |
| `technical_inspector`      | Fiscal técnico              | Acompanha a execução do objeto, registra ocorrências e medições.                                                                                          |
| `sector_inspector`         | Fiscal setorial             | Acompanha a execução nas unidades em que o objeto é prestado (escolas, postos de saúde...). Mesmas permissões do fiscal técnico, restritas ao seu escopo. |
| `administrative_inspector` | Fiscal administrativo       | Acompanha obrigações administrativas, trabalhistas e documentais.                                                                                         |
| `procurement_agent`        | Agente de contratação       | Conduz a fase de seleção: mantém o cadastro de fornecedores e seus documentos e certidões; consulta contratos.                                            |
| `contracts_office`         | Setor de contratos          | Elabora e registra contratos, atas, aditivos e apostilamentos; publica no PNCP.                                                                           |
| `finance`                  | Setor financeiro            | Empenhos, notas fiscais, liquidações, pagamentos e retenções.                                                                                             |
| `legal`                    | Assessoria jurídica         | Parecer em minutas, aditivos e sanções.                                                                                                                   |
| `internal_control`         | Controle interno            | **Somente leitura** de tudo, mais auditoria e verificação de integridade.                                                                                 |
| `viewer`                   | Consulta                    | Leitura dos módulos liberados, sem dados pessoais sensíveis.                                                                                              |

### Legenda

| Sigla | Ação                                                                 |
| ----- | -------------------------------------------------------------------- |
| **L** | Ler / consultar / exportar                                           |
| **C** | Criar / registrar                                                    |
| **E** | Editar (enquanto em rascunho ou dentro da regra do módulo)           |
| **A** | Aprovar / atestar / assinar                                          |
| **X** | Cancelar ou excluir logicamente (✎ motivação obrigatória)            |
| **P** | Publicar / integrar (PNCP, Transparência)                            |
| **—** | Sem acesso                                                           |
| (D)   | Restrito a contratos em que o usuário está designado                 |
| (U)   | Restrito às entidades e unidades organizacionais do escopo do perfil |

O Fiscal setorial segue a mesma coluna do Fiscal técnico nesta matriz, com escopo (D) e (U).

## 2. Matriz por módulo

| Módulo (menu)                       | Adm. órgão | Autoridade | Gestor      | Fiscal téc. | Fiscal adm. | Área contratos | Financeiro | Jurídico      | Controle int.             | Consulta |
| ----------------------------------- | ---------- | ---------- | ----------- | ----------- | ----------- | -------------- | ---------- | ------------- | ------------------------- | -------- |
| **VISÃO GERAL**                     |            |            |             |             |             |                |            |               |                           |          |
| Painel executivo                    | L          | L          | L (D)       | L (D)       | L (D)       | L              | L          | L             | L                         | L        |
| Minha área / Alertas e notificações | L          | L          | L           | L           | L           | L              | L          | L             | L                         | L        |
| **GESTÃO CONTRATUAL**               |            |            |             |             |             |                |            |               |                           |          |
| Contratos                           | L          | L A        | L E (D)     | L (D)       | L (D)       | L C E X✎       | L          | L             | L                         | L        |
| Atas de registro de preços          | L          | L A        | L           | L           | L           | L C E X✎       | L          | L             | L                         | L        |
| Aditivos e apostilamentos           | L          | L A        | L C (D)     | L (D)       | L (D)       | L C E X✎       | L          | L A (parecer) | L                         | L        |
| Garantias                           | L          | L          | L E (D)     | L (D)       | L C E (D)   | L C E          | L          | L             | L                         | L        |
| Fornecedores                        | L          | L          | L           | L           | L           | L C E          | L          | L             | L                         | L        |
| Gestores e fiscais (designações)    | L          | L A        | L           | L           | L           | L C E X✎       | —          | L             | L                         | L        |
| **EXECUÇÃO E FISCALIZAÇÃO**         |            |            |             |             |             |                |            |               |                           |          |
| Fiscalizações e ocorrências         | L          | L          | L C E A (D) | L C E (D)   | L C E (D)   | L              | —          | L             | L                         | L        |
| Ordens de serviço                   | L          | L A        | L C E (D)   | L (D)       | L (D)       | L              | —          | —             | L                         | L        |
| Medições e recebimentos             | L          | L          | L A (D)     | L C E (D)   | L C E (D)   | L              | L          | —             | L                         | L        |
| Não conformidades e sanções         | L          | L A        | L C (D)     | L C (D)     | L C (D)     | L E            | —          | L A (parecer) | L                         | —        |
| Terceirização e conta vinculada     | L          | L          | L E (D)     | L (D)       | L C E (D)   | L              | L C E      | —             | L                         | —        |
| Mapa de obras                       | L          | L          | L (D)       | L (D)       | L (D)       | L              | L          | L             | L                         | L        |
| **FINANCEIRO**                      |            |            |             |             |             |                |            |               |                           |          |
| Empenhos                            | L          | L          | L (D)       | —           | L (D)       | L              | L C E X✎   | —             | L                         | L        |
| Notas fiscais e liquidações         | L          | L          | L A (D)     | L (D)       | L A (D)     | L              | L C E      | —             | L                         | L        |
| Pagamentos                          | L          | L A        | L (D)       | —           | —           | L              | L C E      | —             | L                         | L        |
| Retenções e EFD-Reinf               | L          | L          | —           | —           | L (D)       | —              | L C E      | —             | L                         | —        |
| Saldos contratuais                  | L          | L          | L (D)       | L (D)       | L (D)       | L              | L          | L             | L                         | L        |
| **GOVERNANÇA**                      |            |            |             |             |             |                |            |               |                           |          |
| Gestão de riscos                    | L          | L A        | L C E (D)   | L C (D)     | L C (D)     | L C E          | L          | L             | L                         | L        |
| Documentos e assinaturas            | L          | L A        | L C A (D)   | L C A (D)   | L C A (D)   | L C E A        | L C A      | L C A         | L                         | L        |
| Integração PNCP                     | L          | L          | L           | —           | —           | L P            | L          | —             | L                         | —        |
| Transparência                       | L E        | L          | L           | L           | L           | L P            | L          | L             | L                         | L        |
| Auditoria                           | L          | L          | —           | —           | —           | —              | —          | —             | L (verificar integridade) | —        |
| **INTELIGÊNCIA**                    |            |            |             |             |             |                |            |               |                           |          |
| Relatórios e indicadores            | L          | L          | L (D)       | L (D)       | L (D)       | L              | L          | L             | L                         | L        |
| NexMind AI                          | —          | L          | L (D)       | L (D)       | L (D)       | L              | L          | L             | L                         | —        |
| **ADMINISTRAÇÃO**                   |            |            |             |             |             |                |            |               |                           |          |
| Usuários                            | L C E X✎   | L          | —           | —           | —           | —              | —          | —             | L                         | —        |
| Unidades organizacionais            | L C E X✎   | L          | L           | L           | L           | L              | L          | L             | L                         | L        |
| Perfis e permissões                 | L C E X✎   | L          | —           | —           | —           | —              | —          | —             | L                         | —        |
| Importação de dados                 | L C        | —          | —           | —           | —           | L C            | L C        | —             | L                         | —        |
| Configurações do órgão              | L E        | L          | —           | —           | —           | —              | —          | —             | L                         | —        |

## 3. Permissões implementadas na fase 01

| Código                            | Descrição                                  | Perfis padrão                                                        |
| --------------------------------- | ------------------------------------------ | -------------------------------------------------------------------- |
| `core:user:read`                  | Listar e ver usuários do órgão             | tenant_admin, competent_authority, internal_control                  |
| `core:user:invite`                | Convidar usuário (cria membership)         | tenant_admin                                                         |
| `core:user:update`                | Editar dados de vínculo (cargo, matrícula) | tenant_admin                                                         |
| `core:user:suspend` ✎             | Suspender ou revogar vínculo               | tenant_admin                                                         |
| `core:org_unit:read`              | Consultar unidades                         | todos                                                                |
| `core:org_unit:create` / `update` | Criar e editar unidades                    | tenant_admin                                                         |
| `core:org_unit:archive` ✎         | Arquivar unidade (lógico)                  | tenant_admin                                                         |
| `core:role:read`                  | Ver perfis e permissões                    | tenant_admin, competent_authority, internal_control                  |
| `core:role:manage` ✎              | Criar e editar perfis do órgão             | tenant_admin                                                         |
| `core:role:assign` ✎              | Atribuir perfil a usuário, com escopo      | tenant_admin                                                         |
| `core:settings:read` / `update` ✎ | Configurações do órgão                     | tenant_admin (update), competent_authority e internal_control (read) |
| `core:audit:read`                 | Consultar trilha de auditoria              | tenant_admin, competent_authority, internal_control                  |
| `core:audit:verify`               | Verificar integridade da cadeia de hashes  | internal_control, tenant_admin                                       |
| `core:access_log:read`            | Consultar logs de acesso                   | tenant_admin, internal_control                                       |
| `core:notification:read`          | Ver as próprias notificações               | todos                                                                |

## 3.1 Permissões do módulo de contratos (fase 02B)

Catálogo em `packages/database/src/seed/catalog.ts` (`CONTRACTS_PERMISSIONS` e `CONTRACTS_ROLE_GRANTS`). A migração `0003` aplica a mesma tabela aos perfis padrão dos órgãos que já existiam.

| Código                                 | Descrição                                                | Perfis padrão                                                                                 |
| -------------------------------------- | -------------------------------------------------------- | --------------------------------------------------------------------------------------------- |
| `contracts:supplier:read`              | Consultar fornecedores                                   | todos                                                                                         |
| `contracts:supplier:create` / `update` | Cadastrar, editar ou inativar fornecedor                 | contracts_office                                                                              |
| `contracts:contract:read`              | Contratos do escopo (U) do perfil                        | tenant_admin, competent_authority, contracts_office, finance, legal, internal_control, viewer |
| `contracts:contract:read_assigned`     | Só os contratos em que está designado (D)                | contract_manager e os três perfis de fiscal                                                   |
| `contracts:contract:create`            | Registrar contrato (rascunho)                            | contracts_office                                                                              |
| `contracts:contract:update` ✎          | Editar e mudar a situação (suspender, retomar, encerrar) | contracts_office                                                                              |
| `contracts:contract:approve`           | Aprovar o rascunho e iniciar a vigência                  | competent_authority                                                                           |
| `contracts:contract:cancel` ✎          | Cancelar rascunho ou rescindir                           | contracts_office                                                                              |
| `contracts:designation:read`           | Ver gestores e fiscais designados                        | todos, exceto finance                                                                         |
| `contracts:designation:manage` ✎       | Designar e revogar gestores e fiscais                    | contracts_office                                                                              |

## 3.2 Permissões da fase 03

A migração `0004` cria o perfil `procurement_agent` nos órgãos existentes, renomeia os perfis padrão conforme o PROMPT 03 e aplica as permissões abaixo.

| Código                               | Descrição                                                | Perfis padrão                       |
| ------------------------------------ | -------------------------------------------------------- | ----------------------------------- |
| `core:organization:manage` ✎         | Cadastrar, editar e inativar entidades (CNPJ) do órgão   | tenant_admin                        |
| `core:user:read_sensitive`           | Ver CPF completo dos usuários (os demais veem mascarado) | tenant_admin                        |
| `contracts:supplier_document:manage` | Incluir, substituir e excluir documentos e certidões     | contracts_office, procurement_agent |
| `contracts:supplier_bank:read`       | Ver dados bancários completos (os demais veem mascarado) | finance                             |
| `contracts:supplier_bank:manage` ✎   | Cadastrar e alterar dados bancários                      | finance                             |

`procurement_agent` também recebe `contracts:supplier:read`, `create` e `update`, `contracts:contract:read` e `contracts:designation:read`.

## 3.3 Permissões da fase 04

A migração `0006` aplica as permissões abaixo aos perfis padrão dos órgãos existentes. Quem já consultava contratos continua vendo valores e documentos; o órgão pode retirar essas permissões de cada perfil.

| Código                            | Descrição                                             | Perfis padrão                                                                   |
| --------------------------------- | ----------------------------------------------------- | ------------------------------------------------------------------------------- |
| `contracts:contract:value_read`   | Consultar valores do contrato e dos itens             | todos os perfis que consultam contratos (inclusive gestor e fiscais designados) |
| `contracts:document:read`         | Consultar e baixar documentos do contrato             | todos os perfis que consultam contratos (inclusive gestor e fiscais designados) |
| `contracts:contract:export`       | Exportar a listagem de contratos                      | tenant_admin, competent_authority, internal_control, contracts_office, finance  |
| `contracts:item:manage`           | Gerenciar itens do contrato                           | contracts_office                                                                |
| `contracts:document:manage`       | Incluir, substituir e cancelar documentos do contrato | contracts_office                                                                |
| `contracts:classification:manage` | Configurar categorias e características contratuais   | tenant_admin, contracts_office                                                  |

## 3.4 Permissões da fase 05 (módulo `contracts.inspection`)

A migração `0009` aplica as permissões abaixo aos perfis padrão. Fiscais e gestor gravam só nos contratos em que têm designação vigente (escopo D, conferido pela API). O gestor atesta medições mas não as registra, e os fiscais registram mas não atestam (regra `measurement_register_vs_attest`).

| Código                                  | Descrição                                               | Perfis padrão                                                                                                                       |
| --------------------------------------- | ------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------- |
| `contracts:inspection:read`             | Consultar a fiscalização                                | todos os que consultam contratos, exceto finance e procurement_agent (o financeiro vê as medições atestadas pelas rotas da fase 06) |
| `contracts:inspection_report:read`      | Consultar e baixar relatórios de fiscalização           | os mesmos de `inspection:read`                                                                                                      |
| `contracts:inspection:plan_manage`      | Elaborar e alterar planos                               | contract_manager, fiscais                                                                                                           |
| `contracts:inspection:plan_approve`     | Aprovar ou reprovar planos                              | contract_manager                                                                                                                    |
| `contracts:inspection:checklist_manage` | Criar, editar, duplicar e publicar modelos de checklist | tenant_admin, contracts_office                                                                                                      |
| `contracts:inspection:perform`          | Agendar e realizar inspeções                            | contract_manager, fiscais                                                                                                           |
| `contracts:inspection:evidence_manage`  | Anexar e cancelar evidências                            | contract_manager, fiscais                                                                                                           |
| `contracts:occurrence:create`           | Registrar e tratar ocorrências                          | contract_manager, fiscais                                                                                                           |
| `contracts:occurrence:close`            | Encerrar, cancelar e reabrir ocorrências                | contract_manager                                                                                                                    |
| `contracts:communication:draft`         | Elaborar comunicações e registrar envio e manifestação  | contract_manager, fiscais                                                                                                           |
| `contracts:communication:approve`       | Aprovar comunicações para envio                         | contract_manager                                                                                                                    |
| `contracts:corrective_action:manage`    | Criar, atribuir, prorrogar e concluir providências      | contract_manager, fiscais                                                                                                           |
| `contracts:measurement:create`          | Registrar medição (preparatória)                        | fiscais                                                                                                                             |
| `contracts:measurement:attest`          | Atestar ou devolver medição                             | contract_manager                                                                                                                    |
| `contracts:inspection_report:issue`     | Emitir relatórios de fiscalização                       | contract_manager, fiscais, contracts_office                                                                                         |

"Fiscais" são os perfis technical_inspector, sector_inspector e administrative_inspector. O órgão pode mudar essas concessões por perfil, conforme o próprio regulamento.

## 3.5 Permissões da fase 06 (módulo `contracts.finance`)

A migração `0010` aplica as permissões abaixo aos perfis padrão. Gestor e fiscais atestam notas e propõem glosas só nos contratos em que têm designação vigente (escopo D, conferido pela API). A medição atestada aparece para o financeiro pelas rotas financeiras (`contracts:finance:read`), sem abrir ocorrências e evidências da fiscalização.

| Código                              | Descrição                                                                               | Perfis padrão                                                                                    |
| ----------------------------------- | --------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------ |
| `contracts:finance:read`            | Consultar empenhos, notas, liquidações, pagamentos, glosas, saldos e medições atestadas | todos os que consultam contratos, exceto procurement_agent                                       |
| `contracts:finance:report`          | Emitir relatórios financeiros                                                           | finance, contract_manager, competent_authority, tenant_admin, contracts_office, internal_control |
| `contracts:commitment:create`       | Cadastrar empenhos e alterar dados cadastrais                                           | finance                                                                                          |
| `contracts:commitment:move` ✎       | Registrar reforços, anulações e estornos                                                | finance                                                                                          |
| `contracts:invoice:create`          | Cadastrar notas, conferir, registrar inconsistências e vincular medições                | finance                                                                                          |
| `contracts:invoice:attest`          | Atestar ou devolver nota (designação)                                                   | contract_manager, fiscais                                                                        |
| `contracts:settlement:create`       | Registrar e estornar liquidações e retenções                                            | finance                                                                                          |
| `contracts:payment:create`          | Registrar e estornar pagamentos                                                         | finance                                                                                          |
| `contracts:payment:out_of_order` ✎  | Pagar fora da ordem cronológica, com justificativa (art. 141)                           | finance, competent_authority                                                                     |
| `contracts:glosa:propose`           | Propor glosa                                                                            | contract_manager, fiscais                                                                        |
| `contracts:glosa:decide` ✎          | Analisar, decidir e reverter glosas                                                     | contract_manager, competent_authority                                                            |
| `contracts:withholding_type:manage` | Configurar os tipos de retenção do órgão                                                | finance, tenant_admin                                                                            |

Segregação: `invoice_register_vs_settle` impede quem registrou a nota de liquidá-la, e `request_vs_approve` impede quem propôs a glosa de decidi-la.

Os demais módulos de negócio recebem suas permissões nas fases seguintes.

## 3.6 Permissões da fase 10 (gestão documental, módulo `contracts.documents`)

A migração `0020` aplica estas permissões aos perfis padrão dos órgãos existentes. Ler e baixar documentos continua em `contracts:document:read`; incluir, substituir e cancelar, em `contracts:document:manage` (fase 04). Documentos não são excluídos: são cancelados com motivo. Decidir uma etapa de análise depende de estar designado para ela, e não de uma permissão geral de aprovar.

| Permissão                       | O que libera                                                       | Perfis padrão                                                         |
| ------------------------------- | ------------------------------------------------------------------ | --------------------------------------------------------------------- |
| `contracts:document:review`     | Submeter documentos à análise e registrar parecer quando designado | contracts_office, contract_manager, procurement_agent, finance, legal |
| `contracts:document:restricted` | Ver documentos de acesso restrito do órgão (além das concessões)   | tenant_admin, contracts_office, competent_authority, internal_control |
| `contracts:document:archive` ✎  | Arquivar e desarquivar documentos                                  | tenant_admin, contracts_office                                        |
| `contracts:document:retention`  | Configurar categorias, temporalidade e listagens de eliminação     | tenant_admin                                                          |
| `contracts:document:process`    | Reprocessar a extração de texto e confirmar dados extraídos        | tenant_admin, contracts_office                                        |
| `core:holiday:manage`           | Cadastrar feriados, pontos facultativos e dias sem expediente      | tenant_admin                                                          |

Documento **sigiloso** só é visto por quem recebeu concessão nominal (pessoa, perfil ou unidade); `contracts:document:restricted` não alcança o sigiloso.

## 3.7 Permissões da fase 10 (fluxo genérico, módulo `contracts.workflows`)

A migração `0023` cria o módulo de plano `contracts.workflows` (decisão D9), liga o módulo onde a gestão documental já está e aplica estas permissões aos perfis padrão. **Decidir uma etapa não tem permissão própria**: exige estar designado na tarefa (a pessoa, alguém do perfil ou alguém da unidade, que assume a tarefa antes) e respeitar a segregação de funções.

| Permissão                     | O que libera                                                              | Perfis padrão                                                                                                                                                          |
| ----------------------------- | ------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `contracts:workflow:read`     | Consultar modelos, processos e as próprias tarefas                        | todos os perfis de negócio e consulta                                                                                                                                  |
| `contracts:workflow:design`   | Criar modelos e publicar versões                                          | tenant_admin, contracts_office                                                                                                                                         |
| `contracts:workflow:start`    | Iniciar análise de documento ou processo avulso                           | tenant_admin, contracts_office, contract_manager, procurement_agent, finance, legal, competent_authority, internal_control, fiscais técnico, setorial e administrativo |
| `contracts:workflow:assign` ✎ | Encaminhar, suspender, retomar, prorrogar e atender complementação alheia | tenant_admin, contracts_office                                                                                                                                         |
| `contracts:workflow:cancel` ✎ | Cancelar processo                                                         | tenant_admin, contracts_office                                                                                                                                         |

Quem está com a tarefa também pode encaminhá-la; quem iniciou atende o pedido de complementação.

## 3.8 Permissões da fase 10 (central de relatórios, módulo `contracts.core`)

A migração `0026` cria as permissões da central. **A permissão da central não dá acesso a dados**: cada relatório também exige a leitura da própria área (contratos, financeiro, fiscalização, documentos ou fluxos) e usa o alcance de quem pede (entidade, unidade, designação, nível de acesso do documento), congelado na emissão para o worker.

| Permissão                   | O que libera                                                             | Perfis padrão                                                               |
| --------------------------- | ------------------------------------------------------------------------ | --------------------------------------------------------------------------- |
| `contracts:report:read`     | Ver o catálogo, emitir PDF, exportar XLSX/CSV e ver as próprias emissões | todos os perfis de negócio e consulta                                       |
| `contracts:report:build`    | Montar e compartilhar modelos no construtor                              | tenant_admin, contracts_office, internal_control, contract_manager, finance |
| `contracts:report:schedule` | Agendar relatórios para pessoas do órgão                                 | tenant_admin, contracts_office, internal_control                            |

Ver as emissões de todas as pessoas exige `core:audit:read`; o arquivo de um relatório da central só é baixado por quem o pediu (o conteúdo tem o alcance dele).

## 4. Segregação de funções (validada no servidor)

Regras padrão, ativas por padrão e configuráveis por órgão em `sod_rules`. A validação compara o **usuário** que praticou o primeiro ato com quem tenta o segundo, no mesmo registro.

| Regra                            | Primeiro ato                                           | Segundo ato (bloqueado para o mesmo usuário)                               |
| -------------------------------- | ------------------------------------------------------ | -------------------------------------------------------------------------- |
| `request_vs_approve`             | Solicitar (aditivo, apostilamento, designação, sanção) | Aprovar o mesmo pedido                                                     |
| `measurement_register_vs_attest` | Registrar medição                                      | Atestar sozinho a mesma medição                                            |
| `payment_register_vs_authorize`  | Lançar pagamento                                       | Autorizar o mesmo pagamento                                                |
| `invoice_register_vs_settle`     | Registrar nota fiscal                                  | Liquidar a mesma nota                                                      |
| `role_assign_self`               | —                                                      | Atribuir perfil a si mesmo                                                 |
| `admin_vs_business`              | Ter `tenant_admin`                                     | Ter perfil de aprovação no mesmo órgão (alerta configurável, não bloqueio) |
| `workflow_start_vs_decide`       | Iniciar processo do fluxo genérico                     | Aprovar ou rejeitar etapa de aprovação ou autorização do mesmo processo    |
| `pncp_prepare_vs_authorize`      | Preparar publicação no PNCP                            | Autorizar o envio da mesma publicação em produção (ligável por órgão)      |

Toda tentativa bloqueada gera RFC 7807 `segregation-of-duties-violation` e registro em auditoria.

### Integração PNCP (fase 11)

| Permissão                  | Perfis com a permissão por padrão                                                                           |
| -------------------------- | ----------------------------------------------------------------------------------------------------------- |
| `contracts:pncp:read`      | administração, contratos, autoridade, gestor, controle interno, financeiro, jurídico, agente de contratação |
| `contracts:pncp:configure` | administração do órgão                                                                                      |
| `contracts:pncp:consult`   | administração, contratos, gestor                                                                            |
| `contracts:pncp:import`    | contratos                                                                                                   |
| `contracts:pncp:prepare`   | contratos                                                                                                   |
| `contracts:pncp:authorize` | contratos, autoridade competente                                                                            |
| `contracts:pncp:delete`    | contratos, autoridade competente                                                                            |

Liberar ou retirar produção do PNCP é do Painel NexMind (`platform:integrations:manage`: superadmin, operação e suporte).

### NexMind AI (fase 12, módulo premium `contracts.ai`)

| Permissão                | Perfis com a permissão por padrão                                                                                  |
| ------------------------ | ------------------------------------------------------------------------------------------------------------------ |
| `contracts:ai:use`       | autoridade, gestor, fiscais (técnico, setorial, administrativo), contratos, financeiro, jurídico, controle interno |
| `contracts:ai:analyze`   | gestor, contratos, jurídico, controle interno                                                                      |
| `contracts:ai:draft`     | gestor, fiscais, contratos                                                                                         |
| `contracts:ai:configure` | administração do órgão                                                                                             |

A IA nunca amplia o acesso: cada ferramenta e cada trecho enviado passa pelas mesmas regras de escopo das telas, e documentos `sigiloso` nunca são enviados (`restrito` só se o órgão permitir). Preços, câmbio e a suspensão de emergência são do Painel NexMind (`platform_superadmin`); a configuração e o aceite do termo são do órgão, e a plataforma não consegue alterá-los (gatilho `core.ai_settings_guard`).

Análises (`contracts:ai:analyze`, entrega 4): resumo, cláusulas por tema, comparação de versões e sugestão de campos. A análise registrada só aparece a quem ainda vê o contrato ou documento **e** todos os documentos cujo texto foi usado. A comparação é feita por algoritmo; a IA só resume os blocos. Campo sugerido pela IA entra como "Sugestão da IA" e só vale depois de confirmado, corrigido ou descartado por quem tem `contracts:document:manage`; o valor sugerido, o trecho e a página não mudam (gatilho `contracts.document_field_guard`).

Minutas (`contracts:ai:draft`, entrega 6): comunicação à contratada, pedido de esclarecimento, resumo de alterações e relatório de acompanhamento. A minuta é só de quem a pediu e só abre enquanto a pessoa ainda vê todos os contratos dela. O texto gerado fica guardado como veio e cada edição gera nova versão (gatilho `contracts.ai_draft_guard`); a exportação congela a versão revisada num PDF `minuta_ia` com a marca MINUTA, baixado só por quem pediu. Nada é enviado, assinado ou publicado pelo sistema.

### Pontos de atenção (fase 12, módulo `contracts.risks`)

| Permissão                    | Perfis com a permissão por padrão                                                                                  |
| ---------------------------- | ------------------------------------------------------------------------------------------------------------------ |
| `contracts:attention:read`   | autoridade, gestor, fiscais (técnico, setorial, administrativo), contratos, financeiro, jurídico, controle interno |
| `contracts:attention:manage` | gestor, contratos, financeiro                                                                                      |

Não dependem do NexMind AI: a rotina diária abre, atualiza e encerra os pontos por regra e projeção. O alcance é o do contrato; ponto de certidão segue a leitura de fornecedores (`contracts:supplier:read`) e ponto de carteira (concentração de vencimentos) só aparece para quem vê todos os contratos. Descartar exige justificativa; ponto encerrado não muda de situação (gatilho `contracts.attention_point_guard`) e o histórico é só inserção. Sugestão da IA só vira ponto quando alguém com `contracts:attention:manage` aceita.

### Portal do Contratado (fase 13, módulo `contracts.supplier_portal`)

| Permissão                       | Perfis com a permissão por padrão                                                                                |
| ------------------------------- | ---------------------------------------------------------------------------------------------------------------- |
| `contracts:portal:read`         | gestor, fiscais (técnico, setorial, administrativo), contratos, financeiro, controle interno                     |
| `contracts:portal:manage`       | gestor, contratos                                                                                                |
| `contracts:portal:share`        | gestor, fiscais (técnico, setorial, administrativo), contratos                                                   |
| `contracts:request:manage`      | gestor, fiscais (técnico, setorial, administrativo), contratos                                                   |
| `contracts:obligation:read`     | gestor, fiscais (técnico, setorial, administrativo), contratos, controle interno (módulo `contracts.inspection`) |
| `contracts:obligation:manage`   | gestor, fiscais (técnico, setorial, administrativo), contratos (módulo `contracts.inspection`)                   |
| `contracts:obligation:validate` | gestor, contratos (módulo `contracts.inspection`)                                                                |

`manage` convida o contato do fornecedor, concede, altera o perfil, suspende, reativa e revoga, sempre com motivo; a concessão também confere o alcance da permissão sobre a entidade ou unidade do contrato. A pessoa externa não tem permissão interna nenhuma: ela usa os dois perfis da concessão (`consulta` e `atuacao`), conferidos pelo `PortalGuard` e pela função `contracts.portal_can_access`. `share` marca e desmarca "disponibilizar à contratada" em documentos, ocorrências, medições e alterações do contrato (desfazer exige motivo), também no alcance do contrato. A configuração do portal no órgão (o que aparece além dos dados básicos e por quantos dias depois da vigência) exige `manage`. `request:manage` faz solicitações à contratada e decide sobre elas (atendida, complementação, não atendida, cancelada; motivo nas três últimas). A análise dos documentos enviados pela contratada usa `contracts:document:review` (aprovar, rejeitar ou pedir complementação, com motivo para devolver). `obligation:manage` cadastra e acompanha obrigações; só `obligation:validate` declara cumprida, cumprida em parte ou não cumprida (motivo nas duas últimas). A contratada nunca passa de "em análise" (o histórico da obrigação recusa outro destino para ator externo). Ligar a nota enviada pelo portal à nota registrada no financeiro exige `contracts:invoice:create` (entrega 5).

## 5. Escopo NexMind (Painel de plataforma)

Separado do escopo dos órgãos: outro cliente OIDC (`admin`), outra tabela (`platform_users`), rotas `/v1/platform/*` e guard próprio. Nenhum perfil de órgão alcança essas rotas, e nenhum perfil de plataforma lê dados de negócio de um órgão sem acesso de suporte.

Fase 14: quatro papéis fixos, com o mapa de permissões no código (`apps/api/src/core/platform/platform-permissions.ts`). Cada rota declara `@PlatformPermission(...)`; rota da plataforma sem declaração é negada.

| Permissão                       | Superadmin | Operação | Comercial | Suporte |
| ------------------------------- | ---------- | -------- | --------- | ------- |
| `platform:tenants:read`         | ✓          | ✓        | ✓         | ✓       |
| `platform:usage:read`           | ✓          | ✓        | ✓         | ✓       |
| `platform:health:read`          | ✓          | ✓        | ✓         | ✓       |
| `platform:audit:read`           | ✓          | ✓        | ✓         | ✓       |
| `platform:tenants:manage`       | ✓          | ✓        |           |         |
| `platform:tenants:suspend`      | ✓          | ✓        |           |         |
| `platform:plans:manage`         | ✓          | ✓        | ✓         |         |
| `platform:subscriptions:manage` | ✓          | ✓        | ✓         |         |
| `platform:prices:read`          | ✓          | ✓        | ✓         |         |
| `platform:integrations:manage`  | ✓          | ✓        |           | ✓       |
| `platform:ai:manage`            | ✓          | ✓        |           |         |
| `platform:support:request`      | ✓          |          |           | ✓       |
| `platform:team:manage`          | ✓          |          |           |         |
| `platform:settings:manage`      | ✓          |          |           |         |

O antigo `platform_billing` virou `platform_commercial` (migração 0038). Toda alteração feita pela equipe exige motivo e vai para a trilha da plataforma (`core.platform_audit_logs`); quando afeta um órgão, entra também na trilha do órgão com `actor_type = platform`.

Acesso de suporte (entrega 5): pedido com `platform:support:request` e aprovado pelo administrador do órgão com `core:support_access:approve` (dada ao perfil administrador do órgão). O acesso aprovado recebe só as permissões `:read` dos módulos ativos, menos `core:user:read_sensitive` e `contracts:supplier_bank:read`, dura até 4 horas e toda ação sai na trilha do órgão com `actor_type = support`. Detalhes em `docs/security/SUPPORT_ACCESS.md`.

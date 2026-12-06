# Mapa de módulos e fases do NexContratos

> **Status:** proposta da Entrega 1. Cada fase só começa quando a anterior tiver os critérios de conclusão atendidos e testados.
>
> **Ordem real das entregas (03/12/2026):** os prompts seguem numeração própria. PROMPT 02B e 03 cobriram cadastros e contratos, o PROMPT 04 o núcleo contratual (documentos, linha do tempo e alertas incluídos) e o **PROMPT 05 é a fiscalização** (linha 06 desta tabela: planos, checklists, inspeções, ocorrências, comunicações, providências, medição preparatória e relatórios). Aditivos, apostilamentos, garantias e atas (linha 04), ordens de serviço, sanções e mapa de obras continuam pendentes.

## 1. Fases

| Fase   | Prompt               | Entrega                                                                                      | Módulos de menu atendidos                                                                                                  | Códigos de módulo (plano)                                       |
| ------ | -------------------- | -------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------- |
| **01** | Fundação             | Monorepo, Core, RLS, Keycloak, RBAC, auditoria, worker, design system, Painel NexMind        | Usuários · Unidades organizacionais · Perfis e permissões · Configurações · Auditoria · Alertas e notificações (estrutura) | `core.*` (sempre ativo)                                         |
| 02     | Cadastros base       | Fornecedores, itens, catálogos, importação tudo ou nada                                      | Fornecedores · Importação de dados                                                                                         | `contracts.registry`, `contracts.import`                        |
| 03     | Contratos            | Assistente de criação, partes, itens, saldos, vigência, designações, linha do tempo          | Contratos · Gestores e fiscais                                                                                             | `contracts.core`                                                |
| 04     | Atas e alterações    | Atas de registro de preços, adesões, aditivos, apostilamentos, garantias                     | Atas · Aditivos e apostilamentos · Garantias                                                                               | `contracts.price_registration`, `contracts.amendments`          |
| 05     | Alertas e documentos | Motor de alertas, tarefas, documentos, assinatura eletrônica                                 | Alertas · Documentos e assinaturas                                                                                         | `contracts.alerts`, `contracts.documents`                       |
| 06     | Fiscalização         | Roteiros, checklists, ocorrências, OS, medições, recebimentos, sanções, mobile offline, mapa | Fiscalizações · Ocorrências · Ordens de serviço · Medições · Não conformidades · Mapa                                      | `contracts.inspection`, `contracts.inspection_mobile` (premium) |
| 07     | Financeiro           | Empenhos, notas, liquidações, pagamentos, saldos, cronograma                                 | Empenhos · Notas fiscais · Liquidações · Pagamentos · Saldos                                                               | `contracts.finance`                                             |
| 08     | Terceirização        | Postos, empregados, obrigações trabalhistas, conta vinculada, EFD-Reinf                      | Terceirização · Conta vinculada · Retenções e EFD-Reinf                                                                    | `contracts.outsourcing` (premium)                               |
| 09     | Fornecedor e riscos  | Portal do Fornecedor (apps/portal), matriz de riscos                                         | Gestão de riscos · Portal                                                                                                  | `contracts.supplier_portal`, `contracts.risks`                  |
| 10     | PNCP e Transparência | Cliente da API do PNCP, publicação, portal de transparência                                  | Integração PNCP · Transparência                                                                                            | `contracts.pncp`, `contracts.transparency` (premium)            |
| 11     | Inteligência         | Painel executivo, relatórios, indicadores, painel NexMind de negócio, site comercial         | Painel executivo · Relatórios · Indicadores                                                                                | `contracts.reports`                                             |
| 12     | NexMind AI           | Extração de dados, minutas, verificação de limites legais, perguntas sobre o contrato        | NexMind AI                                                                                                                 | `contracts.ai` (premium)                                        |

### Fase 10 executada: gestão documental, relatórios avançados e fluxos

A numeração executada divergiu da proposta acima (a fase 10 do prompt revisado trata de documentos, fluxos e relatórios; PNCP e transparência continuam previstos). O que entrou no menu:

| Grupo        | Itens                                                                                                    | Código de módulo                                  | Permissão de leitura                                              |
| ------------ | -------------------------------------------------------------------------------------------------------- | ------------------------------------------------- | ----------------------------------------------------------------- |
| Início       | Minhas tarefas · Fluxos de trabalho                                                                      | `contracts.workflows` (fluxos)                    | livre (cada pendência segue o módulo) · `contracts:workflow:read` |
| Governança   | Gestão documental · Repositório de documentos · Calendário institucional                                 | `contracts.documents`                             | `contracts:document:read` · livre (gestão: `core:holiday:manage`) |
| Inteligência | Central de relatórios (com construtor, modelos, agendamentos e recebidos) · Visão de governança (painel) | sem código próprio (cada área exige o seu módulo) | `contracts:report:read`                                           |

Indicadores e NexMind AI continuam como **Em desenvolvimento**. Detalhes em [DOCUMENTS.md](DOCUMENTS.md), [WORKFLOWS.md](WORKFLOWS.md) e [REPORTS.md](REPORTS.md).

### Fase 11 executada: integração PNCP (só gestão de contratos)

| Grupo      | Itens                                 | Código de módulo | Permissão de leitura  |
| ---------- | ------------------------------------- | ---------------- | --------------------- |
| Governança | Publicações no PNCP · Integração PNCP | `contracts.pncp` | `contracts:pncp:read` |

Também: botão **PNCP** no contrato (`/contratos/:id/pncp`), preparo da publicação na ata e, no Painel NexMind, a liberação de produção. PCA e contratações ficaram fora. Transparência continua prevista. Detalhes em [PNCP.md](PNCP.md).

### Fase 12 em execução: NexMind AI (só gestão de contratos)

Escopo aprovado (ver `reports/PROMPT_12_REVISADO.md`): assistente com consultas fixas só de leitura, busca por sentido nos documentos do índice, resumo, cláusulas, comparação e extração no contrato e no documento, **pontos de atenção** a partir das regras de alerta existentes (item "Gestão de riscos") e minutas assistidas. Fora: edital, TR, ETP e PCA como cadastro, base de jurisprudência, modelos preditivos treinados e qualquer ação de escrita feita pela IA.

## 2. Navegação completa (criada na fase 01)

Itens fora da fase 01 aparecem como **Em desenvolvimento** e levam a uma página honesta de módulo em construção, sem dados simulados. A visibilidade depende da permissão do usuário **e** do módulo ativo no plano do órgão.

| Grupo                   | Itens                                                                                                                                   | Fase                                   |
| ----------------------- | --------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------- |
| VISÃO GERAL             | Painel executivo · Minha área · Alertas e notificações                                                                                  | 11 · 01 · 01/05                        |
| GESTÃO CONTRATUAL       | Contratos · Atas de registro de preços · Aditivos e apostilamentos · Garantias · Fornecedores · Gestores e fiscais                      | 03 · 04 · 04 · 04 · 02 · 03            |
| EXECUÇÃO E FISCALIZAÇÃO | Fiscalizações · Ocorrências · Ordens de serviço · Medições e recebimentos · Não conformidades e sanções · Terceirização · Mapa de obras | 06 · 06 · 06 · 06 · 06 · 08 · 06       |
| FINANCEIRO              | Empenhos · Notas fiscais · Liquidações · Pagamentos · Retenções e EFD-Reinf · Conta vinculada · Saldos contratuais                      | 07 · 07 · 07 · 07 · 08 · 08 · 07       |
| GOVERNANÇA              | Gestão de riscos · Documentos e assinaturas · Integração PNCP · Transparência · Auditoria                                               | 09 · 05 · 10 · 10 · **01**             |
| INTELIGÊNCIA            | Relatórios · Indicadores · NexMind AI                                                                                                   | 11 · 11 · 12                           |
| ADMINISTRAÇÃO           | Usuários · Unidades organizacionais · Perfis e permissões · Importação de dados · Configurações                                         | **01** · **01** · **01** · 02 · **01** |

## 3. Suíte NexMind no mesmo monorepo

| Ordem | Produto                         | App                     | Módulo da API / schema | Relação com o NexContratos                                |
| ----- | ------------------------------- | ----------------------- | ---------------------- | --------------------------------------------------------- |
| 1     | NexContratos                    | `apps/contratos-web`    | `contracts`            | Cria o Core                                               |
| 2     | NexPlanGov (planejamento e PCA) | `apps/planejamento-web` | `planning`             | Envia itens do PCA                                        |
| 3     | NexMind GovBid (licitações)     | `apps/licitacoes-web`   | `bidding`              | Envia resultado da licitação para gerar contrato ou ata   |
| 4     | NexAlmox (almoxarifado)         | `apps/almox-web`        | `warehouse`            | Recebe contratos, empenhos e saldos; devolve recebimentos |

Detalhes dos eventos em [INTEGRATIONS.md](../architecture/INTEGRATIONS.md).

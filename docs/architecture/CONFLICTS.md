# Conflitos e pontos de decisão encontrados

> **Status:** Entrega 1. Itens marcados com **Decisão** precisam da sua resposta (ou da aprovação da recomendação) antes da Etapa A. Os demais já têm solução proposta e seguem com ela, salvo objeção.

## Resumo das decisões pedidas

| # | Pergunta | Recomendação |
|---|---|---|
| T1 | Renomear o repositório `NexContratos-` para `nexmind`? | Sim: o PROMPT define um monorepo único da suíte; o GitHub redireciona o nome antigo. |
| T6 | Como tratar o turquesa da logo (#0CC2AC), que não está na paleta oficial? | Manter na logo e criar o token `brand-mark` só para a marca; interface usa a paleta oficial. |
| F4 | Incluir o perfil **Fiscal setorial**? | Sim (`sector_inspector`). O contexto do PROMPT cita fiscal técnico, administrativo **e setorial**, mas a lista de perfis não traz o setorial. |
| F8 | O que é um tenant: o ente (prefeitura) ou cada secretaria? | Tenant = **entidade contratante com CNPJ próprio**; secretarias e fundos sem CNPJ próprio viram unidades organizacionais. |
| F3 | Quais planos comerciais vão para o seed? | Três planos fictícios (Essencial, Profissional, Completo) só para desenvolvimento, até a definição comercial. |

---

## 1. Técnicos

| # | Conflito | Impacto | Solução proposta |
|---|---|---|---|
| **T1 Decisão** | O repositório se chama `NexContratos-`, mas o PROMPT define o monorepo `nexmind` para toda a suíte. | Confusão quando NexPlanGov, GovBid e NexAlmox entrarem no mesmo repositório. | Renomear para `nexmind` nas configurações do GitHub (só você pode fazer). Enquanto isso, o conteúdo já segue a estrutura do monorepo nexmind. |
| T2 | O TypeScript 7 (compilador nativo) saiu há pouco. O NestJS depende de decorators e `emitDecoratorMetadata`. | Risco de incompatibilidade no build da API. | Validar na Etapa A. Se houver qualquer problema, fixar TypeScript 6.0.x em todo o workspace e registrar em TECH_STACK.md. Uma versão só para o monorepo inteiro. |
| T3 | O PROMPT pede OIDC com PKCE no cliente web, sem definir a biblioteca. Guardar tokens no JavaScript do navegador aumenta o risco em caso de XSS. | Segurança. | Padrão **BFF no Next.js**: o login PKCE é feito pelos route handlers do próprio Next.js (`openid-client`), os tokens ficam em cookie `httpOnly`/`Secure`/`SameSite=Lax` cifrado, e o navegador nunca vê o access token. Continua sendo cliente público com PKCE, como pede o PROMPT. |
| T4 | Drizzle ORM 1.0 está em release candidate; a versão estável é 0.45. | Mudanças de API na migração. | Usar a estável 0.45 agora e migrar quando a 1.0 for estável, em PR próprio. |
| T5 | Contraste da paleta: o turquesa #6EC1D1 tem 2,06:1 sobre branco e o celeste #6CB1DA tem 2,35:1. O WCAG 2.1 AA exige 3:1 para foco e elementos gráficos e 4,5:1 para texto. | Reprovação em acessibilidade se usados como foco ou texto. | Foco visível com anel duplo (#1E5470 por fora, #6EC1D1 por dentro). Celeste e turquesa só em áreas grandes, gráficos com rótulo e padrão, nunca como cor de texto sobre fundo claro. Detalhes em [BRAND.md](../brand/BRAND.md). |
| **T6 Decisão** | O turquesa da logo é #0CC2AC, que não está na paleta oficial (#6EC1D1 é o turquesa da interface). | Inconsistência visual. | Manter a logo original e criar o token `brand-mark` (#0CC2AC) usado só na marca. Alternativa: recolorir a logo para #6EC1D1 (exige aprovação do dono da marca). |
| T7 | O Painel NexMind precisa de visão agregada de vários órgãos, mas RLS bloqueia leitura sem tenant. | Painel sem dados ou tentação de usar superusuário. | Papel `nexmind_platform` sem `BYPASSRLS`, com políticas específicas só para tabelas SaaS e visões agregadas (contagens, uso), nunca dados de negócio. Acesso a dados de um órgão só com concessão de suporte. |
| T8 | MFA "opcional por tenant, obrigatório para administradores" em realm único: o Keycloak não tem MFA por órgão nativamente. | Requisito não atendido só com configuração padrão. | Fluxo de autenticação condicional no Keycloak: OTP obrigatório quando o usuário pertence ao grupo `mfa-required`. A API sincroniza esse grupo a partir de `tenant_settings` e dos perfis administrativos. Avaliar o recurso Organizations do Keycloak 26 na Etapa C. |
| T9 | UUID v7: o PostgreSQL 18 tem `uuidv7()` nativo; versões anteriores não. | Escolha de onde gerar a chave. | Usar PostgreSQL 18 e `DEFAULT uuidv7()`, com geração na aplicação como alternativa quando o id for necessário antes do insert. |
| T10 | Requisito de listagens em até 2 s com 100 mil contratos por órgão. | Desempenho. | Índices compostos começando por `tenant_id`, paginação por cursor (sem `OFFSET`), função de contexto `STABLE`, contagem total sob demanda. Teste de carga com dados sintéticos antes do fim da fase 03. |
| T11 | O daemon Docker não está ativo no ambiente onde esta análise foi feita. | Nada foi executado ainda. | Etapa A valida `pnpm dev:up` e health checks; o CI roda os testes de banco com Testcontainers. |

## 2. Jurídicos

> Nenhum item abaixo substitui parecer de advogado ou especialista em contratações públicas. O sistema deve permitir ajustar limites e prazos por configuração.

| # | Conflito | Solução proposta |
|---|---|---|
| J1 | Valores e prazos da Lei 14.133/2021 mudam (os limites de dispensa, por exemplo, são atualizados anualmente por decreto) e alguns variam por ente. | Nada fixado em código: parâmetros em `tenant_settings` com origem, vigência e marca `requires_local_validation`. Revisão por especialista antes do uso comercial. |
| J2 | Estatais seguem a Lei 13.303/2016, com regras e nomenclaturas diferentes. | Campo `tenants.legal_regime` desde a fase 01; regras de negócio consultam o regime antes de validar. |
| J3 | LGPD × transparência: dados de servidores (CPF, matrícula) e de empregados terceirizados aparecem em atos que podem ser publicados. | Mascaramento por padrão na transparência e na auditoria, base legal registrada por tabela em `LGPD.md`, revisão do encarregado (DPO) do órgão. |
| J4 | Assinatura eletrônica: a Lei 14.063/2020 define níveis (simples, avançada, qualificada) e cada ato pode exigir um nível. | Decidir na fase 05 com o jurídico qual nível cada documento exige; a fundação só guarda o hash dos arquivos. |
| J5 | Retenção de documentos e auditoria: depende da tabela de temporalidade de cada órgão. | Política de retenção parametrizável, com padrão conservador (não excluir) até o órgão definir. |
| J6 | Uso da referência de mercado (ContratosGov). | Inspiração apenas nas funções; nome, textos, telas e identidade visual são próprios da NexMind. |
| J7 | Hospedagem: alguns entes exigem dados em território nacional. | Recomendar provedor com região no Brasil e documentar a localização dos dados no contrato SaaS. |

## 3. Funcionais

| # | Conflito | Solução proposta |
|---|---|---|
| **F3 Decisão** | Os planos comerciais (nomes, limites, módulos, preços) não estão definidos. | Seed com três planos claramente fictícios para desenvolvimento; o Painel NexMind permite criar os reais depois. |
| **F4 Decisão** | O PROMPT cita fiscal setorial no contexto, mas não na lista de perfis. | Adicionar `sector_inspector` (Fiscal setorial) com as mesmas permissões do fiscal técnico, restritas às unidades do seu escopo. |
| F5 | O Jurídico emite parecer, não aprova o ato. | Na matriz, "A (parecer)" significa registrar parecer obrigatório antes da aprovação da autoridade, não substituí-la. |
| F6 | Fornecedores usarão o Portal (fase 09) e não são servidores do órgão. | Mesmo realm, cliente OIDC `portal` próprio, vínculo do tipo fornecedor (não `memberships` de servidor). Fronteira já prevista; nada implementado agora. |
| F7 | O escopo "somente contratos em que estou designado" depende das designações, que só existem na fase 03. | Na fase 01, perfis com escopo "D" ficam sem acesso a dados de contratos (não existem ainda); a regra entra junto com as designações. |
| **F8 Decisão** | Uma prefeitura pode ter secretarias e fundos com CNPJ próprio que contratam separadamente. | Tenant = entidade contratante com CNPJ próprio. Um usuário pode pertencer a vários tenants e alternar pelo seletor de órgão. Unidades sem CNPJ próprio são `organizational_units`. |
| F9 | Um administrador do órgão que também tenha perfil de aprovação concentra poder. | Regra `admin_vs_business` gera alerta (configurável para bloqueio) e aparece no relatório do controle interno. |

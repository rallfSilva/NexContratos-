# Acesso excepcional de suporte (fase 14, entrega 5)

A equipe NexMind não lê dados de negócio de um órgão. A única exceção é o acesso de suporte: pedido pela NexMind, aprovado pelo administrador do órgão, só de leitura, com prazo e registro de cada acesso. Não há módulo de chamados (decisão D2).

## Fluxo

1. **Pedido** (Painel NexMind, `/suporte`, permissão `platform:support:request`: superadmin e suporte). O suporte escolhe o órgão, escreve o motivo (o órgão vê o texto) e a duração, de 15 minutos a 4 horas. O pedido fica pendente por 24 horas. Os administradores do órgão recebem uma notificação (`core.notify_support_request`). Há no máximo um pedido ou acesso em vigor por pessoa e órgão. Órgão encerrado não recebe pedido.
2. **Decisão** (NexContratos, `/acessos-de-suporte`, permissão `core:support_access:approve`, dada ao perfil administrador do órgão). O administrador aprova ou recusa, com resposta opcional. Na aprovação, a janela passa a ser de agora até agora mais a duração pedida, calculada no banco.
3. **Uso**. O suporte entra no NexContratos com a própria conta da plataforma e escolhe o órgão na troca de órgão. Uma faixa avisa que o acesso é de suporte, só leitura, e até quando vale.
4. **Fim**. O acesso termina sozinho no prazo. O órgão pode revogar a qualquer momento, e o próprio suporte (ou um superadmin) pode encerrá-lo antes. A revogação vale na requisição seguinte.

## Regras de segurança

- **Contexto RLS do órgão**: o acesso não usa o papel `nexmind_platform` para ler dados. A API resolve a concessão (`core.resolve_support_access`, `SECURITY DEFINER`, só para o papel da aplicação) e abre a transação com o contexto do órgão e uma participação sentinela (`SUPPORT_MEMBERSHIP_ID`, o uuid nulo).
- **Só leitura**: o `TenancyGuard` devolve 423 `tenantReadOnly` para qualquer método que não seja GET, HEAD ou OPTIONS, inclusive rotas com `@AllowWhenReadOnly`.
- **Permissões**: todas as que terminam em `:read` nos módulos ativos do órgão, menos `core:user:read_sensitive` (CPF e dados pessoais) e `contracts:supplier_bank:read` (dados bancários).
- **Registro**: cada requisição grava `core.access_logs` com `event = 'support_access'`. Se o registro falhar, a requisição é recusada. Ações na trilha do órgão saem com `actor_type = 'support'`. Pedido, decisão e revogação vão para a trilha do órgão e, quando feitos pela NexMind, para a trilha da plataforma.
- **Pedido imutável**: o gatilho `core.support_access_guard` não deixa mudar órgão, pessoa, motivo nem duração, e só aceita as transições pendente → aprovado, recusado ou revogado e aprovado → revogado. Não há `DELETE`.
- **Coluna a coluna**: o papel da aplicação só pode alterar as colunas de decisão e revogação.
- O antigo campo `approved_by` (aprovação por superadmin) foi removido (migração 0044). Quem aprova é sempre o órgão.

## Testes

`apps/api/src/core/platform/platform-support.integration.test.ts`: pedido e validação, acesso negado sem aprovação, aprovação pelo administrador, leitura com faixa e registro, escrita recusada, revogação pelo órgão, expiração e imutabilidade, e encerramento pelo próprio suporte.

# ADR-001 — Monólito modular com fronteiras por produto

- **Status:** Proposto (Entrega 1, aguardando aprovação)

## Contexto

A suíte terá quatro produtos e um núcleo compartilhado, operados inicialmente por uma equipe pequena. Microsserviços desde o início trariam custo de infraestrutura, observabilidade distribuída e consistência eventual sem necessidade comprovada.

## Decisão

Uma API NestJS única (`apps/api`) organizada em `core/*` e `products/*`, mais um worker (`apps/worker`) para processamento assíncrono.

Regras de fronteira, verificadas no CI:

1. `core` nunca importa de `products`.
2. Um produto não importa outro; comunica-se por eventos (outbox) ou por serviços públicos do Core.
3. Cada módulo expõe apenas seu `*.module.ts` e serviços públicos; repositórios são privados ao módulo.
4. Cada produto tem schema PostgreSQL próprio; nenhum produto consulta tabelas de outro.

## Alternativas consideradas

- **Microsserviços por produto:** maior isolamento, mas custo operacional alto agora. Fica possível depois, porque as fronteiras já existem.
- **Uma API por produto no mesmo repositório:** duplicaria autenticação, tenancy e auditoria em cada uma.

## Consequências

Deploy único e simples; extração futura de um produto em serviço exige trocar chamadas internas por HTTP/fila, sem reescrever o domínio.

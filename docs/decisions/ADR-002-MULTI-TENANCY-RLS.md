# ADR-002 — Multi-tenancy por linha com Row-Level Security

- **Status:** Proposto (Entrega 1, aguardando aprovação)

## Contexto

Cada órgão contratante é um tenant. O mercado-alvo inclui centenas de municípios, muitos pequenos. O isolamento entre órgãos é requisito legal e comercial: um vazamento de dados entre prefeituras é inaceitável.

## Decisão

- Banco compartilhado, coluna `tenant_id` em toda tabela institucional.
- `ENABLE` + `FORCE ROW LEVEL SECURITY` em todas essas tabelas, política `tenant_id = core.current_tenant_id()` em `USING` e `WITH CHECK`.
- Aplicação conecta com o papel `nexmind_app`, sem `BYPASSRLS` e sem ser dono das tabelas.
- Contexto por transação: `SET LOCAL app.tenant_id` como primeira instrução de toda transação aberta pela API ou pelo worker. Sem contexto, nenhuma linha é visível.
- Chaves estrangeiras compostas `(tenant_id, id)` impedem relações entre órgãos.
- O tenant vem da membership validada do usuário autenticado, nunca de um campo enviado pelo frontend.

## Alternativas consideradas

- **Banco por tenant:** isolamento físico, mas migrações, backups e conexões multiplicados por centenas de órgãos.
- **Schema por tenant:** mesmo problema de migração em escala e catálogo do PostgreSQL inchado.
- **Filtro só na aplicação:** um `WHERE` esquecido vaza dados; RLS é a rede de proteção.

## Consequências

Isolamento garantido pelo banco e comprovado por seis testes obrigatórios (ver DATABASE_MODEL.md, seção 4). Exige disciplina de transação em todo acesso e um papel de plataforma separado para visões agregadas do Painel NexMind.

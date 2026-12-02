# Auditoria, logs de acesso, outbox e worker

> Implementado na Etapa D. Modelo em [DATABASE_MODEL.md](../database/DATABASE_MODEL.md); integrações em [INTEGRATIONS.md](../architecture/INTEGRATIONS.md).

## Trilha de auditoria com cadeia de hashes

- Gravada **na mesma transação** do ato (`AuditService.record(tx, ctx, entrada)`): se um falha, os dois falham.
- Sequência por órgão, `prev_hash` e `hash` são calculados por **gatilho no banco** (`0002_audit_chain_and_outbox.sql`). A aplicação não escolhe esses valores: o que ela enviar é ignorado. Um `pg_advisory_xact_lock` por órgão serializa a cadeia sem bloquear os outros órgãos.
- `hash(n) = SHA-256(prev_hash(n) || JSON canônico do evento n)`; `prev_hash(1) = SHA-256('nexmind:' || tenant_id)`.
- Somente inserção: `REVOKE UPDATE/DELETE/TRUNCATE` e gatilho que bloqueia até o dono.
- `GET /v1/audit/integrity` (`core:audit:verify`) chama `core.verify_audit_chain()`, recalcula tudo e aponta o **primeiro elo quebrado** e o motivo: conteúdo alterado, evento removido ou elo anterior que não confere. Os testes adulteram a trilha como superusuário e conferem a detecção.
- `GET /v1/audit` (`core:audit:read`) lista do mais novo para o mais antigo, com filtros e cursor.
- Atos que exigem motivo (`requiresReason` na matriz de permissões) recebem 422 sem o campo `reason` (mínimo de 10 caracteres), que fica na trilha junto de antes/depois, autor, IP, user agent e `correlationId`.

## Logs de acesso

`core.access_logs`: `login_failed` é gravado para token inválido, sem órgão (`tenant_id` nulo). Consulta por órgão em `GET /v1/access-logs` (`core:access_log:read`). Falha ao gravar o log nunca derruba a requisição.

## Outbox e worker

1. A API grava o evento em `core.outbox_events` na transação do fato (`OutboxService.publish`), com tipo `modulo.entidade.acao`.
2. O worker chama `core.claim_outbox_events(n)` (SECURITY DEFINER, `FOR UPDATE SKIP LOCKED`): é a **única** forma de ler eventos de todos os órgãos, e só devolve os pendentes. Vários workers não pegam o mesmo evento.
3. Cada evento vira um job BullMQ cujo `jobId` é o id do evento (republicação não duplica). Falha ao enfileirar incrementa tentativas e, ao esgotar, marca `failed`; os demais eventos do lote seguem.
4. Fila `notifications`: `core.notification.email_requested` envia e-mail por SMTP (Mailpit em desenvolvimento). Payload inválido é falha definitiva. Retentativas com backoff exponencial; falhas ficam retidas (dead letter).
5. Fila `integrations`: recebe os demais eventos; os consumidores reais (PNCP etc.) entram nas fases seguintes.

## Rotas desta etapa

| Rota                                        | Permissão                                     | O que faz                                                     |
| ------------------------------------------- | --------------------------------------------- | ------------------------------------------------------------- |
| `GET /v1/audit`, `/v1/audit/integrity`      | `core:audit:read` / `core:audit:verify`       | trilha e verificação da cadeia                                |
| `GET /v1/access-logs`                       | `core:access_log:read`                        | logs de acesso do órgão                                       |
| `GET /v1/settings`, `PUT /v1/settings/:key` | `core:settings:read` / `core:settings:update` | configurações (alteração exige motivo, audita e emite evento) |
| `GET /v1/notifications`                     | `core:notification:read`                      | notificações do próprio usuário                               |
| `POST /v1/notifications/email-test`         | `core:settings:update`                        | enfileira um e-mail de teste (chega no Mailpit)               |

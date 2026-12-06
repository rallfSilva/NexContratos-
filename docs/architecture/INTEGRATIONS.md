# Fronteiras de integração entre produtos NexMind

> **Status:** fronteiras definidas na fase 01; **nenhuma integração implementada agora**.

## 1. Princípios

1. **Mesmo órgão, mesmo login.** Todos os produtos usam o realm Keycloak `nexmind` e a tabela `core.tenants`. Um evento sempre carrega `tenant_id` e só é consumido no mesmo tenant.
2. **Padrão outbox.** O produto que origina o fato grava o evento em `core.outbox_events` na **mesma transação** do fato de negócio. O worker publica (fila BullMQ por tipo de evento) e marca como publicado. Consumidores são idempotentes (chave `event_id`).
3. **Contrato de evento versionado.** Cada evento tem `event_type`, `event_version` e payload validado por schema Zod em `packages/contracts/src/events/`. Mudança incompatível cria nova versão; a anterior é mantida até todos os consumidores migrarem.
4. **Nenhum produto lê tabelas de outro.** Leitura síncrona entre produtos só por serviço público do módulo (dentro do monólito) ou rota HTTP `/v1/<produto>/...` se um dia forem separados.

## 2. Envelope

```json
{
  "event_id": "0193b7a0-...-uuidv7",
  "event_type": "contracts.contract.signed",
  "event_version": 1,
  "tenant_id": "0193...",
  "occurred_at": "2026-12-01T18:20:00-03:00",
  "correlation_id": "c-...",
  "actor_user_id": "0193...",
  "payload": {}
}
```

## 3. Eventos previstos

| Evento                               | Origem       | Consumidores         | Payload principal                                                | Fase prevista   |
| ------------------------------------ | ------------ | -------------------- | ---------------------------------------------------------------- | --------------- |
| `planning.pca_item.approved`         | NexPlanGov   | GovBid, NexContratos | item do PCA, classificação, valor estimado, unidade requisitante | após NexPlanGov |
| `bidding.process.homologated`        | GovBid       | NexContratos         | processo, modalidade, fornecedores vencedores, itens e preços    | após GovBid     |
| `bidding.price_registration.created` | GovBid       | NexContratos         | ata, órgão gerenciador, participantes, itens                     | após GovBid     |
| `contracts.contract.signed`          | NexContratos | NexAlmox, NexPlanGov | contrato, fornecedor, itens, vigência, valor                     | 03              |
| `contracts.amendment.approved`       | NexContratos | NexAlmox             | contrato, tipo de alteração, novos saldos e vigência             | 04              |
| `contracts.commitment.issued`        | NexContratos | NexAlmox             | empenho, itens, valores                                          | 07              |
| `contracts.balance.changed`          | NexContratos | NexAlmox             | contrato, item, saldo anterior e novo                            | 07              |
| `warehouse.receipt.registered`       | NexAlmox     | NexContratos         | contrato, empenho, itens recebidos, nota fiscal                  | após NexAlmox   |

## 4. Integrações externas (fases futuras)

| Sistema                           | Uso                                                                                      | Fase                                                     |
| --------------------------------- | ---------------------------------------------------------------------------------------- | -------------------------------------------------------- |
| PNCP (API oficial)                | Publicação de contratos, termos, documentos, atas e notas fiscais; consulta e importação | **11, implementado** (ver [PNCP.md](../product/PNCP.md)) |
| Login gov.br                      | Federação de identidade no Keycloak                                                      | ADR-003, implementação a definir                         |
| ICP-Brasil                        | Assinatura com certificado digital                                                       | 05                                                       |
| EFD-Reinf                         | Retenções                                                                                | 08                                                       |
| SIAFI / sistemas contábeis locais | Empenhos e pagamentos                                                                    | a definir por cliente                                    |

## 5. PNCP (fase 11)

- **Quem fala com o PNCP**: o worker, para tudo que exige credencial (login, inclusão, retificação, exclusão, arquivos, teste de conexão e tabelas de domínio). A API só lê endpoints públicos (contratação, contratos publicados e API de Consultas) pelo `PncpPublicClient`.
- **Caminho de um envio**: a API grava a operação autorizada e um evento na caixa de saída (`contracts.pncp.operation_authorized`); o worker consome da fila `integrations`, confere o hash do conteúdo, envia e grava o resultado, as tentativas e o registro em `contracts.pncp_records`.
- **Tarefas periódicas**: tabelas de domínio às 6h30 e conferência dos envios incertos a cada 10 minutos (`PNCP_SCHEDULES_ENABLED`).
- **Limites próprios**: `PNCP_TIMEOUT_MS` e `PNCP_RATE_PER_SECOND`; concorrência 2 na fila.
- **Simulador**: `FakePncp`, usado em todos os testes.

# Relatório da fase 14: administração da plataforma

Data: 07/12/2026 · Repositório: `rallfSilva/NexContratos-` · Base: `reports/PROMPT_14_REVISADO.md` e `reports/PHASE_14_ANALYSIS.md` · PR #83

A fase 14 transforma o Painel NexMind no lugar onde a equipe cuida dos clientes: equipe com papéis e MFA, trilha própria, ciclo de vida do cliente, planos e assinaturas como espelho da contratação pública, limites aplicados de verdade, consumo, saúde ao vivo, aviso de manutenção e acesso de suporte aprovado pelo órgão. As fases 09, 13 e 15 não foram tocadas.

**Não há cobrança.** A venda é por pregão, dispensa, inexigibilidade ou adesão a ata. A assinatura guarda os dados da contratação, e notas fiscais e pagamentos são registrados à mão. Nada simula pagamento.

## Decisões

| Tema                     | Decisão                                                              |
| ------------------------ | -------------------------------------------------------------------- |
| D1: venda                | Contratação pública; sem gateway; NFs e pagamentos registrados à mão |
| D2: suporte              | Sem chamados; só acesso excepcional de suporte                       |
| D3: suspensão            | Órgão suspenso consulta e exporta, não grava (423)                   |
| D4: acesso de suporte    | Aprovado pelo administrador do órgão, só leitura, até 4 h            |
| D5: domínios             | Sem domínios por cliente                                             |
| D6: equipe               | Quatro papéis fixos, com MFA obrigatório                             |
| D7: indicadores          | Estado atual e consumo mensal, sem gráficos históricos               |
| D8: monitoramento        | Só o que é medido ao vivo; o resto aparece como "não monitorado"     |
| D9: configurações        | Só o aviso de manutenção                                             |
| D10: versões do plano    | Retrato dos termos na assinatura                                     |
| D11: situação do cliente | Implantação, avaliação, ativo, suspenso, encerrado                   |
| D12: preços              | Só superadmin e comercial                                            |

## Entregas

| Entrega | Commit           | Conteúdo                                                                                                                          |
| ------- | ---------------- | --------------------------------------------------------------------------------------------------------------------------------- |
| 0       | 12ed07f          | Trilha da plataforma com cadeia de hashes, quatro papéis, MFA, limite de requisições, equipe NexMind, telas de equipe e auditoria |
| 1       | eb92d14          | Cinco situações do cliente, suspenso só leitura, novo cliente com provisionamento completo, checklist de implantação calculado    |
| 2       | fc08d15          | Planos com termos, assinatura como espelho da contratação, aditivos, troca de plano, NFs e pagamentos, vigência e alertas         |
| 3       | 6688737          | Limites de usuários, armazenamento e teto da IA aplicados, avisos a 80% e 100%, tela "Plano e uso"                                |
| 4       | f86af62, 70b9381 | Consumo mensal, resumo com números reais, saúde ao vivo, aviso de manutenção, CSV                                                 |
| 5       | 2195e06          | Acesso de suporte: pedido, aprovação pelo órgão, só leitura no contexto RLS, faixa, registro, revogação                           |
| 6       | este             | Documentação e este relatório                                                                                                     |

## Migrações

`0038_platform_admin` · `0039_tenant_lifecycle` · `0040_subscription_contracts` · `0041_entitlements` · `0042_platform_operations` · `0043_support_access` · `0044_support_access_drop_platform_approval`.

## Segurança

- RLS e RBAC não foram afrouxados. Funções `SECURITY DEFINER` novas são concedidas só ao papel que precisa delas.
- O papel da aplicação perdeu o `UPDATE` em `core.tenants`.
- A trilha da plataforma, os eventos de assinatura e os pedidos de suporte são só de inserção ou têm transições fixas por gatilho.
- O suporte lê dados pelo contexto RLS do órgão, com aprovação, nunca pelo papel de plataforma. Dados pessoais sensíveis e bancários ficam de fora.
- Suspender ou encerrar nunca apaga dados.
- Nenhuma credencial foi adicionada ao repositório.

## Testes

| Pacote               | Resultado    | Novos na fase                                                                                                                                         |
| -------------------- | ------------ | ----------------------------------------------------------------------------------------------------------------------------------------------------- |
| `apps/api`           | 521 passaram | 58 (`platform-team`, `platform-tenants`, `platform-subscriptions`, `plan-limits`, `platform-operations`, `platform-support` e 1 unitário de arquivos) |
| `packages/database`  | 152 passaram | teste de RLS do cliente suspenso ajustado                                                                                                             |
| `apps/worker`        | 97 passaram  | 2 (avisos de limite)                                                                                                                                  |
| `packages/contracts` | 5 passaram   |                                                                                                                                                       |

`lint` (12 de 12), `typecheck`, `format:check` e `db:check-drift` estão ok.

## Cortado ou fora da fase

- Tela de feature flags globais: nenhum código lê `core.feature_flags`.
- Cobrança, boleto, emissão fiscal, chamados, domínios por cliente, retenção e eliminação de dados.
- Monitoramento de CPU, memória, latência por rota, 5xx, processo do worker e entrega de e-mail: aparecem como "não monitorado".
- Cache dos limites em Redis: a regra é lida do banco na transação.

## Pendente de verificação

- A claim `amr` do Keycloak 26.4 não foi testada contra um Keycloak real. Antes de ligar em produção, confira se o token do painel traz `"amr": ["pwd","otp"]`. Se não trouxer, `PLATFORM_MFA_REQUIRED=false` libera o acesso enquanto o realm é ajustado.
- As telas novas do painel não têm E2E, porque o superadmin precisa de TOTP. Elas foram conferidas por typecheck e lint, não no navegador.
- Em uma rodada, `apps/worker/pr-alerts.test.ts` acusou um erro de encerramento de conexão no teardown. Ele passa sozinho e não tem relação com a fase.

Documentação: `docs/product/PLATFORM_ADMIN.md`, `docs/security/SUPPORT_ACCESS.md`, `docs/security/PERMISSIONS_MATRIX.md` (seção 5) e `docs/security/MULTI_TENANCY.md`.

# Painel NexMind: administração da plataforma (fase 14)

O Painel NexMind (`apps/admin`) é onde a equipe NexMind cuida dos clientes. Ele usa outro cliente OIDC (`admin`), a tabela `core.platform_users`, as rotas `/v1/platform/*` e o papel de banco `nexmind_platform`. Nenhum perfil de órgão chega a essas rotas.

## Decisões

| Tema                     | Decisão                                                                                                                                                                                          |
| ------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| D1: venda                | Contratação pública (pregão, dispensa, inexigibilidade, adesão a ata). Sem cobrança nem gateway: a assinatura guarda os dados da contratação, e notas fiscais e pagamentos são registrados à mão |
| D2: suporte              | Sem módulo de chamados; só acesso excepcional de suporte                                                                                                                                         |
| D3: suspensão            | Órgão suspenso consulta e exporta, mas não grava                                                                                                                                                 |
| D4: acesso de suporte    | Aprovado pelo administrador do órgão, só leitura, até 4 horas                                                                                                                                    |
| D5: domínios             | Sem domínios ou subdomínios por cliente                                                                                                                                                          |
| D6: equipe               | Quatro papéis fixos: superadmin, operação, comercial, suporte                                                                                                                                    |
| D7: indicadores          | Estado atual e consumo mensal, sem gráficos históricos                                                                                                                                           |
| D8: monitoramento        | Só o que é medido ao vivo; o resto aparece como "não monitorado"                                                                                                                                 |
| D9: configurações        | Só o aviso de manutenção; segredos, e-mail e marca seguem no ambiente                                                                                                                            |
| D10: versões do plano    | Retrato dos termos na assinatura, em vez de tabela de versões                                                                                                                                    |
| D11: situação do cliente | Implantação, avaliação, ativo, suspenso, encerrado                                                                                                                                               |
| D12: preços              | Visíveis só para superadmin e comercial (`platform:prices:read`)                                                                                                                                 |

## Telas

| Tela                                   | Rota               | Permissão                                                                      |
| -------------------------------------- | ------------------ | ------------------------------------------------------------------------------ |
| Resumo                                 | `/`                | `platform:tenants:read`                                                        |
| Clientes, novo cliente, detalhe        | `/clientes`        | `platform:tenants:read`; alterar exige `platform:tenants:manage` ou `:suspend` |
| Assinatura, contratação, aditivos, NFs | detalhe do cliente | `platform:subscriptions:manage`                                                |
| Planos e módulos                       | `/planos`          | leitura `platform:tenants:read`; alterar `platform:plans:manage`               |
| Integração PNCP                        | `/integracoes`     | `platform:tenants:read`                                                        |
| NexMind AI                             | `/nexmind-ai`      | `platform:usage:read`                                                          |
| Equipe NexMind                         | `/equipe`          | `platform:team:manage`                                                         |
| Acesso de suporte                      | `/suporte`         | `platform:support:request`                                                     |
| Saúde                                  | `/saude`           | `platform:health:read`                                                         |
| Auditoria                              | `/auditoria`       | `platform:audit:read`                                                          |
| Configurações                          | `/configuracoes`   | `platform:settings:manage`                                                     |

No NexContratos, a fase acrescentou "Plano e uso" (`/plano-e-uso`), "Acessos de suporte" (`/acessos-de-suporte`) e as faixas de manutenção, de órgão suspenso e de acesso de suporte.

## Regras

- Toda alteração exige motivo e vai para `core.platform_audit_logs` (cadeia de hashes, só inserção). Quando afeta um órgão, entra também na trilha do órgão com `actor_type = 'platform'`.
- MFA obrigatório para a equipe (claim `amr` com `otp`), configurável por `PLATFORM_MFA_REQUIRED`.
- Suspender ou encerrar nunca apaga dados do órgão.
- Limites (usuários, armazenamento, teto mensal da IA) valem a partir dos termos da assinatura ou de uma exceção por cliente. Atingir o limite recusa só o item novo (409 `limitReached`), nunca esconde ou bloqueia consulta. Avisos a 80% e 100% vão ao administrador do órgão.
- A vigência vencida sem aditivo deixa a assinatura "em regularização", sem suspender o órgão. Suspender é sempre uma decisão da equipe.
- Exportações em CSV (separador `;`, com BOM) de clientes, assinaturas e consumo. Sem `platform:prices:read`, os valores saem como "restrito".

## Fora da fase

Cobrança, boleto, emissão fiscal, chamados, domínios por cliente, feature flags globais (nenhum código lê `core.feature_flags`), retenção e eliminação de dados, e monitoramento de CPU, memória, latência por rota, 5xx, processo do worker e entrega de e-mail.

Ver também `docs/security/SUPPORT_ACCESS.md`, `docs/security/PERMISSIONS_MATRIX.md` (seção 5) e `docs/security/MULTI_TENANCY.md` (situação do cliente).

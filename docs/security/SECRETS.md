# Segredos

Nenhum segredo vai para o repositório, para os logs ou para o navegador. Em desenvolvimento ficam no `.env` (modelo em `.env.example`); em produção, no cofre de segredos do ambiente, injetados como variáveis.

## Inventário

| Variável                                                         | Quem usa               | Observação                                                                                       |
| ---------------------------------------------------------------- | ---------------------- | ------------------------------------------------------------------------------------------------ |
| `POSTGRES_SUPERUSER_PASSWORD`, `DB_*_PASSWORD`, `DATABASE_*_URL` | API, worker, migrações | Um papel por finalidade (`nexmind_app`, `nexmind_platform`, `nexmind_owner`, `nexmind_readonly`) |
| `KEYCLOAK_ADMIN_PASSWORD`, `KEYCLOAK_DB_PASSWORD`                | Keycloak               | Só na infraestrutura                                                                             |
| `KEYCLOAK_ADMIN_CLIENT_SECRET`                                   | API                    | Conta de serviço para convites                                                                   |
| `DATA_ENCRYPTION_KEY`, `DATA_ENCRYPTION_PREVIOUS_KEYS`           | API, worker            | Cifra CPF e dados bancários (ver abaixo)                                                         |
| `S3_ACCESS_KEY`, `S3_SECRET_KEY`                                 | API, worker            | Armazenamento de arquivos                                                                        |
| `PNCP_TREINAMENTO_LOGIN`, `PNCP_TREINAMENTO_PASSWORD`            | **só worker**          | Credencial da plataforma no PNCP, ambiente de treinamento                                        |
| `PNCP_PRODUCAO_LOGIN`, `PNCP_PRODUCAO_PASSWORD`                  | **só worker**          | Credencial da plataforma no PNCP, produção                                                       |

## Chave de dados (`DATA_ENCRYPTION_*`)

- Gere com `openssl rand -base64 32`.
- `DATA_ENCRYPTION_KEY_ID` vai junto do valor cifrado. Para girar a chave: a nova vira `DATA_ENCRYPTION_KEY` com um id novo, e a antiga passa para `DATA_ENCRYPTION_PREVIOUS_KEYS` (`id:base64,id:base64`), usada só para ler. Depois de recifrar os dados, a antiga pode sair.
- `DATA_ENCRYPTION_INDEX_KEY_ID` fixa a chave do índice cego de CPF, para a busca continuar funcionando durante a rotação.

## Credencial do PNCP

- É da **plataforma NexMind**, credenciada no Ministério da Gestão; os órgãos não têm credencial própria no sistema.
- Só o worker recebe as variáveis. A API não as tem e não chama endpoints autenticados do PNCP; as consultas públicas não exigem credencial.
- O token de acesso fica em memória no worker e é renovado antes de vencer (cerca de 1 hora). Não é gravado em banco nem em log.
- Sem as variáveis, a integração funciona até a autorização; o envio e o teste de conexão terminam como "pendente de credencial".
- Para trocar a senha: atualize o cofre e reinicie o worker.

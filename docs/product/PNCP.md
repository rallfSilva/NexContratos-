# Integração PNCP (fase 11)

A integração publica no Portal Nacional de Contratações Públicas (PNCP) o que nasce na **gestão de contratos** e consulta o que já está publicado. Contratações (editais), PCA e outros conectores ficam fora por decisão do produto.

Base: Manual de Integração do PNCP, versão 2.6. Os pontos ainda não conferidos contra o PNCP real estão na seção 8.

## 1. O que o sistema faz

| Registro no PNCP                           | Origem no NexContratos                                 | Operações                   |
| ------------------------------------------ | ------------------------------------------------------ | --------------------------- |
| Contrato                                   | Contrato com o documento `contrato_assinado`           | incluir, retificar, excluir |
| Termo de contrato (aditivo, apostilamento) | Instrumento de alteração formalizado                   | incluir, retificar, excluir |
| Documento do contrato ou do termo          | Documento vigente do contrato (PDF, até 30 MB)         | incluir, excluir            |
| Ata de registro de preços                  | Ata gerenciada pelo órgão, com a contratação informada | incluir, retificar, excluir |
| Instrumento de cobrança                    | Nota fiscal registrada no contrato                     | incluir, retificar, excluir |

Também faz **consulta e importação**: por contratação (CNPJ, ano, sequencial) ou pelas publicações de uma entidade num período. Cada contrato encontrado aparece como já vinculado, correspondente a um contrato local ou novo; o correspondente é vinculado e o novo entra como **rascunho**, com o fornecedor cadastrado se faltar. Os dados são relidos no PNCP no momento da importação; do navegador só vem o número de controle.

Empenho e termo de rescisão não são publicados nesta fase.

## 2. Credencial e autorizações

- O PNCP credencia **plataformas**, não órgãos. A NexMind usa **uma credencial por ambiente** (treinamento e produção), guardada só nas variáveis de ambiente do worker (`PNCP_*`, ver [SECRETS.md](../security/SECRETS.md)). A API e o navegador nunca a veem.
- Cada entidade (CNPJ) do cliente precisa **autorizar a NexMind** a publicar em seu nome, por cláusula do contrato de serviço ou termo próprio. A autorização é registrada em **Integração PNCP › Autorizações das entidades** e confirmada pelo teste de conexão (o PNCP precisa listar o CNPJ entre os entes da plataforma).
- Sem credencial, o teste de conexão e os envios terminam como **pendente de credencial**. Nada mais muda: basta preencher as variáveis e reiniciar o worker.

## 3. Ambientes e liberação de produção

1. O cliente começa em **treinamento**.
2. A equipe faz os testes no treinamento (publicar, retificar e excluir contrato, termo, documento, ata e nota).
3. Com um teste de conexão completo em treinamento, a NexMind registra a evidência e **libera produção** no Painel NexMind (`/integracoes`, só superadmin e suporte). O gatilho `core.integration_production_guard` impede que o próprio órgão faça isso.
4. O administrador do órgão troca o ambiente para produção em **Integração PNCP › Conexão**.

A liberação pode ser retirada no mesmo painel; o cliente volta para treinamento.

## 4. Fluxo de publicação

1. **Preparar** (setor de contratos, `contracts:pncp:prepare`): na página **PNCP** do contrato, ou na ata. O sistema monta o conteúdo a partir do cadastro e lista as pendências. Nada é enviado.
2. **Revalidar** depois de corrigir o cadastro.
3. **Autorizar** (`contracts:pncp:authorize`): a pessoa confere o conteúdo exibido e autoriza. A autorização vale para aquele conteúdo (hash); se o cadastro mudou, o conteúdo é remontado e pede nova autorização. Em produção, com a segregação ligada, **quem preparou não autoriza** (regra `pncp_prepare_vs_authorize`).
4. **Envio** pelo worker. Resultados: publicada, rejeitada (erro do PNCP, com a mensagem), falha (pode tentar de novo) ou **incerta**.
5. **Incerta** é quando a resposta se perdeu depois do envio. O PNCP não tem chave de idempotência, então o worker não reenvia: ele procura o registro nas listas do PNCP a cada 10 minutos e promove a publicada quando encontra. Se não houver como conferir, alguém confere no portal e encerra a operação registrando o que viu.

Ao publicar, o contrato recebe número de controle, endereço e data de publicação. Para termos, a data de publicação do instrumento é preenchida, o que encerra o alerta do art. 94.

Retificação e exclusão exigem justificativa (de 10 a 255 caracteres), que vai ao PNCP. Exclusão exige `contracts:pncp:delete`.

## 5. Correspondências

Os códigos do PNCP (tipo de contrato, categoria, tipo de documento, tipo de instrumento de cobrança etc.) são baixados todo dia às 6h30 e podem ser atualizados na hora. Em **Integração PNCP › Correspondências** o órgão liga cada valor local ao código do PNCP. Sem correspondência, a preparação mostra a pendência.

## 6. Telas

| Tela                   | Rota                                | Permissão                                       |
| ---------------------- | ----------------------------------- | ----------------------------------------------- |
| Integração PNCP        | `/integracoes/pncp`                 | `contracts:pncp:read` (configurar: `configure`) |
| Consulta ao PNCP       | `/integracoes/pncp/consulta`        | `contracts:pncp:consult` (importar: `import`)   |
| Central de publicações | `/integracoes/pncp/publicacoes`     | `contracts:pncp:read`                           |
| Operação               | `/integracoes/pncp/publicacoes/:id` | `contracts:pncp:read`                           |
| PNCP do contrato       | `/contratos/:id/pncp`               | `contracts:pncp:read`                           |
| Painel NexMind         | `/integracoes` (apps/admin)         | superadmin ou suporte                           |

Todas exigem o módulo `contracts.pncp` no plano.

## 7. Testes

Os testes usam o simulador `FakePncp` (`packages/shared/src/pncp/fake.ts`), nunca o PNCP real. Cobertura: cliente e parsers, montagem dos conteúdos, teste de conexão (sete cenários), configuração, consulta e importação, preparação e autorização, envio, arquivo, incerteza e reconciliação.

## 8. A conferir no treinamento

Itens montados pelo manual que precisam de confirmação com a credencial:

- O endereço da tabela de tipos de instrumento de cobrança (`/v1/tipos-instrumentos-cobranca`).
- Inclusão do contrato em JSON e envio do arquivo depois, em `/arquivos` (o manual também admite multipart).
- O preenchimento de `partesEnvolvidas` na ata.
- Os campos do termo de contrato (qualificações, valores e prazos acrescidos).
- Os textos e limites exatos das mensagens de erro do PNCP.

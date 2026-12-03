# Relatório da fase 05: gestão e fiscalização da execução contratual

Data: 03/12/2026 · Repositório: `rallfSilva/NexContratos-` · Lei 14.133/2021 (art. 117)

A fase 05 leva para o sistema a rotina de quem acompanha a execução do contrato:

- plano de fiscalização com versões aprovadas pelo gestor e cronograma de inspeções;
- roteiros (checklists) do órgão, com versões publicadas imutáveis e cinco modelos padrão;
- inspeções agendadas, iniciadas e concluídas em campo, com o roteiro respondido no celular;
- evidências (fotos e documentos) com os dois hashes, retirada de localização sem consentimento e antivírus no worker;
- ocorrências do art. 117 com texto original imutável, providências com responsável e prazo, e comunicações à contratada que só saem com aprovação do gestor;
- medição preparatória, registrada pelo fiscal e atestada pelo gestor, sem mexer no saldo do contrato;
- relatórios em PDF gerados no servidor, com código de verificação e hash, e brasão do órgão no timbre;
- alertas diários (inspeções, providências, prazos de resposta) e aviso imediato de ocorrência crítica.

Quem escreve precisa da permissão **e** de designação vigente no contrato. Tudo passa pelo RLS forçado, grava auditoria na mesma transação e os registros principais entram na linha do tempo do contrato.

## Decisões tomadas no início da fase

| Tema                | Decisão                                                                                                                         |
| ------------------- | ------------------------------------------------------------------------------------------------------------------------------- |
| Modo offline        | Fora desta fase. A tela de campo funciona no celular com conexão; o registro em campo usa `Idempotency-Key` para reenvio seguro |
| Antivírus           | ClamAV (clamd) no worker; o arquivo fica pendente até a varredura e o download responde 409 enquanto isso                       |
| PDF                 | HTML montado no worker e impresso no Chromium sem rede e sem JavaScript                                                         |
| Localização da foto | Retirada do arquivo, a menos que a pessoa autorize; o sistema guarda o hash do arquivo recebido e o do arquivo guardado         |

## O que foi entregue

| Entrega | PR  | Conteúdo                                                                                                                                                          |
| ------- | --- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 1       | #27 | Migração `0009_inspection`: 20 tabelas, histórico por gatilho somente de inserção, numeração, chaves de idempotência, 15 permissões e 5 roteiros padrão por órgão |
| 2       | #28 | API de planos (versões, aprovação com segregação, cronograma) e de roteiros; acesso por designação; `IdempotencyService`                                          |
| 3a      | #29 | API de inspeções, respostas do roteiro e calendário                                                                                                               |
| 3b      | #30 | Evidências, formatos pelo conteúdo (sem macros), metadados de foto e antivírus no worker                                                                          |
| 4a      | #31 | API de ocorrências, providências e comunicações                                                                                                                   |
| 4b      | #32 | Medição preparatória, evidências em todos os registros e alertas da fiscalização no worker                                                                        |
| 5       | #33 | Relatórios em PDF (fila `reports`), verificação por código e brasão do órgão                                                                                      |
| 6a      | #34 | Telas: central da fiscalização, lista e calendário de inspeções, agendamento e modo campo no celular                                                              |
| 6b      | #35 | Telas de planos de fiscalização e de roteiros                                                                                                                     |
| 7a      | #36 | Telas de ocorrências, providências e comunicações; componentes comuns de evidências                                                                               |
| 7b      | —   | Telas de medição com ateste do gestor                                                                                                                             |
| 7c      | —   | Telas de relatórios (emissão, acompanhamento, download e verificação), brasão em Configurações, proteção da chave do brasão e este relatório                      |

## Funcionalidades por item do PROMPT 05

| Item                    | Como ficou                                                                                                                                                                                                                        |
| ----------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Plano de fiscalização   | Versões com motivo a partir da 2ª; quem envia não aprova; aprovar substitui a vigente, cancela as inspeções ainda agendadas do cronograma anterior e agenda as próximas (até 12)                                                  |
| Roteiros                | Do órgão, por tipo de objeto; versão publicada não muda; nova versão copia a publicada; perguntas de conformidade, sim/não, número com unidade e texto; evidência obrigatória em não conformidade quando a pergunta pede          |
| Inspeções               | Numeradas por contrato e ano; reagendar e cancelar com motivo; concluir exige resultado e todas as obrigatórias respondidas; concluída não muda; calendário mensal e lista com "minhas" e "atrasadas"                             |
| Modo campo              | Tela responsiva para celular: iniciar, responder o roteiro, tirar foto pela câmera, concluir. Sem modo offline                                                                                                                    |
| Evidências              | PDF, imagens (PNG, JPEG, WebP, HEIC) e planilhas/textos de escritório sem macros, até 25 MB; dois hashes; localização só com consentimento; antivírus; download auditado; cancelamento com motivo                                 |
| Ocorrências             | Tipo, categoria, gravidade, local, item do contrato, inspeção e pergunta de origem; descrição imutável (correção é nova ocorrência ligada); gravidade muda com justificativa; encerrar, cancelar e reabrir pelo gestor com motivo |
| Providências            | De ocorrência ou de inspeção; responsável interno ou externo; prazo e prioridade; prorrogar, concluir, cancelar e reabrir com justificativa                                                                                       |
| Comunicações            | Rascunho, aprovação do gestor (nunca quem enviou para aprovação), envio pelo sistema ou por ofício/protocolo, recebimento e resposta; prazo de resposta em dias corridos no fuso de São Paulo                                     |
| Medição preparatória    | Itens com quantidade informada, aceita e recusada; aviso quando o aceito passa do contratado; registrar com manifestação técnica; atestar ou devolver com manifestação; quem registra não atesta; não altera o executado          |
| Relatórios              | Inspeção, ocorrência, providências, fotográfico e consolidado; código `XXXX-XXXX-XXXX-XXXX`; SHA-256; nova emissão vira nova versão; o PDF declara que não tem assinatura digital                                                 |
| Alertas                 | Inspeção de hoje ou amanhã, inspeção atrasada, providência a vencer ou vencida, prazo de resposta esgotado; ocorrência crítica avisa na hora os designados                                                                        |
| Central da fiscalização | Minhas inspeções, atrasadas, em andamento, ocorrências abertas, providências vencidas e respostas com prazo esgotado, cada uma levando à lista filtrada                                                                           |

## Telas (contratos-web)

| Rota                                                           | O que faz                                                                     |
| -------------------------------------------------------------- | ----------------------------------------------------------------------------- |
| `/fiscalizacao`                                                | Central com indicadores e próximas inspeções                                  |
| `/fiscalizacao/inspecoes` (lista e `?visao=calendario`)        | Lista com filtros e calendário mensal                                         |
| `/fiscalizacao/inspecoes/nova`, `/fiscalizacao/inspecoes/[id]` | Agendar; detalhe com roteiro, evidências, ocorrências, relatórios e histórico |
| `/fiscalizacao/planos[/novo,/[id],/[id]/versao]`               | Planos, versões, envio e aprovação                                            |
| `/fiscalizacao/roteiros[/[id]]`                                | Roteiros, editor de perguntas e publicação                                    |
| `/fiscalizacao/ocorrencias[/nova,/[id]]`                       | Ocorrências com andamento, providências, comunicações e evidências            |
| `/fiscalizacao/providencias[/[id]]`                            | Providências com prazo, conclusão e evidências                                |
| `/fiscalizacao/comunicacoes[/nova,/[id]]`                      | Comunicações com aprovação, envio, recebimento e resposta                     |
| `/fiscalizacao/medicoes[/nova,/[id],/[id]/editar]`             | Medições com itens, registro e ateste                                         |
| `/fiscalizacao/relatorios[/novo,/[id],/verificar]`             | Emissão, acompanhamento, download do PDF e verificação de código              |
| `/configuracoes`                                               | Brasão do órgão (envio com motivo, prévia e remoção)                          |

Downloads (evidências, PDF e brasão) passam por rotas do próprio Next que repassam o fluxo da API, sem expor o token ao navegador.

## Testes e resultados

| Suíte                                                          | Resultado                                                                                |
| -------------------------------------------------------------- | ---------------------------------------------------------------------------------------- |
| Banco (`packages/database`)                                    | 79 testes, todos passando                                                                |
| API (`apps/api`)                                               | 241 testes, todos passando                                                               |
| Worker (`apps/worker`)                                         | 32 testes, todos passando (inclui PDF A4 real no Chromium com recurso externo bloqueado) |
| E2E (`apps/contratos-web`, Playwright contra a pilha completa) | 37 testes, todos passando, sendo 15 da fiscalização                                      |
| Lint e typecheck do monorepo                                   | Sem erro                                                                                 |

Os E2E da fiscalização cobrem: agendamento, início, roteiro e foto no celular; calendário; plano enviado pelo fiscal e aprovado pelo gestor; roteiro criado e publicado; ocorrência com andamento e providência; comunicação redigida pelo fiscal, aprovada pelo gestor e enviada; medição com validação, edição, registro e ateste; relatório consolidado gerado, baixado (`%PDF-`) e conferido pelo código; e isolamento entre fiscais de contratos diferentes em cada tipo de registro.

## Evidências do isolamento

- As 20 tabelas novas têm `tenant_id`, RLS forçado e chaves estrangeiras compostas `(tenant_id, id)`.
- Visibilidade por contrato: quem só vê os contratos em que está designado recebe 404 em inspeção, ocorrência, providência, comunicação, medição, evidência e relatório de outro contrato. Os E2E confirmam isso na tela e no download do PDF.
- Entre órgãos: os testes de integração de cada entrega pedem os registros com usuários de outro órgão e recebem 404 ou listas vazias, inclusive na verificação de código de relatório.
- O worker abre o contexto do órgão para gerar cada relatório e cada alerta.

## Problemas encontrados e como foram resolvidos

1. **Chave do brasão pela configuração genérica:** `PUT /v1/settings/identidade.brasao` aceitava qualquer valor, e o brasão é servido a qualquer pessoa do órgão. Alguém com permissão de configuração poderia apontá-lo para outro arquivo (uma evidência de contrato restrito) e expô-lo. A via genérica passou a recusar a chave (409), a tela de Configurações deixou de listá-la e há teste de integração.
2. **Função passada para componente de cliente:** diálogos com campos em função de renderização precisam ficar em arquivos `'use client'`; as telas de servidor só os importam.
3. **Medição sem itens em teste rápido:** o editor de itens só guarda o que foi digitado depois de hidratado; o E2E espera a página assentar antes de preencher.
4. **Servidor de desenvolvimento desatualizado:** exportações novas em `lib/inspection-ui.ts` não eram vistas pelo Turbopack até reiniciar; não afeta o build.

## Pendências e limites conhecidos

1. **Limpeza de `idempotency_keys`:** as chaves valem 24 h, mas ainda não há rotina que apague as vencidas. A tabela cresce devagar; uma tarefa diária no worker resolve.
2. **Perfil financeiro sem leitura da fiscalização:** o perfil `finance` não recebe `contracts:inspection:read`, então não vê medições atestadas. Entra com o módulo de liquidação, que é quem vai consumir a medição.
3. **HEIC:** sem consentimento de localização, fotos HEIC são recusadas, porque o sistema ainda não retira metadados desse formato. Elas também aparecem só na lista dos relatórios, sem imagem.
4. **Modo offline:** fora desta fase, como decidido.
5. **E2E do brasão:** o administrador do ambiente de desenvolvimento exige MFA, o que impede o login automatizado; o envio, a validação e a proteção da chave estão cobertos nos testes de integração da API.
6. **Assinatura digital:** os relatórios não são assinados; a autenticidade é conferida pelo código dentro do órgão.

## Critérios de aceite

| Critério                                                      | Situação                                                                        |
| ------------------------------------------------------------- | ------------------------------------------------------------------------------- |
| Plano de fiscalização com aprovação e cronograma              | Atendido                                                                        |
| Roteiros versionados e inspeções com roteiro aplicado         | Atendido                                                                        |
| Registro em campo no celular com evidências                   | Atendido (sem offline)                                                          |
| Evidências íntegras, sem localização indevida e com antivírus | Atendido                                                                        |
| Ocorrências, providências e comunicações com rastreabilidade  | Atendido (texto original imutável, motivos obrigatórios, histórico por gatilho) |
| Comunicação só sai com aprovação do gestor                    | Atendido (segregação `request_vs_approve`)                                      |
| Medição com ateste e segregação de funções                    | Atendido (`measurement_register_vs_attest`)                                     |
| Relatórios em PDF com verificação                             | Atendido                                                                        |
| Alertas da fiscalização                                       | Atendido                                                                        |
| Permissões no backend, designação e isolamento por testes     | Atendido                                                                        |
| Testes e build                                                | Atendido (seção de testes)                                                      |

## Próximo passo sugerido

Fase 06, conforme o planejamento: não iniciada nesta fase.

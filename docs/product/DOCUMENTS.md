# Gestão documental (fase 10)

## Modelo

Os cadastros de documento de cada módulo continuam donos do arquivo e das regras de negócio:

| Origem (`source`) | Cadastro                                 | Regras que ficam no módulo                                 |
| ----------------- | ---------------------------------------- | ---------------------------------------------------------- |
| `contrato`        | `contracts.contract_documents`           | Tipos, estágio (minuta a publicado), vínculo à alteração   |
| `fornecedor`      | `contracts.supplier_documents`           | Certidões com validade e alerta próprio                    |
| `ata`             | `contracts.price_registration_documents` | Tipos, estágio, publicação, vínculo ao procedimento        |
| `evidencia`       | `contracts.inspection_evidences`         | Hashes, EXIF e LGPD, cancelamento só com a inspeção aberta |
| `avulso`          | `contracts.general_documents`            | Documentos que não pertencem a um módulo                   |

O arquivo fica sempre em `core.files` (ver `docs/security/FILES.md`).

`contracts.document_index` tem **uma linha por versão** de qualquer cadastro, mantida pelos gatilhos dos
cadastros de origem na mesma transação. As versões de um mesmo documento lógico compartilham `chain_id`
(o id da primeira versão) e o protocolo `DOC-AAAA-NNNNNN`. Indicadores contam documentos lógicos:
linhas com `is_current`.

- **Dados de origem** (título, tipo, número, datas, validade, versão, situação, arquivo, contrato,
  fornecedor, ata, inspeção, unidade): só mudam pelo cadastro de origem. O gatilho
  `document_index_guard` recusa a alteração direta.
- **Dados transversais** (categoria, competência, etiquetas, nível de acesso, situação da análise,
  analista, ciclo de vida, texto extraído): mudam pela aplicação. Na substituição, a versão nova
  herda esses dados, menos a análise, que volta a "não submetido".
- `document_links` liga o documento lógico a outras entidades sem copiar o arquivo.
- `document_access_grants` concede acesso a documento restrito ou sigiloso a uma pessoa, um perfil ou
  uma unidade.
- `document_categories` (24 padrão por órgão, editáveis) e `document_kind_categories`
  (tipo de cada cadastro → categoria). Os prazos de guarda começam vazios: dependem da tabela de
  temporalidade aprovada pelo órgão.

## Três eixos que não se misturam

| Eixo          | Valores                                                                                          | Onde      |
| ------------- | ------------------------------------------------------------------------------------------------ | --------- |
| Análise       | não submetido, pendente, em análise, aprovado, aprovado com ressalvas, rejeitado, complementação | gravado   |
| Validade      | sem validade, válido, a vencer, vencido                                                          | calculado |
| Ciclo de vida | ativo, arquivado, em retenção, destinação proposta                                               | gravado   |

## Nível de acesso

- **Interno**: quem tem `contracts:document:read` e o acesso do módulo de origem.
- **Restrito**: só quem tem `contracts:document:restricted` ou concessão em `document_access_grants`.
- **Sigiloso**: exige fundamentação (`access_basis`) e só concessão nominal.

O RLS isola órgãos. O nível de acesso é aplicado na API e vale para listas, busca, trechos, painéis e
relatórios.

## Pesquisa

`search_vector` (tsvector na configuração `core.portuguese_unaccent`: português, sem acentos na indexação e na consulta) com pesos: protocolo,
título e número (A); descrição e etiquetas (B); texto extraído (C, até 200 mil caracteres).

## Calendário institucional

`core.is_business_day`, `core.next_business_day`, `core.deadline_on` e `core.business_days_between`
contam prazos com fim de semana, feriados nacionais fixos (`core.is_national_holiday`) e os dias
cadastrados pelo órgão em `core.holidays` (estadual, municipal, ponto facultativo, sem expediente),
opcionalmente só para uma entidade. A contagem exclui o dia do começo e inclui o do vencimento; se o
vencimento cair em dia sem expediente, passa para o primeiro dia útil seguinte (Lei 14.133, art. 183;
Lei 9.784, art. 66).

## Processamento (extração de texto e OCR)

Todo arquivo que entra no índice (inclusão, versão nova ou troca de arquivo) gera um pedido em
`document_processing_runs` e um evento `contracts.document.process_requested` no outbox. O worker
processa na fila `documents`, um arquivo por vez:

1. Só arquivo liberado pelo antivírus (`stored`). Pendente, o job espera e tenta de novo; barrado ou
   removido, o pedido é cancelado. Arquivo substituído no meio do caminho também cancela.
2. Conferência de integridade: o SHA-256 do arquivo guardado precisa bater com o registrado. Se não
   bater, o pedido fica como falha e nada é indexado.
3. Extração: PDF com texto (pdf.js), DOCX e XLSX (leitura própria do ZIP, com limite de entradas e
   de tamanho real descompactado contra arquivo-bomba) e texto puro. Imagem e PDF digitalizado
   passam pelo Tesseract (`por`) só com `OCR_MODE=worker`; desligado, o pedido conclui com a
   ressalva "OCR desativado". Limites por arquivo: tamanho, páginas, páginas de OCR e tempo.
4. Campos por regra (sem IA): CNPJ e CPF com dígito verificador, datas, valores em reais, número de
   processo e de contrato. Ficam como "extração automática" até alguém com
   `contracts:document:manage` confirmar, corrigir (o valor achado é mantido ao lado da correção,
   com quem e quando) ou descartar. Tudo vai para a auditoria.

O texto fica na própria linha do índice, então herda o nível de acesso e a temporalidade do
documento. CPF aparece mascarado no trecho da pesquisa, na prévia do texto e, para quem só consulta,
na lista de campos. Erro do arquivo (corrompido, acima dos limites, tempo esgotado) encerra o pedido
como falha sem travar a fila; erro de infraestrutura é retentado.

Rotas: `GET documents/:id/processing`, `POST documents/:id/process` e
`POST documents/process-pending` (acervo anterior à fase 10, 500 por chamada), ambas com
`contracts:document:process`, e `PATCH document-fields/:id`.

## Validade

O aviso `document_expiry` cobre as versões vigentes e ativas com data de validade (garantias,
certidões avulsas, documentos de contrato e de ata), com a antecedência da categoria (30 dias sem
categoria), 7 dias, no dia e depois de vencido, uma vez por marco e pessoa. As certidões de
fornecedor ficam com os avisos próprios (`supplier_certificate` e `pr_supplier_certificate`). Recebe
quem tem `contracts:document:manage` no alcance da unidade ou da entidade do contrato; documento
restrito vai só a quem vê restritos ou tem concessão, sigiloso só a quem tem concessão, e o aviso
mostra o protocolo, não o título.

## Temporalidade e destinação

A categoria define o prazo na fase corrente, o prazo na intermediária, a destinação final
(eliminação ou guarda permanente) e a fundamentação. Nenhum prazo vem preenchido: o órgão aplica a
própria tabela de temporalidade.

`contracts.document_retention(hoje)` calcula, por documento lógico, a data-base (a mais tardia entre
a data do documento e o fim dos contratos e atas a que ele pertence, inclusive por vínculo), a data
de elegibilidade (data-base + corrente + intermediária) e o motivo que impede a eliminação, nesta
ordem: sem temporalidade, guarda permanente, contrato vigente ou em execução, ata em vigor,
alteração contratual em aberto, exercício sem prestação de contas julgada
(`fiscal_year_accounts`), prazo em curso e documento já em listagem.

A listagem de eliminação (`retention_listings`, número `ELIM-AAAA-NNN`) só aceita documentos
elegíveis no dia. Submetida, a elegibilidade é conferida de novo e os documentos passam a
"destinação proposta". A decisão é tomada fora do sistema (comissão de avaliação e autoridade) e
registrada com data e termo. Aprovada, o documento continua guardado com a decisão anotada; não
aprovada ou cancelada, volta à situação anterior. **Nenhum arquivo é apagado nesta fase.** Tudo exige
`contracts:document:retention` e fica na auditoria.

Rotas: `GET document-retention`, `GET|POST|PATCH fiscal-year-accounts`,
`GET|POST retention-listings`, `GET retention-listings/:id`,
`POST|DELETE retention-listings/:id/items`, `POST retention-listings/:id/submit|decision|cancel`.

## Calendário nos prazos

O prazo de publicação do art. 94 (alertas da fase 07) passou a usar `core.deadline_on`, com os
feriados nacionais e os feriados, pontos facultativos e dias sem expediente do órgão.

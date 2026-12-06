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

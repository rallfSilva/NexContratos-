# Arquivos recebidos

Como a API trata documentos e evidências enviados pelos usuários. Código em
`apps/api/src/core/files/` e, para o antivírus, `apps/worker/src/antivirus.ts`.

## Formato

- O tipo é reconhecido pelo **conteúdo** (assinatura e, em pacotes ZIP, pelos arquivos internos),
  nunca pelo nome ou pelo tipo informado pelo navegador.
- Cada tela define a lista aceita. Documentos de contrato e certidões: PDF, PNG e JPEG (até
  10 MB). Evidências da fiscalização: PDF, PNG, JPEG, WebP, HEIC, DOCX, XLSX, ODT e ODS (até 25 MB).
- Documentos do Office **com macros** são recusados: OOXML com `vbaProject.bin` e ODF com as
  pastas `Basic/` ou `Scripts/`. Arquivos `.docm`/`.xlsm` e documentos protegidos por senha
  (que não são ZIP) caem como formato não aceito.
- AVIF, executáveis, ZIP comum e qualquer outro formato são recusados com 422.

## Integridade

- `core.files.sha256` é o hash do arquivo **guardado** no bucket.
- Nas evidências, `received_sha256` guarda o hash do arquivo **como chegou**. Os dois só diferem
  quando a API retirou metadados (abaixo).
- O nome original é preservado (sem barras e caracteres de controle). A chave no bucket usa o id
  do órgão e o id do arquivo; o download é sempre pela API (streaming), nunca por URL pública.

## Localização e metadados de fotos (LGPD)

- Ao receber JPEG, PNG ou WebP, a API lê o EXIF: data e hora da câmera (com o fuso, quando houver),
  fabricante, modelo e coordenadas. Esses dados ficam em `inspection_evidences.metadata`, **sem
  as coordenadas**, salvo consentimento.
- **Sem consentimento** de quem envia, os blocos EXIF e XMP (e IPTC no JPEG, texto no PNG) saem
  inteiros do arquivo guardado, levando a localização, o número de série e a miniatura. A imagem
  em si não é recodificada.
- **Com consentimento**, o arquivo é guardado intacto e a localização vai para as colunas
  `latitude`/`longitude`: a do dispositivo, quando enviada, ou a da foto. O banco recusa
  coordenadas sem `location_consent`.
- **HEIC** só é aceito com consentimento: a API ainda não retira metadados desse formato. Sem
  consentimento, a pessoa é orientada a autorizar ou enviar a foto em JPEG.
- A data e hora da captura vêm do dispositivo ou da câmera e **não são verificadas**; a data do
  envio (`created_at`) é a do servidor.

## Antivírus

- `ANTIVIRUS_MODE=off` (padrão no desenvolvimento): o arquivo fica disponível na hora; as
  evidências registram `metadata.antivirus = "desativado"`.
- `ANTIVIRUS_MODE=worker`: o arquivo é guardado como `pending` e a API grava o evento
  `core.file.scan_requested` no outbox, na mesma transação. O worker (fila `files`) baixa o
  objeto, envia ao clamd (ClamAV) pelo comando INSTREAM e marca `stored` ou `rejected`.
- Arquivo **pendente** responde 409 no download ("em verificação"). Arquivo **barrado** nunca é
  entregue: o objeto é apagado do bucket, os metadados ficam e quem enviou recebe uma
  notificação de segurança.
- Sem ClamAV ou armazenamento configurado no worker, o job falha e é retentado; o arquivo segue
  pendente (e sem download) até a verificação acontecer.
- **Envio externo (Portal do Contratado, fase 13):** em produção, a API **recusa subir** com
  `PORTAL_ENABLED=true` e `ANTIVIRUS_MODE=off`. O `FilesService.store` com `origin: 'external'`
  repete a checagem e responde 503 se a configuração for burlada. Assim, todo arquivo enviado pela
  contratada fica pendente até o ClamAV liberar.
- **Limites do envio externo:** até 10 MB por arquivo e 5 arquivos por envio (`PORTAL_ATTACHMENT_MAX_BYTES`, `PORTAL_ATTACHMENT_MAX_FILES`, `PORTAL_DOCUMENT_MAX_BYTES`), tipo conferido pelo conteúdo como nos demais envios (macro e formato desconhecido são recusados sem gravar nada), e limite de envios por hora por conta e por IP (`PORTAL_UPLOAD_LIMIT_PER_HOUR`, `PORTAL_UPLOAD_IP_LIMIT_PER_HOUR`). O download pelo portal só existe para o que foi disponibilizado ou enviado pela própria conta, e fica no log de auditoria.
- No Docker de desenvolvimento, o ClamAV sobe com `--profile antivirus`. A base de assinaturas é
  baixada na primeira subida e leva alguns minutos.

## Auditoria

- Inclusão e cancelamento de evidência ficam no log de auditoria com os dois hashes.
- **Todo download de evidência** gera `inspection_evidence.downloaded` com o usuário, o arquivo,
  o IP e o horário.
- Evidência não é apagada: é cancelada com motivo, e só enquanto a inspeção está em andamento.

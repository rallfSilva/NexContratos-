#!/bin/sh
# Inicia o SeaweedFS com gateway S3, gerando as credenciais a partir das variáveis de ambiente.
set -eu
: "${S3_ACCESS_KEY:?defina S3_ACCESS_KEY}"
: "${S3_SECRET_KEY:?defina S3_SECRET_KEY}"

sed -e "s|__S3_ACCESS_KEY__|${S3_ACCESS_KEY}|" -e "s|__S3_SECRET_KEY__|${S3_SECRET_KEY}|" \
  /etc/seaweedfs/s3.template.json > /tmp/s3.json

exec weed server -dir=/data -s3 -s3.port=9000 -s3.config=/tmp/s3.json -master.volumeSizeLimitMB=256

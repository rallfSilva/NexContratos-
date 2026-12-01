#!/bin/sh
# Inicia o SeaweedFS com gateway S3, gera as credenciais a partir das variáveis de ambiente
# e cria o bucket da aplicação (idempotente). O health check só fica verde depois do bucket.
set -eu
: "${S3_ACCESS_KEY:?defina S3_ACCESS_KEY}"
: "${S3_SECRET_KEY:?defina S3_SECRET_KEY}"
: "${S3_BUCKET:?defina S3_BUCKET}"

rm -f /tmp/bucket-ready
sed -e "s|__S3_ACCESS_KEY__|${S3_ACCESS_KEY}|" -e "s|__S3_SECRET_KEY__|${S3_SECRET_KEY}|" \
  /etc/seaweedfs/s3.template.json > /tmp/s3.json

weed server -dir=/data -s3 -s3.port=9000 -s3.config=/tmp/s3.json -master.volumeSizeLimitMB=256 &
SERVER_PID=$!
trap 'kill -TERM "$SERVER_PID" 2>/dev/null' TERM INT

# Espera o master e o gateway S3 responderem.
until wget -q -O /dev/null http://127.0.0.1:9333/cluster/status && wget -q -O /dev/null http://127.0.0.1:9000/status; do
  sleep 1
done

until echo "s3.bucket.list" | weed shell -master=127.0.0.1:9333 2>/dev/null | grep -qw "${S3_BUCKET}"; do
  echo "s3.bucket.create -name ${S3_BUCKET}" | weed shell -master=127.0.0.1:9333 >/dev/null 2>&1 || true
  sleep 1
done
echo "bucket ${S3_BUCKET} pronto"
touch /tmp/bucket-ready

wait "$SERVER_PID"

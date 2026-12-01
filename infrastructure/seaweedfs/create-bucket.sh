#!/bin/sh
# Cria o bucket da aplicação no SeaweedFS (idempotente).
set -eu
: "${S3_BUCKET:?defina S3_BUCKET}"

if echo "s3.bucket.list" | weed shell -master=s3:9333 2>/dev/null | grep -qw "${S3_BUCKET}"; then
  echo "bucket ${S3_BUCKET} já existe"
  exit 0
fi

echo "s3.bucket.create -name ${S3_BUCKET}" | weed shell -master=s3:9333
echo "s3.bucket.list" | weed shell -master=s3:9333 | grep -qw "${S3_BUCKET}"
echo "bucket ${S3_BUCKET} criado"

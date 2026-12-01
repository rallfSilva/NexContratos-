#!/usr/bin/env bash
# Inicialização do banco da aplicação (executa só na primeira subida do volume).
# Papéis e motivos: docs/database/DATABASE_MODEL.md, seção 1.1, e ADR-002.
set -euo pipefail

: "${DB_OWNER_PASSWORD:?defina DB_OWNER_PASSWORD}"
: "${DB_APP_PASSWORD:?defina DB_APP_PASSWORD}"
: "${DB_PLATFORM_PASSWORD:?defina DB_PLATFORM_PASSWORD}"
: "${DB_READONLY_PASSWORD:?defina DB_READONLY_PASSWORD}"

psql -v ON_ERROR_STOP=1 \
  --username "$POSTGRES_USER" --dbname "$POSTGRES_DB" \
  -v owner_pw="$DB_OWNER_PASSWORD" \
  -v app_pw="$DB_APP_PASSWORD" \
  -v platform_pw="$DB_PLATFORM_PASSWORD" \
  -v readonly_pw="$DB_READONLY_PASSWORD" \
  -v db="$POSTGRES_DB" <<'SQL'
-- Papéis: nenhum deles tem BYPASSRLS nem é superusuário.
CREATE ROLE nexmind_owner    LOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOBYPASSRLS PASSWORD :'owner_pw';
CREATE ROLE nexmind_app      LOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOBYPASSRLS PASSWORD :'app_pw';
CREATE ROLE nexmind_platform LOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOBYPASSRLS PASSWORD :'platform_pw';
CREATE ROLE nexmind_readonly LOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOBYPASSRLS PASSWORD :'readonly_pw';

ALTER DATABASE :"db" OWNER TO nexmind_owner;
REVOKE ALL ON DATABASE :"db" FROM PUBLIC;
GRANT CONNECT ON DATABASE :"db" TO nexmind_app, nexmind_platform, nexmind_readonly;
REVOKE CREATE ON SCHEMA public FROM PUBLIC;

-- Extensões (exigem superusuário; criadas aqui uma única vez).
CREATE EXTENSION IF NOT EXISTS pgcrypto;
CREATE EXTENSION IF NOT EXISTS citext;
CREATE EXTENSION IF NOT EXISTS ltree;
CREATE EXTENSION IF NOT EXISTS btree_gist;
CREATE EXTENSION IF NOT EXISTS vector;  -- pgvector: apenas habilitada, uso futuro do NexMind AI

-- Um schema por domínio (ADR-000). planning, bidding e warehouse ficam reservados.
CREATE SCHEMA core      AUTHORIZATION nexmind_owner;
CREATE SCHEMA contracts AUTHORIZATION nexmind_owner;

GRANT USAGE ON SCHEMA core, contracts TO nexmind_app, nexmind_platform, nexmind_readonly;

-- Privilégios padrão para tabelas criadas pelas migrações (o dono é nexmind_owner).
-- Auditoria recebe REVOKE específico de UPDATE/DELETE na migração da Etapa D.
ALTER DEFAULT PRIVILEGES FOR ROLE nexmind_owner IN SCHEMA core, contracts
  GRANT SELECT, INSERT, UPDATE, DELETE ON TABLES TO nexmind_app;
ALTER DEFAULT PRIVILEGES FOR ROLE nexmind_owner IN SCHEMA core, contracts
  GRANT USAGE, SELECT ON SEQUENCES TO nexmind_app;
ALTER DEFAULT PRIVILEGES FOR ROLE nexmind_owner IN SCHEMA core, contracts
  GRANT SELECT ON TABLES TO nexmind_readonly;
SQL

echo "nexmind: papéis, schemas e extensões criados."

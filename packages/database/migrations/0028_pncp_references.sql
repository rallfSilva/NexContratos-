ALTER TABLE "contracts"."invoices" DROP CONSTRAINT "invoices_issuer_tax_id_format";--> statement-breakpoint
ALTER TABLE "contracts"."external_agencies" DROP CONSTRAINT "external_agencies_cnpj_check";--> statement-breakpoint
ALTER TABLE "core"."organizational_units" ADD COLUMN "pncp_unit_code" text;--> statement-breakpoint
ALTER TABLE "contracts"."contracts" ADD COLUMN "pncp_purchase_cnpj" text;--> statement-breakpoint
ALTER TABLE "contracts"."contracts" ADD COLUMN "pncp_purchase_year" integer;--> statement-breakpoint
ALTER TABLE "contracts"."contracts" ADD COLUMN "pncp_purchase_sequence" integer;--> statement-breakpoint
ALTER TABLE "contracts"."contracts" ADD COLUMN "pncp_ata_sequence" integer;--> statement-breakpoint
ALTER TABLE "contracts"."contracts" ADD CONSTRAINT "contracts_pncp_purchase_check" CHECK (("contracts"."contracts"."pncp_purchase_cnpj" is null and "contracts"."contracts"."pncp_purchase_year" is null and "contracts"."contracts"."pncp_purchase_sequence" is null and "contracts"."contracts"."pncp_ata_sequence" is null)
        or ("contracts"."contracts"."pncp_purchase_cnpj" ~ '^[0-9A-Z]{12}[0-9]{2}$' and "contracts"."contracts"."pncp_purchase_year" between 1990 and 2200
          and "contracts"."contracts"."pncp_purchase_sequence" > 0 and ("contracts"."contracts"."pncp_ata_sequence" is null or "contracts"."contracts"."pncp_ata_sequence" > 0)));--> statement-breakpoint
ALTER TABLE "contracts"."invoices" ADD CONSTRAINT "invoices_issuer_tax_id_format" CHECK ("contracts"."invoices"."issuer_tax_id" is null or "contracts"."invoices"."issuer_tax_id" ~ '^([0-9]{11}|[0-9A-Z]{12}[0-9]{2})$');--> statement-breakpoint
ALTER TABLE "contracts"."external_agencies" ADD CONSTRAINT "external_agencies_cnpj_check" CHECK ("contracts"."external_agencies"."cnpj" ~ '^[0-9A-Z]{12}[0-9]{2}$');
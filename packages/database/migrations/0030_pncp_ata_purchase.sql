ALTER TABLE "contracts"."price_registrations" ADD COLUMN "pncp_purchase_cnpj" text;--> statement-breakpoint
ALTER TABLE "contracts"."price_registrations" ADD COLUMN "pncp_purchase_year" integer;--> statement-breakpoint
ALTER TABLE "contracts"."price_registrations" ADD COLUMN "pncp_purchase_sequence" integer;--> statement-breakpoint
ALTER TABLE "contracts"."price_registrations" ADD CONSTRAINT "price_registrations_pncp_purchase_check" CHECK (("contracts"."price_registrations"."pncp_purchase_cnpj" is null and "contracts"."price_registrations"."pncp_purchase_year" is null and "contracts"."price_registrations"."pncp_purchase_sequence" is null)
        or ("contracts"."price_registrations"."pncp_purchase_cnpj" ~ '^[0-9A-Z]{12}[0-9]{2}$' and "contracts"."price_registrations"."pncp_purchase_year" between 1990 and 2200
          and "contracts"."price_registrations"."pncp_purchase_sequence" > 0));
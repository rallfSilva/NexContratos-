ALTER TABLE "core"."support_access_grants" ADD COLUMN "status" text DEFAULT 'pending' NOT NULL;--> statement-breakpoint
ALTER TABLE "core"."support_access_grants" ADD COLUMN "duration_minutes" integer DEFAULT 60 NOT NULL;--> statement-breakpoint
ALTER TABLE "core"."support_access_grants" ADD COLUMN "decided_by" uuid;--> statement-breakpoint
ALTER TABLE "core"."support_access_grants" ADD COLUMN "decided_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "core"."support_access_grants" ADD COLUMN "decision_note" text;--> statement-breakpoint
ALTER TABLE "core"."support_access_grants" ADD COLUMN "revoked_by_kind" text;--> statement-breakpoint
ALTER TABLE "core"."support_access_grants" ADD COLUMN "revoked_by" uuid;--> statement-breakpoint
UPDATE core.support_access_grants SET status = CASE
  WHEN revoked_at IS NOT NULL THEN 'revoked' WHEN approved_by IS NOT NULL THEN 'approved' ELSE 'pending' END;--> statement-breakpoint
ALTER TABLE "core"."support_access_grants" ADD CONSTRAINT "support_access_grants_decided_by_users_id_fk" FOREIGN KEY ("decided_by") REFERENCES "core"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "support_access_grants_tenant_idx" ON "core"."support_access_grants" USING btree ("tenant_id","created_at");--> statement-breakpoint
ALTER TABLE "core"."support_access_grants" ADD CONSTRAINT "support_access_grants_status_check" CHECK ("core"."support_access_grants"."status" in ('pending', 'approved', 'denied', 'revoked'));--> statement-breakpoint
ALTER TABLE "core"."support_access_grants" ADD CONSTRAINT "support_access_grants_duration_check" CHECK ("core"."support_access_grants"."duration_minutes" between 15 and 240);--> statement-breakpoint
ALTER TABLE "core"."support_access_grants" ADD CONSTRAINT "support_access_grants_revoked_check" CHECK (("core"."support_access_grants"."status" = 'revoked') = ("core"."support_access_grants"."revoked_at" is not null)
        and ("core"."support_access_grants"."revoked_by_kind" is null or "core"."support_access_grants"."revoked_by_kind" in ('tenant', 'platform')));
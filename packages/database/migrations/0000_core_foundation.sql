CREATE SCHEMA "core";
--> statement-breakpoint
CREATE SCHEMA "contracts";
--> statement-breakpoint
CREATE TABLE "core"."departments" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"organizational_unit_id" uuid NOT NULL,
	"name" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"created_by" uuid,
	"updated_by" uuid,
	"deleted_at" timestamp with time zone,
	CONSTRAINT "departments_tenant_id_id_key" UNIQUE("tenant_id","id")
);
--> statement-breakpoint
CREATE TABLE "core"."organizational_units" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"organization_id" uuid NOT NULL,
	"parent_id" uuid,
	"name" text NOT NULL,
	"acronym" text,
	"is_managing_unit" boolean DEFAULT false NOT NULL,
	"uasg_code" text,
	"siafi_code" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"created_by" uuid,
	"updated_by" uuid,
	"deleted_at" timestamp with time zone,
	CONSTRAINT "organizational_units_tenant_id_id_key" UNIQUE("tenant_id","id"),
	CONSTRAINT "organizational_units_not_self_parent" CHECK ("core"."organizational_units"."parent_id" is null or "core"."organizational_units"."parent_id" <> "core"."organizational_units"."id")
);
--> statement-breakpoint
CREATE TABLE "core"."organizations" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"parent_organization_id" uuid,
	"name" text NOT NULL,
	"legal_name" text NOT NULL,
	"cnpj" text NOT NULL,
	"kind" text NOT NULL,
	"legal_regime" text DEFAULT 'lei_14133' NOT NULL,
	"pncp_unit_code" text,
	"ibge_code" text,
	"uf" text,
	"is_primary" boolean DEFAULT false NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"created_by" uuid,
	"updated_by" uuid,
	"deleted_at" timestamp with time zone,
	CONSTRAINT "organizations_tenant_id_id_key" UNIQUE("tenant_id","id"),
	CONSTRAINT "organizations_tenant_cnpj_key" UNIQUE("tenant_id","cnpj"),
	CONSTRAINT "organizations_cnpj_format" CHECK ("core"."organizations"."cnpj" ~ '^[0-9A-Z]{12}[0-9]{2}$'),
	CONSTRAINT "organizations_kind_check" CHECK ("core"."organizations"."kind" in ('administracao_direta', 'fundo', 'autarquia', 'fundacao', 'estatal', 'camara', 'consorcio')),
	CONSTRAINT "organizations_legal_regime_check" CHECK ("core"."organizations"."legal_regime" in ('lei_14133', 'lei_13303')),
	CONSTRAINT "organizations_uf_format" CHECK ("core"."organizations"."uf" is null or "core"."organizations"."uf" ~ '^[A-Z]{2}$')
);
--> statement-breakpoint
CREATE TABLE "core"."tenants" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"slug" text NOT NULL,
	"name" text NOT NULL,
	"billing_cnpj" text,
	"sphere" text NOT NULL,
	"status" text DEFAULT 'trial' NOT NULL,
	"timezone" text DEFAULT 'America/Sao_Paulo' NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"created_by" uuid,
	"updated_by" uuid,
	"terminated_at" timestamp with time zone,
	CONSTRAINT "tenants_slug_key" UNIQUE("slug"),
	CONSTRAINT "tenants_slug_format" CHECK ("core"."tenants"."slug" ~ '^[a-z0-9]+(-[a-z0-9]+)*$'),
	CONSTRAINT "tenants_sphere_check" CHECK ("core"."tenants"."sphere" in ('municipal', 'estadual', 'federal', 'estatal', 'consorcio')),
	CONSTRAINT "tenants_status_check" CHECK ("core"."tenants"."status" in ('trial', 'active', 'suspended', 'terminated'))
);
--> statement-breakpoint
CREATE TABLE "core"."memberships" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"user_id" uuid NOT NULL,
	"job_title" text,
	"registration_number" text,
	"status" text DEFAULT 'invited' NOT NULL,
	"valid_from" date,
	"valid_until" date,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"created_by" uuid,
	"updated_by" uuid,
	CONSTRAINT "memberships_tenant_id_id_key" UNIQUE("tenant_id","id"),
	CONSTRAINT "memberships_tenant_user_key" UNIQUE("tenant_id","user_id"),
	CONSTRAINT "memberships_status_check" CHECK ("core"."memberships"."status" in ('invited', 'active', 'suspended', 'revoked')),
	CONSTRAINT "memberships_validity_check" CHECK ("core"."memberships"."valid_until" is null or "core"."memberships"."valid_from" is null or "core"."memberships"."valid_until" >= "core"."memberships"."valid_from")
);
--> statement-breakpoint
CREATE TABLE "core"."permissions" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"code" text NOT NULL,
	"module_code" text NOT NULL,
	"description" text NOT NULL,
	"requires_reason" boolean DEFAULT false NOT NULL,
	CONSTRAINT "permissions_code_key" UNIQUE("code"),
	CONSTRAINT "permissions_code_format" CHECK ("core"."permissions"."code" ~ '^[a-z_]+:[a-z_]+:[a-z_]+$')
);
--> statement-breakpoint
CREATE TABLE "core"."role_permissions" (
	"tenant_id" uuid NOT NULL,
	"role_id" uuid NOT NULL,
	"permission_id" uuid NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"created_by" uuid,
	CONSTRAINT "role_permissions_tenant_id_role_id_permission_id_pk" PRIMARY KEY("tenant_id","role_id","permission_id")
);
--> statement-breakpoint
CREATE TABLE "core"."roles" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"code" text NOT NULL,
	"name" text NOT NULL,
	"description" text,
	"is_system" boolean DEFAULT false NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"created_by" uuid,
	"updated_by" uuid,
	CONSTRAINT "roles_tenant_id_id_key" UNIQUE("tenant_id","id"),
	CONSTRAINT "roles_tenant_code_key" UNIQUE("tenant_id","code"),
	CONSTRAINT "roles_code_format" CHECK ("core"."roles"."code" ~ '^[a-z][a-z0-9_]*$')
);
--> statement-breakpoint
CREATE TABLE "core"."sod_rules" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"code" text NOT NULL,
	"first_permission" text,
	"second_permission" text NOT NULL,
	"mode" text DEFAULT 'block' NOT NULL,
	"enabled" boolean DEFAULT true NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"created_by" uuid,
	"updated_by" uuid,
	CONSTRAINT "sod_rules_tenant_id_id_key" UNIQUE("tenant_id","id"),
	CONSTRAINT "sod_rules_tenant_code_key" UNIQUE("tenant_id","code"),
	CONSTRAINT "sod_rules_mode_check" CHECK ("core"."sod_rules"."mode" in ('block', 'warn'))
);
--> statement-breakpoint
CREATE TABLE "core"."user_roles" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"membership_id" uuid NOT NULL,
	"role_id" uuid NOT NULL,
	"organization_id" uuid,
	"organizational_unit_id" uuid,
	"include_subunits" boolean DEFAULT true NOT NULL,
	"valid_from" date,
	"valid_until" date,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"created_by" uuid,
	"updated_by" uuid,
	CONSTRAINT "user_roles_tenant_id_id_key" UNIQUE("tenant_id","id")
);
--> statement-breakpoint
CREATE TABLE "core"."users" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"keycloak_subject" text,
	"email" text NOT NULL,
	"full_name" text NOT NULL,
	"cpf_encrypted" text,
	"cpf_hash" text,
	"status" text DEFAULT 'active' NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "users_keycloak_subject_key" UNIQUE("keycloak_subject"),
	CONSTRAINT "users_cpf_hash_key" UNIQUE("cpf_hash"),
	CONSTRAINT "users_status_check" CHECK ("core"."users"."status" in ('active', 'blocked'))
);
--> statement-breakpoint
CREATE TABLE "core"."plan_modules" (
	"plan_id" uuid NOT NULL,
	"product_module_id" uuid NOT NULL,
	CONSTRAINT "plan_modules_plan_id_product_module_id_pk" PRIMARY KEY("plan_id","product_module_id")
);
--> statement-breakpoint
CREATE TABLE "core"."plans" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"code" text NOT NULL,
	"name" text NOT NULL,
	"description" text,
	"max_users" integer,
	"max_storage_bytes" bigint,
	"is_active" boolean DEFAULT true NOT NULL,
	CONSTRAINT "plans_code_key" UNIQUE("code")
);
--> statement-breakpoint
CREATE TABLE "core"."product_modules" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"product_id" uuid NOT NULL,
	"code" text NOT NULL,
	"name" text NOT NULL,
	"is_premium" boolean DEFAULT false NOT NULL,
	CONSTRAINT "product_modules_code_key" UNIQUE("code"),
	CONSTRAINT "product_modules_code_format" CHECK ("core"."product_modules"."code" ~ '^[a-z]+\.[a-z_]+$')
);
--> statement-breakpoint
CREATE TABLE "core"."products" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"code" text NOT NULL,
	"name" text NOT NULL,
	"is_active" boolean DEFAULT true NOT NULL,
	CONSTRAINT "products_code_key" UNIQUE("code")
);
--> statement-breakpoint
CREATE TABLE "core"."subscriptions" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"plan_id" uuid NOT NULL,
	"status" text DEFAULT 'active' NOT NULL,
	"starts_on" date NOT NULL,
	"ends_on" date,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"created_by" uuid,
	"updated_by" uuid,
	CONSTRAINT "subscriptions_tenant_id_id_key" UNIQUE("tenant_id","id"),
	CONSTRAINT "subscriptions_status_check" CHECK ("core"."subscriptions"."status" in ('trial', 'active', 'past_due', 'cancelled'))
);
--> statement-breakpoint
CREATE TABLE "core"."tenant_limits" (
	"tenant_id" uuid NOT NULL,
	"limit_code" text NOT NULL,
	"limit_value" bigint NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"created_by" uuid,
	"updated_by" uuid,
	CONSTRAINT "tenant_limits_tenant_id_limit_code_pk" PRIMARY KEY("tenant_id","limit_code")
);
--> statement-breakpoint
CREATE TABLE "core"."tenant_modules" (
	"tenant_id" uuid NOT NULL,
	"product_module_id" uuid NOT NULL,
	"source" text DEFAULT 'plan' NOT NULL,
	"enabled" boolean DEFAULT true NOT NULL,
	"valid_until" date,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"created_by" uuid,
	"updated_by" uuid,
	CONSTRAINT "tenant_modules_tenant_id_product_module_id_pk" PRIMARY KEY("tenant_id","product_module_id"),
	CONSTRAINT "tenant_modules_source_check" CHECK ("core"."tenant_modules"."source" in ('plan', 'addon', 'trial'))
);
--> statement-breakpoint
CREATE TABLE "core"."tenant_products" (
	"tenant_id" uuid NOT NULL,
	"product_id" uuid NOT NULL,
	"status" text DEFAULT 'active' NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"created_by" uuid,
	"updated_by" uuid,
	CONSTRAINT "tenant_products_tenant_id_product_id_pk" PRIMARY KEY("tenant_id","product_id"),
	CONSTRAINT "tenant_products_status_check" CHECK ("core"."tenant_products"."status" in ('active', 'suspended'))
);
--> statement-breakpoint
CREATE TABLE "core"."usage_counters" (
	"tenant_id" uuid NOT NULL,
	"counter_code" text NOT NULL,
	"period" date NOT NULL,
	"value" bigint DEFAULT 0 NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "usage_counters_tenant_id_counter_code_period_pk" PRIMARY KEY("tenant_id","counter_code","period")
);
--> statement-breakpoint
CREATE TABLE "core"."access_logs" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"tenant_id" uuid,
	"user_id" uuid,
	"event" text NOT NULL,
	"ip" "inet",
	"user_agent" text,
	"correlation_id" text,
	"occurred_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "access_logs_event_check" CHECK ("core"."access_logs"."event" in ('login', 'logout', 'login_failed', 'token_refresh', 'support_access'))
);
--> statement-breakpoint
CREATE TABLE "core"."audit_logs" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"sequence" bigint NOT NULL,
	"occurred_at" timestamp with time zone DEFAULT now() NOT NULL,
	"actor_user_id" uuid,
	"actor_type" text NOT NULL,
	"action" text NOT NULL,
	"entity_type" text NOT NULL,
	"entity_id" uuid,
	"before_data" jsonb,
	"after_data" jsonb,
	"reason" text,
	"ip" "inet",
	"user_agent" text,
	"correlation_id" text,
	"prev_hash" "bytea",
	"hash" "bytea",
	CONSTRAINT "audit_logs_tenant_sequence_key" UNIQUE("tenant_id","sequence"),
	CONSTRAINT "audit_logs_actor_type_check" CHECK ("core"."audit_logs"."actor_type" in ('user', 'support', 'system'))
);
--> statement-breakpoint
CREATE TABLE "core"."feature_flags" (
	"code" text PRIMARY KEY NOT NULL,
	"description" text,
	"enabled" boolean DEFAULT false NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "core"."files" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"bucket" text NOT NULL,
	"object_key" text NOT NULL,
	"original_name" text NOT NULL,
	"mime_type" text NOT NULL,
	"size_bytes" bigint NOT NULL,
	"sha256" text,
	"status" text DEFAULT 'pending' NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"created_by" uuid,
	"updated_by" uuid,
	"deleted_at" timestamp with time zone,
	CONSTRAINT "files_tenant_id_id_key" UNIQUE("tenant_id","id"),
	CONSTRAINT "files_object_key" UNIQUE("bucket","object_key"),
	CONSTRAINT "files_status_check" CHECK ("core"."files"."status" in ('pending', 'stored', 'rejected')),
	CONSTRAINT "files_sha256_format" CHECK ("core"."files"."sha256" is null or "core"."files"."sha256" ~ '^[0-9a-f]{64}$'),
	CONSTRAINT "files_size_positive" CHECK ("core"."files"."size_bytes" >= 0)
);
--> statement-breakpoint
CREATE TABLE "core"."notifications" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"user_id" uuid NOT NULL,
	"type" text NOT NULL,
	"title" text NOT NULL,
	"body" text,
	"payload" jsonb,
	"channel" text DEFAULT 'in_app' NOT NULL,
	"read_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "notifications_channel_check" CHECK ("core"."notifications"."channel" in ('in_app', 'email'))
);
--> statement-breakpoint
CREATE TABLE "core"."outbox_events" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"event_type" text NOT NULL,
	"event_version" integer DEFAULT 1 NOT NULL,
	"payload" jsonb NOT NULL,
	"correlation_id" text,
	"actor_user_id" uuid,
	"status" text DEFAULT 'pending' NOT NULL,
	"attempts" integer DEFAULT 0 NOT NULL,
	"last_error" text,
	"occurred_at" timestamp with time zone DEFAULT now() NOT NULL,
	"published_at" timestamp with time zone,
	CONSTRAINT "outbox_events_status_check" CHECK ("core"."outbox_events"."status" in ('pending', 'published', 'failed')),
	CONSTRAINT "outbox_events_type_format" CHECK ("core"."outbox_events"."event_type" ~ '^[a-z]+\.[a-z_]+\.[a-z_]+$')
);
--> statement-breakpoint
CREATE TABLE "core"."platform_users" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"keycloak_subject" text NOT NULL,
	"email" text NOT NULL,
	"full_name" text NOT NULL,
	"role" text NOT NULL,
	"is_active" boolean DEFAULT true NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "platform_users_keycloak_subject_key" UNIQUE("keycloak_subject"),
	CONSTRAINT "platform_users_role_check" CHECK ("core"."platform_users"."role" in ('platform_superadmin', 'platform_support', 'platform_billing'))
);
--> statement-breakpoint
CREATE TABLE "core"."support_access_grants" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"platform_user_id" uuid NOT NULL,
	"reason" text NOT NULL,
	"starts_at" timestamp with time zone NOT NULL,
	"expires_at" timestamp with time zone NOT NULL,
	"approved_by" uuid,
	"revoked_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "support_access_grants_window" CHECK ("core"."support_access_grants"."expires_at" > "core"."support_access_grants"."starts_at"),
	CONSTRAINT "support_access_grants_reason" CHECK (length(trim("core"."support_access_grants"."reason")) >= 10)
);
--> statement-breakpoint
CREATE TABLE "core"."tenant_feature_flags" (
	"tenant_id" uuid NOT NULL,
	"flag_code" text NOT NULL,
	"enabled" boolean NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"created_by" uuid,
	"updated_by" uuid,
	CONSTRAINT "tenant_feature_flags_tenant_id_flag_code_pk" PRIMARY KEY("tenant_id","flag_code")
);
--> statement-breakpoint
CREATE TABLE "core"."tenant_settings" (
	"tenant_id" uuid NOT NULL,
	"key" text NOT NULL,
	"value" jsonb NOT NULL,
	"requires_local_validation" boolean DEFAULT false NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"created_by" uuid,
	"updated_by" uuid,
	CONSTRAINT "tenant_settings_tenant_id_key_pk" PRIMARY KEY("tenant_id","key"),
	CONSTRAINT "tenant_settings_key_format" CHECK ("core"."tenant_settings"."key" ~ '^[a-z0-9_]+(\.[a-z0-9_]+)*$')
);
--> statement-breakpoint
ALTER TABLE "core"."departments" ADD CONSTRAINT "departments_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "core"."tenants"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "core"."departments" ADD CONSTRAINT "departments_unit_fk" FOREIGN KEY ("tenant_id","organizational_unit_id") REFERENCES "core"."organizational_units"("tenant_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "core"."organizational_units" ADD CONSTRAINT "organizational_units_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "core"."tenants"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "core"."organizational_units" ADD CONSTRAINT "organizational_units_organization_fk" FOREIGN KEY ("tenant_id","organization_id") REFERENCES "core"."organizations"("tenant_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "core"."organizational_units" ADD CONSTRAINT "organizational_units_parent_fk" FOREIGN KEY ("tenant_id","parent_id") REFERENCES "core"."organizational_units"("tenant_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "core"."organizations" ADD CONSTRAINT "organizations_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "core"."tenants"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "core"."organizations" ADD CONSTRAINT "organizations_parent_fk" FOREIGN KEY ("tenant_id","parent_organization_id") REFERENCES "core"."organizations"("tenant_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "core"."memberships" ADD CONSTRAINT "memberships_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "core"."tenants"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "core"."memberships" ADD CONSTRAINT "memberships_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "core"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "core"."role_permissions" ADD CONSTRAINT "role_permissions_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "core"."tenants"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "core"."role_permissions" ADD CONSTRAINT "role_permissions_permission_id_permissions_id_fk" FOREIGN KEY ("permission_id") REFERENCES "core"."permissions"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "core"."role_permissions" ADD CONSTRAINT "role_permissions_role_fk" FOREIGN KEY ("tenant_id","role_id") REFERENCES "core"."roles"("tenant_id","id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "core"."roles" ADD CONSTRAINT "roles_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "core"."tenants"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "core"."sod_rules" ADD CONSTRAINT "sod_rules_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "core"."tenants"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "core"."user_roles" ADD CONSTRAINT "user_roles_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "core"."tenants"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "core"."user_roles" ADD CONSTRAINT "user_roles_membership_fk" FOREIGN KEY ("tenant_id","membership_id") REFERENCES "core"."memberships"("tenant_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "core"."user_roles" ADD CONSTRAINT "user_roles_role_fk" FOREIGN KEY ("tenant_id","role_id") REFERENCES "core"."roles"("tenant_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "core"."user_roles" ADD CONSTRAINT "user_roles_organization_fk" FOREIGN KEY ("tenant_id","organization_id") REFERENCES "core"."organizations"("tenant_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "core"."user_roles" ADD CONSTRAINT "user_roles_unit_fk" FOREIGN KEY ("tenant_id","organizational_unit_id") REFERENCES "core"."organizational_units"("tenant_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "core"."plan_modules" ADD CONSTRAINT "plan_modules_plan_id_plans_id_fk" FOREIGN KEY ("plan_id") REFERENCES "core"."plans"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "core"."plan_modules" ADD CONSTRAINT "plan_modules_product_module_id_product_modules_id_fk" FOREIGN KEY ("product_module_id") REFERENCES "core"."product_modules"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "core"."product_modules" ADD CONSTRAINT "product_modules_product_id_products_id_fk" FOREIGN KEY ("product_id") REFERENCES "core"."products"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "core"."subscriptions" ADD CONSTRAINT "subscriptions_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "core"."tenants"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "core"."subscriptions" ADD CONSTRAINT "subscriptions_plan_id_plans_id_fk" FOREIGN KEY ("plan_id") REFERENCES "core"."plans"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "core"."tenant_limits" ADD CONSTRAINT "tenant_limits_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "core"."tenants"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "core"."tenant_modules" ADD CONSTRAINT "tenant_modules_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "core"."tenants"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "core"."tenant_modules" ADD CONSTRAINT "tenant_modules_product_module_id_product_modules_id_fk" FOREIGN KEY ("product_module_id") REFERENCES "core"."product_modules"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "core"."tenant_products" ADD CONSTRAINT "tenant_products_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "core"."tenants"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "core"."tenant_products" ADD CONSTRAINT "tenant_products_product_id_products_id_fk" FOREIGN KEY ("product_id") REFERENCES "core"."products"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "core"."usage_counters" ADD CONSTRAINT "usage_counters_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "core"."tenants"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "core"."access_logs" ADD CONSTRAINT "access_logs_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "core"."tenants"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "core"."audit_logs" ADD CONSTRAINT "audit_logs_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "core"."tenants"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "core"."files" ADD CONSTRAINT "files_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "core"."tenants"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "core"."notifications" ADD CONSTRAINT "notifications_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "core"."tenants"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "core"."notifications" ADD CONSTRAINT "notifications_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "core"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "core"."outbox_events" ADD CONSTRAINT "outbox_events_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "core"."tenants"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "core"."support_access_grants" ADD CONSTRAINT "support_access_grants_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "core"."tenants"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "core"."support_access_grants" ADD CONSTRAINT "support_access_grants_platform_user_id_platform_users_id_fk" FOREIGN KEY ("platform_user_id") REFERENCES "core"."platform_users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "core"."support_access_grants" ADD CONSTRAINT "support_access_grants_approved_by_platform_users_id_fk" FOREIGN KEY ("approved_by") REFERENCES "core"."platform_users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "core"."tenant_feature_flags" ADD CONSTRAINT "tenant_feature_flags_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "core"."tenants"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "core"."tenant_feature_flags" ADD CONSTRAINT "tenant_feature_flags_flag_code_feature_flags_code_fk" FOREIGN KEY ("flag_code") REFERENCES "core"."feature_flags"("code") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "core"."tenant_settings" ADD CONSTRAINT "tenant_settings_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "core"."tenants"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "organizational_units_tenant_org_idx" ON "core"."organizational_units" USING btree ("tenant_id","organization_id");--> statement-breakpoint
CREATE INDEX "organizational_units_tenant_parent_idx" ON "core"."organizational_units" USING btree ("tenant_id","parent_id");--> statement-breakpoint
CREATE INDEX "organizations_tenant_idx" ON "core"."organizations" USING btree ("tenant_id");--> statement-breakpoint
CREATE INDEX "memberships_user_idx" ON "core"."memberships" USING btree ("user_id");--> statement-breakpoint
CREATE INDEX "user_roles_membership_idx" ON "core"."user_roles" USING btree ("tenant_id","membership_id");--> statement-breakpoint
CREATE UNIQUE INDEX "users_email_lower_key" ON "core"."users" USING btree (lower("email"));--> statement-breakpoint
CREATE INDEX "access_logs_tenant_occurred_idx" ON "core"."access_logs" USING btree ("tenant_id","occurred_at");--> statement-breakpoint
CREATE INDEX "audit_logs_entity_idx" ON "core"."audit_logs" USING btree ("tenant_id","entity_type","entity_id");--> statement-breakpoint
CREATE INDEX "audit_logs_occurred_idx" ON "core"."audit_logs" USING btree ("tenant_id","occurred_at");--> statement-breakpoint
CREATE INDEX "notifications_user_unread_idx" ON "core"."notifications" USING btree ("tenant_id","user_id","read_at");--> statement-breakpoint
CREATE INDEX "outbox_events_pending_idx" ON "core"."outbox_events" USING btree ("status","occurred_at");
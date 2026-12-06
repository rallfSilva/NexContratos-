CREATE TABLE "contracts"."ai_conversations" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"membership_id" uuid NOT NULL,
	"user_id" uuid NOT NULL,
	"title" text NOT NULL,
	"context_type" text,
	"context_id" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"last_message_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "ai_conversations_tenant_id_id_key" UNIQUE("tenant_id","id"),
	CONSTRAINT "ai_conversations_context_check" CHECK (("contracts"."ai_conversations"."context_type" is null and "contracts"."ai_conversations"."context_id" is null) or ("contracts"."ai_conversations"."context_type" in ('contrato', 'ata', 'fornecedor', 'documento') and "contracts"."ai_conversations"."context_id" is not null))
);
--> statement-breakpoint
CREATE TABLE "contracts"."ai_messages" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"conversation_id" uuid NOT NULL,
	"role" text NOT NULL,
	"content" text NOT NULL,
	"status" text DEFAULT 'ok' NOT NULL,
	"sources" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"tools" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"flags" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"request_ids" uuid[] DEFAULT '{}'::uuid[] NOT NULL,
	"feedback" text,
	"feedback_reason" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "ai_messages_role_check" CHECK ("contracts"."ai_messages"."role" in ('pessoa', 'assistente')),
	CONSTRAINT "ai_messages_status_check" CHECK ("contracts"."ai_messages"."status" in ('ok', 'erro', 'bloqueado')),
	CONSTRAINT "ai_messages_feedback_check" CHECK ("contracts"."ai_messages"."feedback" is null or "contracts"."ai_messages"."feedback" in ('ajudou', 'nao_ajudou'))
);
--> statement-breakpoint
ALTER TABLE "contracts"."ai_conversations" ADD CONSTRAINT "ai_conversations_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "core"."tenants"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "contracts"."ai_conversations" ADD CONSTRAINT "ai_conversations_membership_id_memberships_id_fk" FOREIGN KEY ("membership_id") REFERENCES "core"."memberships"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "contracts"."ai_messages" ADD CONSTRAINT "ai_messages_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "core"."tenants"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "contracts"."ai_messages" ADD CONSTRAINT "ai_messages_conversation_fk" FOREIGN KEY ("tenant_id","conversation_id") REFERENCES "contracts"."ai_conversations"("tenant_id","id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "ai_conversations_owner_idx" ON "contracts"."ai_conversations" USING btree ("tenant_id","membership_id","last_message_at");--> statement-breakpoint
CREATE INDEX "ai_messages_conversation_idx" ON "contracts"."ai_messages" USING btree ("conversation_id","created_at");--> statement-breakpoint
SELECT core.apply_tenant_rls('contracts.ai_conversations');
--> statement-breakpoint
SELECT core.apply_tenant_rls('contracts.ai_messages');
--> statement-breakpoint
REVOKE TRUNCATE ON contracts.ai_conversations, contracts.ai_messages FROM nexmind_app;

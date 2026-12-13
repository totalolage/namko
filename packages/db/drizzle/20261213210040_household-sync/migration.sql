CREATE TABLE "access_request" (
	"id" text PRIMARY KEY,
	"email" text NOT NULL UNIQUE,
	"user_id" text,
	"status" text DEFAULT 'pending' NOT NULL,
	"decided_by" text,
	"created_at" timestamp DEFAULT now() NOT NULL,
	"decided_at" timestamp,
	CONSTRAINT "request_status" CHECK ("status" in ('pending', 'approved', 'declined', 'superseded'))
);
--> statement-breakpoint
CREATE TABLE "account" (
	"id" text PRIMARY KEY,
	"account_id" text NOT NULL,
	"provider_id" text NOT NULL,
	"user_id" text NOT NULL,
	"access_token" text,
	"refresh_token" text,
	"id_token" text,
	"access_token_expires_at" timestamp,
	"refresh_token_expires_at" timestamp,
	"scope" text,
	"password" text,
	"created_at" timestamp DEFAULT now() NOT NULL,
	"updated_at" timestamp DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "invitation" (
	"id" text PRIMARY KEY,
	"email" text NOT NULL,
	"inviter_id" text NOT NULL,
	"status" text DEFAULT 'open' NOT NULL,
	"used_by" text,
	"created_at" timestamp DEFAULT now() NOT NULL,
	CONSTRAINT "invitation_status" CHECK ("status" in ('open', 'used', 'cancelled'))
);
--> statement-breakpoint
CREATE TABLE "membership" (
	"id" text PRIMARY KEY,
	"email" text NOT NULL,
	"user_id" text,
	"parent_id" text,
	"root" boolean DEFAULT false NOT NULL,
	"status" text DEFAULT 'active' NOT NULL,
	"created_at" timestamp DEFAULT now() NOT NULL,
	"removed_at" timestamp,
	CONSTRAINT "membership_status" CHECK ("status" in ('active', 'removed')),
	CONSTRAINT "root_has_no_parent" CHECK (("root") = ("parent_id" is null))
);
--> statement-breakpoint
CREATE TABLE "photo" (
	"id" text PRIMARY KEY,
	"membership_id" text NOT NULL,
	"sha256" text NOT NULL,
	"content_type" text NOT NULL,
	"size" integer NOT NULL,
	"created_at" timestamp DEFAULT now() NOT NULL,
	CONSTRAINT "photo_sha256" CHECK ("sha256" ~ '^[0-9a-f]{64}$')
);
--> statement-breakpoint
CREATE TABLE "resolution" (
	"conflict" text PRIMARY KEY,
	"operation_id" text NOT NULL
);
--> statement-breakpoint
CREATE TABLE "session" (
	"id" text PRIMARY KEY,
	"expires_at" timestamp NOT NULL,
	"token" text NOT NULL UNIQUE,
	"created_at" timestamp DEFAULT now() NOT NULL,
	"updated_at" timestamp DEFAULT now() NOT NULL,
	"ip_address" text,
	"user_agent" text,
	"user_id" text NOT NULL
);
--> statement-breakpoint
CREATE TABLE "sync_operation" (
	"seq" bigserial PRIMARY KEY,
	"id" text NOT NULL UNIQUE,
	"membership_id" text NOT NULL,
	"trip" integer NOT NULL,
	"at" bigint NOT NULL,
	"kind" text NOT NULL,
	"body" jsonb NOT NULL,
	"received_at" timestamp DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "user" (
	"id" text PRIMARY KEY,
	"name" text NOT NULL,
	"email" text NOT NULL UNIQUE,
	"email_verified" boolean DEFAULT false NOT NULL,
	"image" text,
	"created_at" timestamp DEFAULT now() NOT NULL,
	"updated_at" timestamp DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "verification" (
	"id" text PRIMARY KEY,
	"identifier" text NOT NULL,
	"value" text NOT NULL,
	"expires_at" timestamp NOT NULL,
	"created_at" timestamp DEFAULT now() NOT NULL,
	"updated_at" timestamp DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE UNIQUE INDEX "one_open_invitation" ON "invitation" ("email") WHERE "status" = 'open';--> statement-breakpoint
CREATE UNIQUE INDEX "one_active_membership" ON "membership" ("email") WHERE "status" = 'active';--> statement-breakpoint
CREATE UNIQUE INDEX "one_root" ON "membership" ("root") WHERE "root";--> statement-breakpoint
CREATE INDEX "sync_operation_membership" ON "sync_operation" ("membership_id");--> statement-breakpoint
ALTER TABLE "access_request" ADD CONSTRAINT "access_request_user_id_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "user"("id");--> statement-breakpoint
ALTER TABLE "access_request" ADD CONSTRAINT "access_request_decided_by_membership_id_fkey" FOREIGN KEY ("decided_by") REFERENCES "membership"("id");--> statement-breakpoint
ALTER TABLE "account" ADD CONSTRAINT "account_user_id_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "user"("id") ON DELETE CASCADE;--> statement-breakpoint
ALTER TABLE "invitation" ADD CONSTRAINT "invitation_inviter_id_membership_id_fkey" FOREIGN KEY ("inviter_id") REFERENCES "membership"("id");--> statement-breakpoint
ALTER TABLE "invitation" ADD CONSTRAINT "invitation_used_by_membership_id_fkey" FOREIGN KEY ("used_by") REFERENCES "membership"("id");--> statement-breakpoint
ALTER TABLE "membership" ADD CONSTRAINT "membership_user_id_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "user"("id");--> statement-breakpoint
ALTER TABLE "membership" ADD CONSTRAINT "membership_parent_id_membership_id_fkey" FOREIGN KEY ("parent_id") REFERENCES "membership"("id");--> statement-breakpoint
ALTER TABLE "photo" ADD CONSTRAINT "photo_membership_id_membership_id_fkey" FOREIGN KEY ("membership_id") REFERENCES "membership"("id");--> statement-breakpoint
ALTER TABLE "resolution" ADD CONSTRAINT "resolution_operation_id_sync_operation_id_fkey" FOREIGN KEY ("operation_id") REFERENCES "sync_operation"("id");--> statement-breakpoint
ALTER TABLE "session" ADD CONSTRAINT "session_user_id_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "user"("id") ON DELETE CASCADE;--> statement-breakpoint
ALTER TABLE "sync_operation" ADD CONSTRAINT "sync_operation_membership_id_membership_id_fkey" FOREIGN KEY ("membership_id") REFERENCES "membership"("id");
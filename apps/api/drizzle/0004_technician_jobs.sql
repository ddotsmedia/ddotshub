CREATE TYPE "public"."job_status" AS ENUM('pending', 'approved', 'declined', 'handed_over', 'revoked', 'expired');--> statement-breakpoint
CREATE TABLE "tech_jobs" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"account_id" uuid NOT NULL,
	"customer_name" text NOT NULL,
	"package_ids" uuid[] NOT NULL,
	"status" "job_status" DEFAULT 'pending' NOT NULL,
	"approval_token_hash" text NOT NULL,
	"approval_expires_at" timestamp with time zone NOT NULL,
	"approved_at" timestamp with time zone,
	"approved_by_name" text,
	"approved_items" jsonb,
	"declined_at" timestamp with time zone,
	"plan_id" uuid,
	"job_token_hash" text,
	"results" jsonb,
	"results_at" timestamp with time zone,
	"handed_over_at" timestamp with time zone,
	"revoked_at" timestamp with time zone,
	"revoked_by" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "tech_jobs_approvalTokenHash_unique" UNIQUE("approval_token_hash")
);
--> statement-breakpoint
CREATE TABLE "technician_profiles" (
	"account_id" uuid PRIMARY KEY NOT NULL,
	"business_name" text NOT NULL,
	"contact" text DEFAULT '' NOT NULL,
	"brand_color" text DEFAULT '#2563eb' NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "plans" ADD COLUMN "revoked_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "tech_jobs" ADD CONSTRAINT "tech_jobs_account_id_accounts_id_fk" FOREIGN KEY ("account_id") REFERENCES "public"."accounts"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "tech_jobs" ADD CONSTRAINT "tech_jobs_plan_id_plans_id_fk" FOREIGN KEY ("plan_id") REFERENCES "public"."plans"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "technician_profiles" ADD CONSTRAINT "technician_profiles_account_id_accounts_id_fk" FOREIGN KEY ("account_id") REFERENCES "public"."accounts"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "tech_jobs_account_id_index" ON "tech_jobs" USING btree ("account_id");--> statement-breakpoint
CREATE INDEX "tech_jobs_plan_id_index" ON "tech_jobs" USING btree ("plan_id");--> statement-breakpoint
GRANT SELECT, INSERT, UPDATE, DELETE ON "technician_profiles", "tech_jobs" TO ddotshub_app;

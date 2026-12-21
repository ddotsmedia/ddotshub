CREATE TYPE "public"."client_channel" AS ENUM('beta', 'stable');--> statement-breakpoint
CREATE TABLE "client_releases" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"channel" "client_channel" NOT NULL,
	"version" text NOT NULL,
	"payload" text NOT NULL,
	"sig" text NOT NULL,
	"key_id" text NOT NULL,
	"withdrawn" boolean DEFAULT false NOT NULL,
	"created_by" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "install_reports" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"package_id" uuid NOT NULL,
	"version" text,
	"state" text NOT NULL,
	"exit_code" integer,
	"evidence" text NOT NULL,
	"client_version" text NOT NULL,
	"received_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "install_reports" ADD CONSTRAINT "install_reports_package_id_packages_id_fk" FOREIGN KEY ("package_id") REFERENCES "public"."packages"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "client_releases_channel_version_index" ON "client_releases" USING btree ("channel","version");--> statement-breakpoint
CREATE INDEX "install_reports_package_id_version_index" ON "install_reports" USING btree ("package_id","version");--> statement-breakpoint
GRANT SELECT, INSERT, UPDATE ON "client_releases" TO ddotshub_app;
--> statement-breakpoint
GRANT SELECT, INSERT, DELETE ON "install_reports" TO ddotshub_app;

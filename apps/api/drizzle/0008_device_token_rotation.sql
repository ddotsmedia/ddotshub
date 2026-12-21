ALTER TABLE "devices" ADD COLUMN "prev_token_hash" text;--> statement-breakpoint
ALTER TABLE "devices" ADD CONSTRAINT "devices_prevTokenHash_unique" UNIQUE("prev_token_hash");
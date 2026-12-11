ALTER TABLE "message_citations" ADD COLUMN "n" integer DEFAULT 1 NOT NULL;--> statement-breakpoint
ALTER TABLE "message_citations" ADD COLUMN "section" text;--> statement-breakpoint
ALTER TABLE "message_citations" ADD COLUMN "passage" text;--> statement-breakpoint
ALTER TABLE "messages" ADD COLUMN "degraded" boolean DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE "messages" ADD COLUMN "caveat" text;--> statement-breakpoint
ALTER TABLE "messages" ADD COLUMN "refusal" jsonb;
ALTER TABLE "games" ADD COLUMN "pending_play" jsonb;--> statement-breakpoint
ALTER TABLE "games" ADD COLUMN "move_count" integer DEFAULT 0 NOT NULL;--> statement-breakpoint
ALTER TABLE "moves" ADD COLUMN "target_seq" integer;
CREATE TABLE "game_analyses" (
	"game_id" uuid PRIMARY KEY NOT NULL,
	"depth" integer NOT NULL,
	"summary" jsonb NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "fair_play_reports" ADD COLUMN "reviewed_by" uuid;--> statement-breakpoint
ALTER TABLE "fair_play_reports" ADD COLUMN "reviewed_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "fair_play_reports" ADD COLUMN "decision_reason" text;--> statement-breakpoint
ALTER TABLE "game_analyses" ADD CONSTRAINT "game_analyses_game_id_games_id_fk" FOREIGN KEY ("game_id") REFERENCES "public"."games"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "fair_play_reports" ADD CONSTRAINT "fair_play_reports_reviewed_by_users_id_fk" FOREIGN KEY ("reviewed_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "fair_play_reports" ADD CONSTRAINT "fair_play_reports_once" UNIQUE("game_id","player_id");
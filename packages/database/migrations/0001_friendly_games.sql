ALTER TYPE "public"."game_kind" ADD VALUE 'friendly';--> statement-breakpoint
ALTER TABLE "games" ALTER COLUMN "pairing_id" DROP NOT NULL;
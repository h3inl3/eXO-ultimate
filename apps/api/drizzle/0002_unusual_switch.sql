ALTER TABLE "player_invites" DROP CONSTRAINT "player_invites_accepted_by_users_id_fk";
--> statement-breakpoint
ALTER TABLE "player_invites" ADD CONSTRAINT "player_invites_accepted_by_users_id_fk" FOREIGN KEY ("accepted_by") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;
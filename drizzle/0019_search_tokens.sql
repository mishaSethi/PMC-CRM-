CREATE TABLE "search_tokens" (
	"id" text PRIMARY KEY NOT NULL,
	"user_id" uuid NOT NULL,
	"text" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"last_used_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "search_tokens" ADD CONSTRAINT "search_tokens_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "search_tokens_user_text_idx" ON "search_tokens" USING btree ("user_id","text");--> statement-breakpoint
CREATE INDEX "search_tokens_last_used_idx" ON "search_tokens" USING btree ("last_used_at");
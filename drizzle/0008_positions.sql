-- Where businesses are, for "Near me": a map position on each business, and each building's position
-- (found once by its name, or pinned on site) so every business in it shares it.
ALTER TABLE "leads" ADD COLUMN "lat" double precision;--> statement-breakpoint
ALTER TABLE "leads" ADD COLUMN "lng" double precision;--> statement-breakpoint
ALTER TABLE "leads" ADD COLUMN "geo" text DEFAULT '' NOT NULL;--> statement-breakpoint
ALTER TABLE "leads" ADD COLUMN "geo_at" timestamp with time zone;--> statement-breakpoint
CREATE TABLE "places" (
	"id" serial PRIMARY KEY NOT NULL,
	"office_id" integer NOT NULL REFERENCES "offices"("id"),
	"key" text NOT NULL,
	"name" text DEFAULT '' NOT NULL,
	"query" text DEFAULT '' NOT NULL,
	"lat" double precision,
	"lng" double precision,
	"source" text DEFAULT '' NOT NULL,
	"checked_at" timestamp with time zone DEFAULT now() NOT NULL
);--> statement-breakpoint
CREATE UNIQUE INDEX "places_office_key" ON "places" ("office_id","key");

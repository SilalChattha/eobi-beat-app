-- EOBI directory: every registered employer, kept in step with the CBA database by the office PC helper.
-- Replaces the uploaded region directories (none were uploaded). Lead lists are not touched.
DROP TABLE IF EXISTS "directory_entries";
DROP TABLE IF EXISTS "directory_imports";

ALTER TABLE "offices" ADD COLUMN IF NOT EXISTS "cba_regions" jsonb DEFAULT '[]'::jsonb NOT NULL;

CREATE SEQUENCE IF NOT EXISTS "eobi_seq";

CREATE TABLE IF NOT EXISTS "eobi_employers" (
  "id" serial PRIMARY KEY NOT NULL,
  "main_code" text NOT NULL,
  "sub_code" text DEFAULT '' NOT NULL,
  "name" text NOT NULL,
  "name_key" text DEFAULT '' NOT NULL,
  "region" text DEFAULT '' NOT NULL,
  "city" text DEFAULT '' NOT NULL,
  "address" text DEFAULT '' NOT NULL,
  "status" text DEFAULT '' NOT NULL,
  "reg_date" text DEFAULT '' NOT NULL,
  "ips" integer,
  "extra" jsonb DEFAULT '{}'::jsonb NOT NULL,
  "ours" boolean DEFAULT false NOT NULL,
  "removed" boolean DEFAULT false NOT NULL,
  "hash" text DEFAULT '' NOT NULL,
  "seq" bigint DEFAULT 0 NOT NULL,
  "seen_sync" integer,
  "first_seen_at" timestamp with time zone DEFAULT now() NOT NULL,
  "updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
CREATE UNIQUE INDEX IF NOT EXISTS "eobi_emp_code" ON "eobi_employers" ("main_code", "sub_code");
CREATE INDEX IF NOT EXISTS "eobi_emp_seq" ON "eobi_employers" ("seq");
CREATE INDEX IF NOT EXISTS "eobi_emp_region" ON "eobi_employers" ("region");

CREATE TABLE IF NOT EXISTS "eobi_syncs" (
  "id" serial PRIMARY KEY NOT NULL,
  "helper_id" integer REFERENCES "helpers"("id"),
  "full" boolean DEFAULT false NOT NULL,
  "status" text DEFAULT 'running' NOT NULL,
  "total" integer DEFAULT 0 NOT NULL,
  "added" integer DEFAULT 0 NOT NULL,
  "changed" integer DEFAULT 0 NOT NULL,
  "removed" integer DEFAULT 0 NOT NULL,
  "message" text DEFAULT '' NOT NULL,
  "started_at" timestamp with time zone DEFAULT now() NOT NULL,
  "finished_at" timestamp with time zone
);

CREATE TABLE IF NOT EXISTS "lead_cba" (
  "lead_id" integer PRIMARY KEY NOT NULL REFERENCES "leads"("id") ON DELETE cascade,
  "employer_id" integer REFERENCES "eobi_employers"("id") ON DELETE set null,
  "main_code" text NOT NULL,
  "sub_code" text DEFAULT '' NOT NULL,
  "name" text NOT NULL,
  "region" text DEFAULT '' NOT NULL,
  "status" text DEFAULT '' NOT NULL,
  "score" real DEFAULT 0 NOT NULL,
  "addr" real DEFAULT 0 NOT NULL,
  "state" text DEFAULT 'new' NOT NULL,
  "found_at" timestamp with time zone DEFAULT now() NOT NULL,
  "decided_at" timestamp with time zone,
  "decided_by" integer REFERENCES "users"("id")
);
CREATE INDEX IF NOT EXISTS "lead_cba_state" ON "lead_cba" ("state");

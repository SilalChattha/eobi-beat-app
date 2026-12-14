-- The people at a business (name, designation, number); the first is the main contact.
ALTER TABLE "leads" ADD COLUMN "contacts" jsonb DEFAULT '[]'::jsonb NOT NULL;

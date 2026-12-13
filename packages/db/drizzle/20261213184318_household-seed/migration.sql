CREATE TABLE "household_seed" (
	"singleton" boolean PRIMARY KEY DEFAULT true,
	"email" text NOT NULL,
	CONSTRAINT "one_seed" CHECK ("singleton"),
	CONSTRAINT "nonempty_email" CHECK (length(trim("email")) > 0)
);

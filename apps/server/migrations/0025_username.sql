-- Username (bd Dailify-rzz.3): the Better Auth `username` plugin's column, CLI output
-- (`scripts/auth-schema.ts`) diffed against 0022. SQLite can't ADD COLUMN ... UNIQUE, so the CLI's
-- `unique` is the index below. NULL = no username yet, and NULLs never collide in a unique index.
alter table "user" add column "username" text;

create unique index "user_username_uidx" on "user" ("username");

-- AlterTable
ALTER TABLE "users" ALTER COLUMN "email" DROP NOT NULL;

-- Hand-written rule: only people with an e-mail can have a usable account.
ALTER TABLE "users"
  ADD CONSTRAINT "users_active_has_email" CHECK ("status" <> 'ACTIVE' OR "email" IS NOT NULL);

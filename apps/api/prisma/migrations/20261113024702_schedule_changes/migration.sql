-- CreateEnum
CREATE TYPE "schedule_change_kind" AS ENUM ('MOVED', 'CANCELLED', 'RESTORED');

-- AlterTable
ALTER TABLE "class_sessions" ADD COLUMN     "original_date" DATE,
ADD COLUMN     "original_ends_at" TIMESTAMPTZ(3),
ADD COLUMN     "original_location" TEXT,
ADD COLUMN     "original_room_id" UUID,
ADD COLUMN     "original_starts_at" TIMESTAMPTZ(3);

-- CreateTable
CREATE TABLE "schedule_changes" (
    "id" UUID NOT NULL,
    "session_id" UUID NOT NULL,
    "offering_id" UUID NOT NULL,
    "kind" "schedule_change_kind" NOT NULL,
    "from_date" DATE NOT NULL,
    "from_starts_at" TIMESTAMPTZ(3) NOT NULL,
    "from_ends_at" TIMESTAMPTZ(3) NOT NULL,
    "from_room_id" UUID,
    "from_location" TEXT,
    "to_date" DATE NOT NULL,
    "to_starts_at" TIMESTAMPTZ(3) NOT NULL,
    "to_ends_at" TIMESTAMPTZ(3) NOT NULL,
    "to_room_id" UUID,
    "to_location" TEXT,
    "reason" TEXT,
    "changed_by_id" UUID NOT NULL,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "schedule_changes_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "schedule_changes_session_id_created_at_idx" ON "schedule_changes"("session_id", "created_at");

-- CreateIndex
CREATE INDEX "schedule_changes_offering_id_created_at_idx" ON "schedule_changes"("offering_id", "created_at");

-- CreateIndex
CREATE INDEX "schedule_changes_created_at_idx" ON "schedule_changes"("created_at");

-- AddForeignKey
ALTER TABLE "class_sessions" ADD CONSTRAINT "class_sessions_original_room_id_fkey" FOREIGN KEY ("original_room_id") REFERENCES "rooms"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "schedule_changes" ADD CONSTRAINT "schedule_changes_session_id_fkey" FOREIGN KEY ("session_id") REFERENCES "class_sessions"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "schedule_changes" ADD CONSTRAINT "schedule_changes_offering_id_fkey" FOREIGN KEY ("offering_id") REFERENCES "course_offerings"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "schedule_changes" ADD CONSTRAINT "schedule_changes_from_room_id_fkey" FOREIGN KEY ("from_room_id") REFERENCES "rooms"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "schedule_changes" ADD CONSTRAINT "schedule_changes_to_room_id_fkey" FOREIGN KEY ("to_room_id") REFERENCES "rooms"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "schedule_changes" ADD CONSTRAINT "schedule_changes_changed_by_id_fkey" FOREIGN KEY ("changed_by_id") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;


-- ─────────────────────────────────────────────────────────────────────
-- Hand-written rules.
-- ─────────────────────────────────────────────────────────────────────

-- The original schedule is recorded whole, and only for a class changed by hand.
ALTER TABLE "class_sessions"
  ADD CONSTRAINT "class_sessions_original_complete" CHECK (
    ("original_date" IS NULL) = ("original_starts_at" IS NULL)
    AND ("original_date" IS NULL) = ("original_ends_at" IS NULL)
    AND ("original_date" IS NULL OR "is_modified")
  );

ALTER TABLE "schedule_changes"
  ADD CONSTRAINT "schedule_changes_times" CHECK ("from_starts_at" < "from_ends_at" AND "to_starts_at" < "to_ends_at"),
  ADD CONSTRAINT "schedule_changes_reason_not_blank" CHECK ("reason" IS NULL OR btrim("reason") <> '');

-- History is never rewritten (rows go only with their class).
CREATE FUNCTION "schedule_changes_no_update"() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  RAISE EXCEPTION 'schedule_changes is append-only';
END $$;

CREATE TRIGGER "schedule_changes_append_only"
  BEFORE UPDATE ON "schedule_changes"
  FOR EACH ROW EXECUTE FUNCTION "schedule_changes_no_update"();

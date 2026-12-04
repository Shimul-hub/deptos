-- Needed for the exclusion constraint on (room, time range).
CREATE EXTENSION IF NOT EXISTS btree_gist;

-- CreateEnum
CREATE TYPE "class_session_status" AS ENUM ('SCHEDULED', 'CANCELLED');

-- AlterEnum
ALTER TYPE "room_type" ADD VALUE 'GALLERY';

-- AlterTable
ALTER TABLE "rooms" ALTER COLUMN "capacity" DROP NOT NULL;

-- CreateTable
CREATE TABLE "routine_entries" (
    "id" UUID NOT NULL,
    "offering_id" UUID NOT NULL,
    "day_of_week" SMALLINT NOT NULL,
    "start_minute" SMALLINT NOT NULL,
    "end_minute" SMALLINT NOT NULL,
    "section" TEXT NOT NULL DEFAULT '',
    "room_id" UUID,
    "location" TEXT,
    "allows_batch_overlap" BOOLEAN NOT NULL DEFAULT false,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "routine_entries_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "class_sessions" (
    "id" UUID NOT NULL,
    "offering_id" UUID NOT NULL,
    "routine_entry_id" UUID,
    "section" TEXT NOT NULL DEFAULT '',
    "date" DATE NOT NULL,
    "starts_at" TIMESTAMPTZ(3) NOT NULL,
    "ends_at" TIMESTAMPTZ(3) NOT NULL,
    "room_id" UUID,
    "location" TEXT,
    "status" "class_session_status" NOT NULL DEFAULT 'SCHEDULED',
    "is_modified" BOOLEAN NOT NULL DEFAULT false,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "class_sessions_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "routine_entries_day_of_week_start_minute_idx" ON "routine_entries"("day_of_week", "start_minute");

-- CreateIndex
CREATE INDEX "routine_entries_offering_id_idx" ON "routine_entries"("offering_id");

-- CreateIndex
CREATE INDEX "routine_entries_room_id_idx" ON "routine_entries"("room_id");

-- CreateIndex
CREATE INDEX "class_sessions_offering_id_starts_at_idx" ON "class_sessions"("offering_id", "starts_at");

-- CreateIndex
CREATE INDEX "class_sessions_room_id_starts_at_idx" ON "class_sessions"("room_id", "starts_at");

-- CreateIndex
CREATE INDEX "class_sessions_date_idx" ON "class_sessions"("date");

-- CreateIndex
CREATE UNIQUE INDEX "class_sessions_routine_entry_id_date_key" ON "class_sessions"("routine_entry_id", "date");

-- AddForeignKey
ALTER TABLE "routine_entries" ADD CONSTRAINT "routine_entries_offering_id_fkey" FOREIGN KEY ("offering_id") REFERENCES "course_offerings"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "routine_entries" ADD CONSTRAINT "routine_entries_room_id_fkey" FOREIGN KEY ("room_id") REFERENCES "rooms"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "class_sessions" ADD CONSTRAINT "class_sessions_offering_id_fkey" FOREIGN KEY ("offering_id") REFERENCES "course_offerings"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "class_sessions" ADD CONSTRAINT "class_sessions_routine_entry_id_fkey" FOREIGN KEY ("routine_entry_id") REFERENCES "routine_entries"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "class_sessions" ADD CONSTRAINT "class_sessions_room_id_fkey" FOREIGN KEY ("room_id") REFERENCES "rooms"("id") ON DELETE RESTRICT ON UPDATE CASCADE;


-- ─────────────────────────────────────────────────────────────────────
-- Hand-written rules.
-- ─────────────────────────────────────────────────────────────────────

ALTER TABLE "rooms"
  ADD CONSTRAINT "rooms_capacity_positive_or_unknown" CHECK ("capacity" IS NULL OR "capacity" > 0);
ALTER TABLE "rooms" DROP CONSTRAINT IF EXISTS "rooms_capacity_positive";

ALTER TABLE "routine_entries"
  ADD CONSTRAINT "routine_entries_day_range" CHECK ("day_of_week" BETWEEN 0 AND 6),
  ADD CONSTRAINT "routine_entries_times" CHECK ("start_minute" >= 0 AND "end_minute" <= 1440 AND "start_minute" < "end_minute"),
  ADD CONSTRAINT "routine_entries_section_format" CHECK ("section" = '' OR "section" ~ '^[A-Z]$'),
  ADD CONSTRAINT "routine_entries_location_not_blank" CHECK ("location" IS NULL OR btrim("location") <> '');

ALTER TABLE "class_sessions"
  ADD CONSTRAINT "class_sessions_times" CHECK ("starts_at" < "ends_at"),
  ADD CONSTRAINT "class_sessions_section_format" CHECK ("section" = '' OR "section" ~ '^[A-Z]$');

-- PRD section 10: two scheduled classes can never hold the same room at the same time.
ALTER TABLE "class_sessions"
  ADD CONSTRAINT "class_sessions_no_room_overlap"
  EXCLUDE USING gist ("room_id" WITH =, tstzrange("starts_at", "ends_at") WITH &&)
  WHERE ("status" = 'SCHEDULED' AND "room_id" IS NOT NULL);

-- Class periods of the department (45-minute periods, break 12:45-13:45),
-- replacing the earlier one-hour assumption.
DELETE FROM "system_settings" WHERE "key" IN ('routine.dayStart', 'routine.dayEnd', 'routine.slotMinutes');
INSERT INTO "system_settings" ("key", "value", "description", "updated_at")
VALUES (
  'routine.periods',
  '[{"start":"09:00","end":"09:45"},{"start":"09:45","end":"10:30"},{"start":"10:30","end":"11:15"},{"start":"11:15","end":"12:00"},{"start":"12:00","end":"12:45"},{"start":"12:45","end":"13:45","isBreak":true},{"start":"13:45","end":"14:30"},{"start":"14:30","end":"15:15"},{"start":"15:15","end":"16:00"}]',
  'Class periods of a day, in order. Break periods cannot hold classes.',
  now()
)
ON CONFLICT ("key") DO NOTHING;
